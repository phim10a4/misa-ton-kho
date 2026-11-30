// Cầu nối giữa trang MISA (inject.js) và background.js
window.addEventListener('message', (ev) => {
  const m = ev.data;
  if (ev.source !== window || !m || !m.__misaTon || m.dir !== 'toContent') return;
  chrome.runtime.sendMessage({ from: 'page', type: m.type, payload: m.payload }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'runSync') {
    window.postMessage({ __misaTon: true, dir: 'toPage', type: 'sync', payload: msg.payload }, '*');
    sendResponse({ started: true });
  }
});
