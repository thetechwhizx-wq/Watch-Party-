if (!window.__wp) {
  window.__wp = true;
  let port, sync;
  chrome.runtime.onMessage.addListener(cfg => {
    const video = document.querySelectorAll('video')[cfg.index];
    if (!video) return;
    port?.disconnect(); sync?.stop();
    sync = makeSync(m => port?.postMessage(m), () => alert('Watch Party: press play on the video to join.'));
    sync.attach(video);
    (function connect() {
      port = chrome.runtime.connect();
      port.onMessage.addListener(m => m.t === 'open' ? sync.ping() : sync.receive(m));
      port.onDisconnect.addListener(() => setTimeout(connect, 2000));
      port.postMessage({ open: cfg.server, room: cfg.room, name: cfg.name,
        label: `${document.title}, ${Math.round(video.duration) || '?'} seconds` });
    })();
    clearInterval(window.__wpPing);
    window.__wpPing = setInterval(() => sync.ping(), 10000); // also keeps the worker awake
  });
}
