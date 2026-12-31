const $ = id => document.getElementById(id);
const keys = ['server', 'room', 'name'];

const fmtDur = sec => {
  if (!Number.isFinite(sec) || sec <= 0) return '?';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}:${String(r).padStart(2, '0')}`;
};

let invitedRoomId = '';
chrome.storage.local.get(keys).then(saved => {
  for (const k of keys) $(k).value = saved[k] || '';
});

// Auto-fill server and silent roomId when pasting a Watch Party invite link.
$('invite').addEventListener('input', () => {
  const raw = $('invite').value.trim();
  try {
    const u = new URL(raw);
    const room = u.searchParams.get('room');
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      $('server').value = u.origin;
      if (room) {
        invitedRoomId = room;
        if (!$('room').value.trim()) $('room').value = room;
      }
    }
  } catch {
    invitedRoomId = '';
  }
});
$('room').addEventListener('input', () => { invitedRoomId = ''; });

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    $('status').textContent = 'No active tab found.';
    return;
  }

  $('disconnect').onclick = async () => {
    try {
      await chrome.tabs.sendMessage(tab.id, { wpAction: 'disconnect' });
      $('status').textContent = 'Disconnected from this tab.';
      $('disconnect').hidden = true;
    } catch {
      $('status').textContent = 'Nothing connected on this tab.';
    }
  };

  // Detect videos in all frames (including cross-origin embeds & open shadow DOMs).
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => {
        const out = [];
        const walk = root => {
          for (const v of root.querySelectorAll('video')) {
            const r = v.getBoundingClientRect();
            out.push({
              index: out.length,
              duration: Number.isFinite(v.duration) ? v.duration : 0,
              width: v.videoWidth || Math.round(r.width) || 0,
              height: v.videoHeight || Math.round(r.height) || 0,
              area: (r.width || 0) * (r.height || 0),
              paused: v.paused,
              host: location.hostname || 'embedded frame'
            });
          }
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) walk(el.shadowRoot);
          }
        };
        try { walk(document); } catch {}
        return out;
      }
    });

    const found = [];
    for (const { frameId, result } of frames) {
      if (!Array.isArray(result)) continue;
      for (const info of result) {
        found.push({ frameId, ...info });
      }
    }

    // Sort biggest visible video first (puts the movie player above tiny ad videos).
    found.sort((a, b) => (b.area || 0) - (a.area || 0) || (b.duration || 0) - (a.duration || 0));

    if (!found.length) {
      $('status').textContent = 'No video found yet. Start playing the video first, then reopen this popup.';
      return;
    }

    $('status').textContent = 'Pick the video to sync:';
    found.forEach((info, i) => {
      const btn = document.createElement('button');
      if (i === 0) btn.classList.add('primary');
      const main = document.createElement('span');
      main.textContent = `${i === 0 ? '★ ' : ''}Video ${i + 1}: ${fmtDur(info.duration)} · ${info.paused ? 'paused' : 'playing'}`;
      const sub = document.createElement('span');
      sub.className = 'vid-sub';
      if (i === 0) sub.style.color = '#3b2f10';
      sub.textContent = `${info.width}×${info.height} · ${info.host}`;
      btn.append(main, sub);

      btn.onclick = async () => {
        const cfg = Object.fromEntries(keys.map(k => [k, $(k).value.trim()]));
        const password = $('password')?.value || '';
        if (!cfg.server || (!cfg.room && !invitedRoomId)) {
          $('status').textContent = 'Enter your server URL and room name (or paste an invite link).';
          return;
        }
        if (!/^https?:\/\//i.test(cfg.server)) {
          $('status').textContent = 'Server URL must start with http:// or https://';
          return;
        }
        await chrome.storage.local.set(cfg);
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, frameIds: [info.frameId] },
          files: ['sync.js', 'content.js']
        });
        await chrome.tabs.sendMessage(tab.id, { ...cfg, roomId: invitedRoomId, password, index: info.index }, { frameId: info.frameId });
        $('status').textContent = `Synced to "${cfg.room || invitedRoomId}". Look for the pill on the video.`;
        $('disconnect').hidden = false;
      };
      $('list').append(btn);
    });
  } catch {
    $('status').textContent = 'Chrome does not allow extensions on this page.';
  }
})();
