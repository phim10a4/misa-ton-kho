const FIELDS = ['scriptUrl', 'accessKey', 'webAppUrl', 'syncDays', 'autoEveryDays', 'autoDays'];
const NUMBERS = ['syncDays', 'autoEveryDays', 'autoDays'];
const DEFAULTS = { scriptUrl: '', accessKey: '', webAppUrl: '', syncDays: 120, autoEveryDays: 0, autoDays: 10 };
const $ = (id) => document.getElementById(id);
const dt = (t) => new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

async function render() {
  const { settings = {}, templates = {}, status } = await chrome.storage.local.get(['settings', 'templates', 'status']);
  const s = { ...DEFAULTS, ...settings };
  FIELDS.forEach((f) => { if (document.activeElement !== $(f)) $(f).value = s[f]; });

  const mark = (t, label) => (templates[t] ? `<span class="ok">✓</span> ${label}` : `<span class="err">✗</span> ${label} — mở báo cáo này trên MISA một lần`);
  $('tpl').innerHTML = mark('MUA', 'Sổ chi tiết mua hàng') + '<br>' + mark('BAN', 'Sổ chi tiết bán hàng');

  if (status) {
    const cls = { done: 'ok', error: 'err', running: 'run', waiting: 'run' }[status.state] || '';
    const last = status.lastSync ? `<br>Lần đồng bộ xong gần nhất: ${dt(status.lastSync)}` : '';
    const range = status.range ? `<br>Khoảng ngày: ${status.range}` : '';
    $('status').innerHTML = `<span class="${cls}">${status.msg || ''}</span>${range}${last}`;
  }
  const lastSync = (status && status.lastSync) || 0;
  $('auto').innerHTML = s.autoEveryDays > 0
    ? `Tự đồng bộ: mỗi <b>${s.autoEveryDays} ngày</b>, kéo <b>${s.autoDays} ngày</b> gần nhất · lần tới: <b>${lastSync ? dt(lastSync + s.autoEveryDays * 86400000) : 'ngay khi mở MISA'}</b>
       <br><span class="mute">Chỉ chạy khi Chrome đang mở và có tab MISA đã đăng nhập; lỡ hạn thì tự chạy bù lần sau mở MISA.</span>`
    : 'Tự đồng bộ: <b>tắt</b>';
  $('webLink').innerHTML = s.webAppUrl ? `<a href="${s.webAppUrl}" target="_blank">Mở trang xem tồn →</a>` : '';
}

$('save').onclick = async () => {
  const settings = {};
  FIELDS.forEach((f) => { settings[f] = NUMBERS.includes(f) ? Number($(f).value) || 0 : $(f).value.trim(); });
  if (!settings.syncDays) settings.syncDays = DEFAULTS.syncDays;
  if (!settings.autoDays) settings.autoDays = DEFAULTS.autoDays;
  await chrome.storage.local.set({ settings });
  await chrome.runtime.sendMessage({ type: 'settingsChanged' });
  $('save').textContent = 'Đã lưu ✓';
  setTimeout(() => ($('save').textContent = 'Lưu cài đặt'), 1500);
};
$('sync').onclick = () => chrome.runtime.sendMessage({ type: 'syncNow' });

chrome.storage.onChanged.addListener(render);
render();
