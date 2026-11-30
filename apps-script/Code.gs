/**
 * MISA Tồn Kho — backend Apps Script (gắn vào 1 Google Sheet).
 * - Nhận dữ liệu mua/bán đã gộp theo ngày từ Chrome extension (action=sync)
 * - Lưu bảng quy đổi tên hàng (action=map / mapMany / unmap)
 * - Trả dữ liệu cho web app (GET ?action=data&key=...)
 * - Phục vụ luôn trang web app: mở thẳng link …/exec (cần file HTML tên 'index' trong dự án)
 * Cài đặt: chạy hàm setup() một lần, xem Mã truy cập trong Nhật ký thực thi.
 */
const CONFIG = {
  SHEET_DATA: 'DATA',
  SHEET_MAP: 'QUYDOI',
  SHEET_LOG: 'LOG',
  DATA_HEADERS: ['Ngày', 'Loại', 'Key', 'Tên trên CT', 'Mã hàng', 'ĐVT', 'SL', 'SL trả', 'Kho'],
  MAP_HEADERS: ['Key gốc (tên|đvt)', 'Quy về key', 'Ghi chú', 'Cập nhật'],
  LOG_HEADERS: ['Thời gian', 'Hành động', 'Chi tiết'],
  PROP_KEY: 'ACCESS_KEY',
  TYPES: ['MUA', 'BAN'],
  APP_FILE: 'index',            // tên file HTML trong dự án Apps Script (dán nội dung docs/index.html)
  APP_TITLE: 'Tồn kho tối thiểu',
  // Bộ nhớ đệm dữ liệu DATA (để web app tải nhanh, khỏi đọc lại sheet mỗi lần)
  CACHE_SECONDS: 21600,         // 6 giờ (tối đa Apps Script cho phép); đồng bộ xong sẽ tự làm mới
  CACHE_CHUNK: 30000,           // số ký tự mỗi mảnh (giới hạn 100KB/mảnh, tiếng Việt tới 3 byte/ký tự)
};

// ---------- Cài đặt ----------
function setup() {
  const ss = SpreadsheetApp.getActive();
  ensureSheet_(ss, CONFIG.SHEET_DATA, CONFIG.DATA_HEADERS).getRange('A:A').setNumberFormat('@');
  ensureSheet_(ss, CONFIG.SHEET_MAP, CONFIG.MAP_HEADERS);
  ensureSheet_(ss, CONFIG.SHEET_LOG, CONFIG.LOG_HEADERS);
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty(CONFIG.PROP_KEY)) props.setProperty(CONFIG.PROP_KEY, Utilities.getUuid().replace(/-/g, '').slice(0, 20));
  Logger.log('Mã truy cập: ' + props.getProperty(CONFIG.PROP_KEY));
}

function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}

// ---------- HTTP ----------
function doGet(e) {
  const p = e.parameter || {};
  // ?action=data&key=… → trả JSON (cho bản web app mở từ file trên máy tính)
  if (p.action === 'data') {
    if (!checkKey_(p.key)) return json_({ ok: false, error: 'Sai mã truy cập' });
    return ContentService.createTextOutput(getDataJson_(p.fresh === '1')).setMimeType(ContentService.MimeType.JSON);
  }
  // Mọi trường hợp khác (…/exec, …/exec?action=app) → mở trang web app; trang tự hỏi Mã truy cập
  return HtmlService.createHtmlOutputFromFile(CONFIG.APP_FILE)
    .setTitle(CONFIG.APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Body không phải JSON' }); }
  return json_(handlePost_(body));
}

// Trang web app chạy trong Apps Script gọi hàm này qua google.script.run.
// req = { method: 'GET' | 'POST', key, body }. Trả về CHUỖI JSON (nhanh hơn để Apps Script tự chuyển đổi object lớn).
function webApi(req) {
  req = req || {};
  if (req.method === 'GET') {
    if (!checkKey_(req.key)) return JSON.stringify({ ok: false, error: 'Sai mã truy cập' });
    return getDataJson_(!!(req.body && req.body.fresh));
  }
  return JSON.stringify(handlePost_(Object.assign({}, req.body || {}, { key: req.key })));
}

function handlePost_(body) {
  if (!checkKey_(body.key)) return { ok: false, error: 'Sai mã truy cập' };
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (body.action === 'sync') return sync_(body);
    if (body.action === 'map') return mapMany_([[body.from, body.to]], body.note);
    if (body.action === 'mapMany') return mapMany_(body.pairs || [], body.note);
    if (body.action === 'unmap') return unmap_(body.from);
    return { ok: false, error: 'action không hợp lệ' };
  } catch (err) {
    log_('LỖI', String(err));
    return { ok: false, error: String(err) };
  } finally {
    lock.releaseLock();
  }
}

function checkKey_(k) {
  const real = PropertiesService.getScriptProperties().getProperty(CONFIG.PROP_KEY);
  return !!real && k === real;
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function log_(action, detail) {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_LOG);
  if (sh) sh.appendRow([new Date(), action, detail]);
}

// ---------- Đồng bộ: thay toàn bộ dòng cùng Loại có Ngày >= from ----------
function sync_(b) {
  if (CONFIG.TYPES.indexOf(b.type) < 0) throw new Error('type phải là MUA hoặc BAN');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.from)) throw new Error('from sai định dạng');
  const rows = (b.rows || []).map(function (r) {
    // r = [date, key, name, code, unit, qty, ret, stock]
    return [String(r[0]), b.type, r[1], r[2], r[3], r[4], Number(r[5]) || 0, Number(r[6]) || 0, r[7] || ''];
  });
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_DATA);
  const n = sh.getLastRow() - 1;
  const old = n > 0 ? sh.getRange(2, 1, n, CONFIG.DATA_HEADERS.length).getValues() : [];
  const keep = old.filter(function (r) { return !(r[1] === b.type && String(r[0]) >= b.from); });
  const all = keep.concat(rows).sort(function (a, c) { return String(a[0]) < String(c[0]) ? -1 : String(a[0]) > String(c[0]) ? 1 : 0; });

  if (n > 0) sh.getRange(2, 1, n, CONFIG.DATA_HEADERS.length).clearContent();
  if (all.length) {
    sh.getRange(2, 1, all.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, all.length, CONFIG.DATA_HEADERS.length).setValues(all);
  }
  const props = PropertiesService.getScriptProperties();
  props.setProperty('LAST_SYNC_' + b.type, JSON.stringify({ at: new Date().toISOString(), from: b.from, to: b.to, rows: rows.length }));
  cachePutRows_(JSON.stringify(all.map(rowOut_))); // làm mới bộ nhớ đệm luôn, lần mở web app sau vẫn nhanh
  log_('sync ' + b.type, b.from + ' → ' + b.to + ': ' + rows.length + ' dòng (tổng ' + all.length + ')');
  return { ok: true, rows: rows.length, total: all.length };
}

// ---------- Bảng quy đổi ----------
// pairs = [[keyGốc, keyĐích], ...] — ghi tất cả trong 1 lần (nhanh hơn nhiều so với từng dòng)
function mapMany_(pairs, note) {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_MAP);
  const n = sh.getLastRow() - 1;
  const vals = n > 0 ? sh.getRange(2, 1, n, 4).getValues() : [];
  const idx = {};
  vals.forEach(function (r, i) { if (r[0]) idx[r[0]] = i; });
  const now = new Date();
  pairs.forEach(function (p) {
    const from = p && p[0], to = p && p[1];
    if (!from || !to) throw new Error('Thiếu key gốc hoặc key đích');
    if (from === to) throw new Error('Key gốc trùng key đích: ' + from);
    const row = [from, to, note || '', now];
    if (idx[from] != null) vals[idx[from]] = row;
    else { idx[from] = vals.length; vals.push(row); }
  });
  if (vals.length) sh.getRange(2, 1, vals.length, 4).setValues(vals);
  log_('map', pairs.map(function (p) { return p[0] + ' → ' + p[1]; }).join(' ; '));
  return { ok: true, count: pairs.length };
}

function unmap_(from) {
  if (!from) throw new Error('Thiếu key gốc');
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_MAP);
  const n = sh.getLastRow() - 1;
  const vals = n > 0 ? sh.getRange(2, 1, n, 1).getValues() : [];
  for (let i = vals.length - 1; i >= 0; i--) if (vals[i][0] === from) sh.deleteRow(i + 2);
  log_('unmap', from);
  return { ok: true };
}

// ---------- Trả dữ liệu cho web app ----------
// Trả chuỗi JSON { ok, data, map, meta }. Phần data (lớn) lấy từ bộ nhớ đệm nếu có.
function getDataJson_(fresh) {
  let rowsJson = fresh ? null : cacheGetRows_();
  if (!rowsJson) {
    const d = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_DATA);
    const dn = d.getLastRow() - 1;
    const data = dn > 0 ? d.getRange(2, 1, dn, CONFIG.DATA_HEADERS.length).getValues().map(rowOut_) : [];
    rowsJson = JSON.stringify(data);
    cachePutRows_(rowsJson);
  }
  const m = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_MAP);
  const mn = m.getLastRow() - 1;
  const map = {};
  if (mn > 0) m.getRange(2, 1, mn, 2).getValues().forEach(function (r) { if (r[0] && r[1]) map[r[0]] = r[1]; });
  const props = PropertiesService.getScriptProperties();
  const meta = {};
  CONFIG.TYPES.forEach(function (t) { const v = props.getProperty('LAST_SYNC_' + t); meta[t] = v ? JSON.parse(v) : null; });
  return '{"ok":true,"data":' + rowsJson + ',"map":' + JSON.stringify(map) + ',"meta":' + JSON.stringify(meta) + '}';
}

// Một dòng DATA → [date, type, key, name, code, unit, qty, ret, stock] (không có kiểu Date)
function rowOut_(r) {
  return [String(r[0]), r[1], String(r[2]), String(r[3]), String(r[4]), String(r[5]), Number(r[6]) || 0, Number(r[7]) || 0, String(r[8] || '')];
}

// ---------- Bộ nhớ đệm (CacheService, chia mảnh) ----------
function cachePutRows_(s) {
  const c = CacheService.getScriptCache();
  const parts = {};
  const n = Math.ceil(s.length / CONFIG.CACHE_CHUNK);
  for (let i = 0; i < n; i++) parts['ROWS_' + i] = s.substr(i * CONFIG.CACHE_CHUNK, CONFIG.CACHE_CHUNK);
  parts.ROWS_N = String(n);
  try { c.putAll(parts, CONFIG.CACHE_SECONDS); } catch (e) { c.remove('ROWS_N'); } // quá lớn → bỏ qua, đọc thẳng sheet
}

function cacheGetRows_() {
  const c = CacheService.getScriptCache();
  const n = Number(c.get('ROWS_N'));
  if (!n) return null;
  const keys = [];
  for (let i = 0; i < n; i++) keys.push('ROWS_' + i);
  const got = c.getAll(keys);
  let s = '';
  for (let i = 0; i < keys.length; i++) { if (got[keys[i]] == null) return null; s += got[keys[i]]; }
  return s;
}

// Chạy tay trong editor nếu vừa sửa sheet DATA bằng tay và muốn web app thấy ngay
function clearCache() {
  CacheService.getScriptCache().remove('ROWS_N');
}
