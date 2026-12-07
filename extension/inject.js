// Chạy trong ngữ cảnh trang MISA (world: MAIN).
// 1) Bắt header đăng nhập + mẫu request của 2 báo cáo khi bạn mở báo cáo trên MISA.
// 2) Khi được yêu cầu đồng bộ: gọi lại API báo cáo với khoảng ngày mới, kéo hết các trang,
//    gộp theo ngày/mặt hàng rồi trả kết quả về content.js.
(() => {
  const CONFIG = {
    API_PATH: '/g2/api/',
    REPORT_URL: '/g2/api/report/v1/report/dynamic/v2/paging_filter',
    REPORTS: {
      BAN: 'SalesBookDetailDefault',                 // Sổ chi tiết bán hàng
      MUA: 'PUDetailPurchaseByInventoryItemDynamic', // Sổ chi tiết mua hàng
    },
    HEADER_KEYS: ['Authorization', 'X-MISA-Context', 'X-Device'],
    PAGE_SIZE: 100,      // MISA chỉ nhận 10/20/50/100
    PAGE_DELAY_MS: 120,  // nghỉ giữa các trang cho nhẹ server
    POLL_MS: 1500,             // chờ MISA tính báo cáo: hỏi lại mỗi 1,5 giây, tăng dần tới 5 giây
    POLL_MAX_MS: 5000,
    POLL_TIMEOUT_MS: 180000,   // chờ tối đa 3 phút cho mỗi sổ
    RESEND_AFTER_MS: 60000,    // quá 1 phút chưa có dữ liệu → gửi lại yêu cầu tính báo cáo một lần
    TZ_OFFSET: '+07:00',
    // Không lọc gì ở đây: kéo đủ mọi dòng (kể cả mã DV) lên sheet; web app tự ẩn dòng dịch vụ.
  };

  if (window.__misaTonInjected) return;
  window.__misaTonInjected = true;

  const state = { headers: {}, templates: {} };
  const toContent = (type, payload) =>
    window.postMessage({ __misaTon: true, dir: 'toContent', type, payload }, '*');

  // ---------- Bắt request của chính MISA ----------
  const typeOfReportId = (rid) =>
    Object.keys(CONFIG.REPORTS).find((t) => CONFIG.REPORTS[t] === rid) || null;

  let headerTimer = null;
  const pushHeaders = () => {
    clearTimeout(headerTimer);
    headerTimer = setTimeout(() => toContent('headers', state.headers), 300);
  };

  const XO = XMLHttpRequest.prototype;
  const _open = XO.open, _send = XO.send, _setH = XO.setRequestHeader;
  XO.open = function (m, u) { this.__mtUrl = String(u || ''); return _open.apply(this, arguments); };
  XO.setRequestHeader = function (k, v) {
    if (this.__mtUrl.includes(CONFIG.API_PATH) && CONFIG.HEADER_KEYS.includes(k) && state.headers[k] !== v) {
      state.headers[k] = v;
      pushHeaders();
    }
    return _setH.apply(this, arguments);
  };
  XO.send = function (body) {
    if (this.__mtUrl.includes(CONFIG.REPORT_URL) && typeof body === 'string') {
      try {
        const b = JSON.parse(body);
        const t = typeOfReportId(b.reportList && b.reportList.report_id);
        if (t) {
          state.templates[t] = body;
          toContent('template', { type: t, body });
        }
      } catch (e) { /* bỏ qua */ }
    }
    return _send.apply(this, arguments);
  };

  // ---------- Tiện ích ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const b64enc = (obj) => btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
  const b64dec = (s) => JSON.parse(decodeURIComponent(escape(atob(s))));
  const toMisaDate = (ymd) => new Date(`${ymd}T00:00:00${CONFIG.TZ_OFFSET}`).toISOString();
  const num = (v) => (typeof v === 'number' ? v : parseFloat(v) || 0);
  const norm = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

  async function post(body, headers) {
    const res = await fetch(CONFIG.REPORT_URL, {
      method: 'POST',
      credentials: 'include',
      headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 401 || res.status === 403) throw new Error('Phiên MISA hết hạn — tải lại trang MISA rồi thử lại');
    if (!res.ok) throw new Error(`MISA trả lỗi HTTP ${res.status}`);
    const j = await res.json();
    if (j.Success === false) throw new Error('MISA báo lỗi: ' + JSON.stringify(j.ErrorsMessage || j.Code));
    return j.Data || {};
  }

  // Gộp các dòng chi tiết thành: ngày | key | tên | mã | ĐVT | SL | SL trả | kho
  function aggregate(rows, agg) {
    for (const r of rows) {
      if (!r || !r.posted_date) continue;
      const date = String(r.posted_date).slice(0, 10);
      const name = (r.description || r.inventory_item_name || '').trim();
      if (!name) continue;
      const code = String(r.inventory_item_code || '');
      const unit = (r.main_unit_name || r.unit_name || '').trim();
      const qty = num(r.main_quantity ?? r.sale_quantity ?? r.purchase_quantity);
      const ret = num(r.return_main_quantity ?? r.return_quantity);
      const stock = r.stock_code || '';
      const key = norm(name) + '|' + norm(unit);
      const k = [date, key, stock].join('#');
      const a = agg.get(k);
      if (a) { a[5] += qty; a[6] += ret; }
      else agg.set(k, [date, key, name, code, unit, qty, ret, stock]);
    }
  }

  async function fetchReport(type, tplStr, from, to, headers, reqId) {
    if (!tplStr) {
      throw new Error(`Chưa có mẫu báo cáo ${type === 'MUA' ? 'Sổ chi tiết mua hàng' : 'Sổ chi tiết bán hàng'} — mở báo cáo đó trên MISA một lần`);
    }
    const tpl = JSON.parse(tplStr);
    const params = b64dec(tpl.parameters);
    params.p_from_date = toMisaDate(from);
    params.p_to_date = toMisaDate(to);
    const progress = (msg) => toContent('progress', { reqId, type, msg });

    // Bước 1: yêu cầu MISA tính báo cáo với khoảng ngày mới
    const label = type === 'MUA' ? 'Sổ mua' : 'Sổ bán';
    // Mẫu là bản chép request gần nhất của MISA, có mang mã phiên tính báo cáo của lần xem đó.
    // Sau vài ngày phiên này hết hạn → MISA trả 0 dòng hoặc thiếu dòng. Vì vậy gọi lại KHÔNG kèm mã phiên cũ
    // để MISA tạo phiên mới; nếu MISA từ chối thì quay về cách cũ (kèm mã phiên trong mẫu).
    const fresh = {};
    Object.keys(tpl).forEach((k) => { if (!/session/i.test(k)) fresh[k] = tpl[k]; });
    let useFresh = true;
    const refresh = async () => {
      params.p_is_refresh = true;
      try {
        const body = { ...(useFresh ? fresh : tpl), parameters: b64enc(params), isOnlyData: false, pageIndex: 1, pageSize: CONFIG.PAGE_SIZE };
        try { return await post(body, headers); } catch (e) {
          if (!useFresh || /hết hạn/.test(e.message)) throw e;
          useFresh = false; // MISA đòi mã phiên → dùng mẫu nguyên bản
          return await post({ ...tpl, parameters: b64enc(params), isOnlyData: false, pageIndex: 1, pageSize: CONFIG.PAGE_SIZE }, headers);
        }
      } finally { params.p_is_refresh = false; }
    };
    progress('MISA đang tính báo cáo…');
    let d = await refresh();
    let sid = d.SessionId || tpl.sessionId;
    const baseOf = () => ({ ...tpl, parameters: b64enc(params), sessionId: sid, isOnlyData: true, pageSize: CONFIG.PAGE_SIZE });
    let base = baseOf();

    // Bước 2: chờ có dữ liệu (theo thời gian, không theo số lần — tab chạy nền bị Chrome làm chậm bộ hẹn giờ)
    const t0 = Date.now();
    let tries = 0, wait = CONFIG.POLL_MS, resent = false;
    while (!(d.Total > 0) && !(d.TableEmpty === true && tries > 2)) {
      const waited = Date.now() - t0;
      if (waited > CONFIG.POLL_TIMEOUT_MS) {
        throw new Error(`${label}: MISA tính báo cáo quá lâu (${Math.round(waited / 1000)} giây, ${tries} lần hỏi; ` +
          `Total=${d.Total}, TableEmpty=${d.TableEmpty}, Session=${sid ? 'có' : 'không'}) — thử lại sau`);
      }
      if (!resent && waited > CONFIG.RESEND_AFTER_MS) {
        resent = true;
        progress('MISA chưa trả dữ liệu — gửi lại yêu cầu tính báo cáo…');
        useFresh = !useFresh; // thử cách còn lại
        d = await refresh();
        sid = d.SessionId || sid;
        base = baseOf();
        continue;
      }
      tries++;
      if (tries % 5 === 0) progress(`Đang chờ MISA tính báo cáo… (${Math.round(waited / 1000)} giây)`);
      await sleep(wait);
      wait = Math.min(CONFIG.POLL_MAX_MS, Math.round(wait * 1.3));
      d = await post({ ...base, pageIndex: 1 }, headers);
    }    const total = d.Total || 0;
    const pages = Math.ceil(total / CONFIG.PAGE_SIZE);
    const agg = new Map();
    aggregate(d.PageData || [], agg);

    // Bước 3: kéo các trang còn lại
    for (let p = 2; p <= pages; p++) {
      await sleep(CONFIG.PAGE_DELAY_MS);
      const dp = await post({ ...base, pageIndex: p }, headers);
      aggregate(dp.PageData || [], agg);
      if (p % 10 === 0 || p === pages) progress(`Trang ${p}/${pages}`);
    }
    return { total, rows: [...agg.values()] };
  }

  // ---------- Nhận lệnh đồng bộ ----------
  window.addEventListener('message', async (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || !m.__misaTon || m.dir !== 'toPage' || m.type !== 'sync') return;
    const { reqId, from, to, templates = {}, headers = {} } = m.payload;
    const hdr = Object.keys(state.headers).length ? state.headers : headers;
    if (!hdr.Authorization) {
      toContent('result', { reqId, ok: false, error: 'Chưa bắt được phiên đăng nhập MISA — bấm sang một trang bất kỳ trong MISA rồi thử lại' });
      return;
    }
    const out = { reqId, ok: true, from, to, data: {} };
    try {
      for (const type of ['MUA', 'BAN']) {
        out.data[type] = await fetchReport(type, state.templates[type] || templates[type], from, to, hdr, reqId);
      }
    } catch (e) {
      out.ok = false;
      out.error = String(e.message || e);
    }
    toContent('result', out);
  });
})();
