// Holds the WebSocket in the extension service worker so the website's CSP cannot block it.
chrome.runtime.onConnect.addListener(port => {
  let ws = null;
  let closedByPort = false;

  const safePost = msg => {
    if (closedByPort) return;
    try {
      port.postMessage(msg);
    } catch {
      closedByPort = true;
    }
  };

  port.onMessage.addListener(m => {
    if (!m || typeof m !== 'object') return;

    if (m.stop) {
      closedByPort = true;
      if (ws) {
        try { ws.close(); } catch {}
        ws = null;
      }
      return;
    }

    if (m.open) {
      if (ws) {
        try { ws.close(); } catch {}
        ws = null;
      }
      let wsUrl;
      try {
        wsUrl = m.open.replace(/^http/i, 'ws').replace(/\/+$/, '');
        ws = new WebSocket(wsUrl);
      } catch {
        safePost({ t: 'wp-error', message: 'Invalid server URL' });
        return port.disconnect();
      }

      ws.onopen = () => {
        ws.send(JSON.stringify({
          t: 'join',
          room: m.room,
          name: m.name || 'Guest',
          kind: 'extension'
        }));
        if (m.label) {
          ws.send(JSON.stringify({ t: 'chat', text: `synced video: ${m.label}` }));
        }
        safePost({ t: 'open' });
      };

      ws.onmessage = e => {
        try {
          const data = JSON.parse(e.data);
          // Only forward playback sync messages into the page.
          if (data.t === 'pong' || data.t === 'state') {
            safePost(data);
          } else if (data.t === 'welcome' && data.state) {
            safePost(data.state);
          }
        } catch {
          // Ignore malformed payloads.
        }
      };

      ws.onerror = () => {
        safePost({ t: 'wp-error', message: 'Connection error' });
      };

      ws.onclose = () => {
        ws = null;
        if (!closedByPort) {
          try { port.disconnect(); } catch {}
        }
      };
      return;
    }

    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(m));
    }
  });

  port.onDisconnect.addListener(() => {
    closedByPort = true;
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
    }
  });
});
