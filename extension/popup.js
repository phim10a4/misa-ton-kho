const FIELDS = ['scriptUrl', 'accessKey', 'webAppUrl', 'syncDays', 'autoMinutes'];
const DEFAULTS = { scriptUrl: '', accessKey: '', webAppUrl: '', syncDays: 120, autoMinutes: 0 };
const $ = (id) => document.getElementById(id);

async function render() {
  const { settings = {}, templates = {}, status } = await chrome.storage.local.get(['settings', 'templates', 'status']);
  const s = { ...DEFAULTS, ...settings };
  FIELDS.forEach((f) => { if (document.activeElement !== $(f)) $(f).value = s[f]; });

  const mark = (t, label) => (templates[t] ? `<span class="ok">✓</span> ${label}` : `<span class="err">✗</span> ${label} — mở báo cáo này trên MISA một lần`);
  $('tpl').innerHTML = mark('MUA', 'Sổ chi tiết mua hàng') + '<br>' + mark('BAN', 'Sổ chi tiết bán hàng');

  if (status) {
    const cls = { done: 'ok', error: 'err', running: 'run' }[status.state] || '';
    const last = status.lastSync ? `<br>Lần đồng bộ xong gần nhất: ${new Date(status.lastSync).toLocaleString('vi-VN')}` : '';
    const range = status.range ? `<br>Khoảng ngày: ${status.range}` : '';
    $('status').innerHTML = `<span class="${cls}">${status.msg || ''}</span>${range}${last}`;
  }
  $('webLink').innerHTML = s.webAppUrl ? `<a href="${s.webAppUrl}" target="_blank">Mở trang xem tồn →</a>` : '';
}

$('save').onclick = async () => {
  const settings = {};
  FIELDS.forEach((f) => { settings[f] = ['syncDays', 'autoMinutes'].includes(f) ? Number($(f).value) || 0 : $(f).value.trim(); });
  await chrome.storage.local.set({ settings });
  await chrome.runtime.sendMessage({ type: 'settingsChanged' });
  $('save').textContent = 'Đã lưu ✓';
  setTimeout(() => ($('save').textContent = 'Lưu cài đặt'), 1500);
};
$('sync').onclick = () => chrome.runtime.sendMessage({ type: 'syncNow' });

chrome.storage.onChanged.addListener(render);
render();
