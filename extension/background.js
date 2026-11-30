// Service worker: lưu cấu hình/mẫu báo cáo, hẹn giờ tự đồng bộ, gửi dữ liệu sang Apps Script.
const CONFIG = {
  MISA_TAB_URL: 'https://actapp.misa.vn/*',
  ALARM: 'misa-ton-auto-sync',
  DEFAULTS: { scriptUrl: '', accessKey: '', syncDays: 120, autoMinutes: 0, webAppUrl: '' },
};

const getSettings = async () => ({ ...CONFIG.DEFAULTS, ...(await chrome.storage.local.get('settings')).settings });
const setStatus = async (patch) => {
  const { status = {} } = await chrome.storage.local.get('status');
  await chrome.storage.local.set({ status: { ...status, ...patch, updatedAt: Date.now() } });
};
const ymd = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

async function scheduleAlarm() {
  const s = await getSettings();
  await chrome.alarms.clear(CONFIG.ALARM);
  if (s.autoMinutes > 0) chrome.alarms.create(CONFIG.ALARM, { periodInMinutes: Math.max(15, s.autoMinutes) });
}

async function startSync(trigger) {
  const s = await getSettings();
  if (!s.scriptUrl || !s.accessKey) return setStatus({ state: 'error', msg: 'Chưa nhập URL Apps Script / Mã truy cập' });
  const tabs = await chrome.tabs.query({ url: CONFIG.MISA_TAB_URL });
  if (!tabs.length) return setStatus({ state: 'error', msg: 'Không có tab MISA nào đang mở' });

  const { templates = {} } = await chrome.storage.local.get('templates');
  const { headers = {} } = await chrome.storage.session.get('headers');
  const to = new Date();
  const from = new Date(to.getTime() - s.syncDays * 86400000);
  const payload = { reqId: String(Date.now()), from: ymd(from), to: ymd(to), templates, headers };

  await setStatus({ state: 'running', msg: `Bắt đầu đồng bộ (${trigger})…`, reqId: payload.reqId });
  try {
    await chrome.tabs.sendMessage(tabs[0].id, { type: 'runSync', payload });
  } catch (e) {
    await setStatus({ state: 'error', msg: 'Tab MISA chưa sẵn sàng — tải lại trang MISA (F5) rồi thử lại' });
  }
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
      if (msg.type === 'headers') await chrome.storage.session.set({ headers: msg.payload });
      if (msg.type === 'template') {
        const { templates = {} } = await chrome.storage.local.get('templates');
        templates[msg.payload.type] = msg.payload.body;
        await chrome.storage.local.set({ templates });
      }
      if (msg.type === 'progress') await setStatus({ state: 'running', msg: `${msg.payload.type}: ${msg.payload.msg}` });
      if (msg.type === 'result') {
        if (!msg.payload.ok) return setStatus({ state: 'error', msg: msg.payload.error });
        try {
          const summary = await pushToAppsScript(msg.payload);
          await setStatus({ state: 'done', msg: summary, lastSync: Date.now(), range: `${msg.payload.from} → ${msg.payload.to}` });
        } catch (e) {
          await setStatus({ state: 'error', msg: String(e.message || e) });
        }
      }
      return;
    }
    if (msg.type === 'syncNow') { await startSync('bấm tay'); sendResponse({ ok: true }); }
    if (msg.type === 'settingsChanged') { await scheduleAlarm(); sendResponse({ ok: true }); }
  })();
  return true;
});

chrome.alarms.onAlarm.addListener((a) => { if (a.name === CONFIG.ALARM) startSync('tự động'); });
chrome.runtime.onInstalled.addListener(scheduleAlarm);
chrome.runtime.onStartup.addListener(scheduleAlarm);
chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
