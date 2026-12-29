// Holds the socket, so the website's security rules don't block it.
chrome.runtime.onConnect.addListener(port => {
  let ws;
  port.onMessage.addListener(m => {
    if (m.open) {
      try { ws = new WebSocket(m.open.replace(/^http/, 'ws')); } catch { return port.disconnect(); }
      ws.onopen = () => { ws.send(JSON.stringify({ t: 'join', room: m.room, name: m.name }));
        ws.send(JSON.stringify({ t: 'chat', text: 'selected video: ' + m.label }));
        port.postMessage({ t: 'open' }); };
      ws.onmessage = e => port.postMessage(JSON.parse(e.data));
      ws.onclose = () => port.disconnect();
    } else if (ws?.readyState === 1) ws.send(JSON.stringify(m));
  });
  port.onDisconnect.addListener(() => ws?.close());
});
