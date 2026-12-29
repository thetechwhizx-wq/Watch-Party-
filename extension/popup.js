const $ = id => document.getElementById(id), keys = ['server', 'room', 'name'];
chrome.storage.local.get(keys).then(s => keys.forEach(k => ($(k).value = s[k] || '')));

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true },
      func: () => [...document.querySelectorAll('video')].map(v => ({
        d: Math.round(v.duration) || '?', size: `${v.videoWidth}×${v.videoHeight}`, paused: v.paused })) });
    let n = 0;
    for (const { frameId, result } of frames) result?.forEach((info, index) => {
      const b = document.createElement('button');
      b.textContent = `Video ${++n}: ${info.d}s, ${info.size}, ${info.paused ? 'paused' : 'playing'}`;
      b.onclick = async () => {
        const cfg = Object.fromEntries(keys.map(k => [k, $(k).value.trim()]));
        if (!cfg.server || !cfg.room) return ($('status').textContent = 'Enter the server and room code first.');
        await chrome.storage.local.set(cfg);
        await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, files: ['sync.js', 'content.js'] });
        await chrome.tabs.sendMessage(tab.id, { ...cfg, index }, { frameId });
        $('status').textContent = 'Syncing. Check the room chat to confirm.';
      };
      $('list').append(b);
    });
    $('status').textContent = n ? 'Pick the video to sync:' : 'No compatible video found on this page.';
  } catch { $('status').textContent = 'Chrome doesn’t allow extensions on this page.'; }
})();
