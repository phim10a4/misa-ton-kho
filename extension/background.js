// Service worker: lưu cấu hình/mẫu báo cáo, hẹn giờ tự đồng bộ, gửi dữ liệu sang Apps Script.
const CONFIG = {
  MISA_TAB_URL: 'https://actapp.misa.vn/*',
  ALARM: 'misa-ton-auto-sync',
  CHECK_MINUTES: 30,        // cứ N phút kiểm tra xem đã đến hạn tự đồng bộ chưa
  STALE_RUN_MINUTES: 30,    // "đang chạy" quá N phút mà không có tin → coi như đã chết, cho chạy lại
  RETRY_MINUTES: 60,        // tự đồng bộ bị lỗi → chờ N phút mới thử lại
  // Chặn ghi đè khi MISA trả thiếu bất thường (thường do mẫu báo cáo cũ): số dòng/ngày của một sổ
  // thấp hơn MIN_RATIO × mức của lần đồng bộ tốt gần nhất (khi mức đó ≥ MIN_PER_DAY) → không ghi gì lên sheet.
  MIN_RATIO: 0.2,
  MIN_PER_DAY: 5,
  DEFAULTS: {
    scriptUrl: '', accessKey: '', webAppUrl: '',
    syncDays: 120,          // số ngày kéo khi bấm "Đồng bộ ngay"
    autoEveryDays: 0,       // tự đồng bộ mỗi N ngày (0 = tắt)
    autoDays: 10,           // số ngày gần nhất kéo về khi tự đồng bộ
  },
};

const getSettings = async () => ({ ...CONFIG.DEFAULTS, ...(await chrome.storage.local.get('settings')).settings });
const getStatus = async () => (await chrome.storage.local.get('status')).status || {};
const setStatus = async (patch) => {
  const status = await getStatus();
  await chrome.storage.local.set({ status: { ...status, ...patch, updatedAt: Date.now() } });
};
const ymd = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// Báo thức kiểm tra định kỳ. Không đặt báo thức "mỗi 3 ngày" vì mỗi lần mở lại Chrome nó sẽ đếm lại từ đầu;
// thay vào đó cứ 30 phút xem lần đồng bộ thành công gần nhất đã cách đây đủ N ngày chưa.
async function scheduleAlarm() {
  const s = await getSettings();
  await chrome.alarms.clear(CONFIG.ALARM);
  if (s.autoEveryDays > 0) chrome.alarms.create(CONFIG.ALARM, { delayInMinutes: 1, periodInMinutes: CONFIG.CHECK_MINUTES });
}

async function checkAutoSync(reason) {
  const s = await getSettings();
  if (!(s.autoEveryDays > 0)) return;
  const st = await getStatus();
  const now = Date.now();
  if (st.state === 'running' && now - (st.updatedAt || 0) < CONFIG.STALE_RUN_MINUTES * 60000) return;
  const due = (st.lastSync || 0) + s.autoEveryDays * 86400000;
  if (now < due) return;
  if (st.lastAutoFail && now - st.lastAutoFail < CONFIG.RETRY_MINUTES * 60000) return;
  const tabs = await chrome.tabs.query({ url: CONFIG.MISA_TAB_URL });
  if (!tabs.length) {
    if (st.state !== 'waiting') await setStatus({ state: 'waiting', msg: 'Đến hạn tự đồng bộ — đang chờ mở tab MISA (đã đăng nhập)' });
    return;
  }
  await startSync(`tự động, ${reason}`, s.autoDays, true);
}

async function startSync(trigger, days, auto) {
  const s = await getSettings();
  if (!s.scriptUrl || !s.accessKey) return setStatus({ state: 'error', msg: 'Chưa nhập URL Apps Script / Mã truy cập' });
  const tabs = await chrome.tabs.query({ url: CONFIG.MISA_TAB_URL });
  if (!tabs.length) return setStatus({ state: 'error', msg: 'Không có tab MISA nào đang mở' });

  const { templates = {} } = await chrome.storage.local.get('templates');
  const { headers = {} } = await chrome.storage.session.get('headers');
  const to = new Date();
  const from = new Date(to.getTime() - (days || s.syncDays) * 86400000);
  const payload = { reqId: String(Date.now()), from: ymd(from), to: ymd(to), templates, headers };

  await setStatus({ state: 'running', msg: `Bắt đầu đồng bộ (${trigger}, ${days || s.syncDays} ngày)…`, reqId: payload.reqId, auto: !!auto });
  try {
    await chrome.tabs.sendMessage(tabs[0].id, { type: 'runSync', payload });
  } catch (e) {
    await failed('Tab MISA chưa sẵn sàng — tải lại trang MISA (F5) rồi thử lại');
  }
}

async function failed(msg) {
  const st = await getStatus();
  await setStatus({ state: 'error', msg, ...(st.auto ? { lastAutoFail: Date.now() } : {}) });
}

const NAMES = { MUA: 'Sổ chi tiết mua hàng', BAN: 'Sổ chi tiết bán hàng' };
const daysOf = (from, to) => Math.max(1, Math.round((new Date(to) - new Date(from)) / 86400000) + 1);

// Trả về câu báo lỗi nếu có sổ nào ra ít dòng bất thường so với lần đồng bộ tốt gần nhất; null nếu ổn.
async function checkCounts(result) {
  const { lastCounts = {} } = await chrome.storage.local.get('lastCounts');
  const days = daysOf(result.from, result.to);
  for (const type of ['MUA', 'BAN']) {
    const prev = lastCounts[type];
    const perDay = result.data[type].total / days;
    if (prev && prev.perDay >= CONFIG.MIN_PER_DAY && perDay < prev.perDay * CONFIG.MIN_RATIO) {
      return `${NAMES[type]} chỉ ra ${result.data[type].total} dòng cho ${days} ngày (thường ~${Math.round(prev.perDay)} dòng/ngày) — ` +
        `nghi mẫu báo cáo đã cũ nên CHƯA ghi gì lên sheet. Mở lại ${NAMES[type]} trên MISA rồi bấm Đồng bộ ngay.`;
    }
  }
  return null;
}

async function saveCounts(result) {
  const days = daysOf(result.from, result.to);
  const lastCounts = {};
  for (const type of ['MUA', 'BAN']) lastCounts[type] = { perDay: result.data[type].total / days, at: Date.now() };
  await chrome.storage.local.set({ lastCounts });
}

async function pushToAppsScript(result) {
  const s = await getSettings();
  const summary = [];
  for (const type of ['MUA', 'BAN']) {
    const d = result.data[type];
    await setStatus({ state: 'running', msg: `Đang gửi ${type} (${d.rows.length} dòng gộp) lên Google Sheet…` });
    const res = await fetch(s.scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'sync', key: s.accessKey, type, from: result.from, to: result.to, rows: d.rows }),
    });
    const j = await res.json().catch(() => ({ ok: false, error: 'Apps Script không trả JSON (kiểm tra URL / quyền truy cập)' }));
    if (!j.ok) throw new Error(j.error || 'Apps Script báo lỗi');
    summary.push(`${type}: ${d.total} dòng MISA → ${d.rows.length} dòng gộp`);
  }
  return summary.join(' · ');
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.from === 'page') {
      if (msg.type === 'headers') {
        await chrome.storage.session.set({ headers: msg.payload });
        await checkAutoSync('vừa mở MISA'); // có tab MISA đã đăng nhập → nếu đến hạn thì chạy bù luôn
      }
      if (msg.type === 'template') {
        const { templates = {} } = await chrome.storage.local.get('templates');
        templates[msg.payload.type] = msg.payload.body;
        await chrome.storage.local.set({ templates });
      }
      if (msg.type === 'progress') await setStatus({ state: 'running', msg: `${msg.payload.type}: ${msg.payload.msg}` });
      if (msg.type === 'result') {
        if (!msg.payload.ok) return failed(msg.payload.error);
        try {
          const bad = await checkCounts(msg.payload);
          if (bad) return failed(bad);
          const summary = await pushToAppsScript(msg.payload);
          await saveCounts(msg.payload);
          await setStatus({ state: 'done', msg: summary, lastSync: Date.now(), lastAutoFail: 0, range: `${msg.payload.from} → ${msg.payload.to}` });
        } catch (e) {
          await failed(String(e.message || e));
        }
      }
      return;
    }
    if (msg.type === 'syncNow') { await startSync('bấm tay'); sendResponse({ ok: true }); }
    if (msg.type === 'settingsChanged') { await scheduleAlarm(); await checkAutoSync('vừa lưu cài đặt'); sendResponse({ ok: true }); }
  })();
  return true;
});

chrome.alarms.onAlarm.addListener((a) => { if (a.name === CONFIG.ALARM) checkAutoSync('định kỳ'); });
chrome.runtime.onInstalled.addListener(scheduleAlarm);
chrome.runtime.onStartup.addListener(scheduleAlarm);
chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
