/**
 * MISA Tồn Kho — backend Apps Script (gắn vào 1 Google Sheet).
 * - Nhận dữ liệu mua/bán đã gộp theo ngày từ Chrome extension (action=sync)
 * - Lưu bảng quy đổi tên hàng (action=map / unmap)
 * - Trả dữ liệu cho web app (GET ?action=data&key=...)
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
  if (!checkKey_(p.key)) return json_({ ok: false, error: 'Sai mã truy cập' });
  if (p.action === 'data') return json_(getData_());
  return json_({ ok: true, msg: 'MISA Tồn Kho backend đang chạy' });
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Body không phải JSON' }); }
  if (!checkKey_(body.key)) return json_({ ok: false, error: 'Sai mã truy cập' });
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (body.action === 'sync') return json_(sync_(body));
    if (body.action === 'map') return json_(map_(body.from, body.to, body.note));
    if (body.action === 'unmap') return json_(map_(body.from, null));
    return json_({ ok: false, error: 'action không hợp lệ' });
  } catch (err) {
    log_('LỖI', String(err));
    return json_({ ok: false, error: String(err) });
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
  log_('sync ' + b.type, b.from + ' → ' + b.to + ': ' + rows.length + ' dòng (tổng ' + all.length + ')');
  return { ok: true, rows: rows.length, total: all.length };
}

// ---------- Bảng quy đổi ----------
function map_(from, to, note) {
  if (!from) throw new Error('Thiếu key gốc');
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_MAP);
  const n = sh.getLastRow() - 1;
  const vals = n > 0 ? sh.getRange(2, 1, n, 1).getValues() : [];
  let idx = -1;
  for (let i = 0; i < vals.length; i++) if (vals[i][0] === from) { idx = i; break; }
  if (!to) {
    if (idx >= 0) sh.deleteRow(idx + 2);
    log_('unmap', from);
    return { ok: true };
  }
  if (from === to) throw new Error('Key gốc trùng key đích');
  const row = [from, to, note || '', new Date()];
  if (idx >= 0) sh.getRange(idx + 2, 1, 1, 4).setValues([row]);
  else sh.appendRow(row);
  log_('map', from + ' → ' + to);
  return { ok: true };
}

// ---------- Trả dữ liệu cho web app ----------
function getData_() {
  const ss = SpreadsheetApp.getActive();
  const d = ss.getSheetByName(CONFIG.SHEET_DATA);
  const m = ss.getSheetByName(CONFIG.SHEET_MAP);
  const dn = d.getLastRow() - 1, mn = m.getLastRow() - 1;
  const data = dn > 0 ? d.getRange(2, 1, dn, CONFIG.DATA_HEADERS.length).getValues().map(function (r) {
    // [date, type, key, name, code, unit, qty, ret, stock]
    return [String(r[0]), r[1], r[2], r[3], r[4], r[5], Number(r[6]) || 0, Number(r[7]) || 0, r[8]];
  }) : [];
  const map = {};
  if (mn > 0) m.getRange(2, 1, mn, 2).getValues().forEach(function (r) { if (r[0] && r[1]) map[r[0]] = r[1]; });
  const props = PropertiesService.getScriptProperties();
  const meta = {};
  CONFIG.TYPES.forEach(function (t) { const v = props.getProperty('LAST_SYNC_' + t); meta[t] = v ? JSON.parse(v) : null; });
  return { ok: true, data: data, map: map, meta: meta };
}
