/* Theme picker + auto photobooth.
   Uses only the public window.FrameStudio API and existing controls
   (template cards, frame-count buttons). */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const THEMES = [
    // key, short name, strip colour, text colour, accent colour
    ['editorial', 'Editorial', '#14142b', '#e8e8f4', '#00f0ff'],
    ['flash', 'Flash party', '#1c1406', '#ffe14d', '#ffe14d'],
    ['pop', 'Pop edition', '#101a3a', '#e8f8ff', '#00f0ff'],
    ['contact', 'Contact sheet', '#f1efe6', '#15151e', '#15151e'],
    ['midnight', 'Midnight', '#0a0a1a', '#d9c8ff', '#ff2bd6'],
    ['summer', 'Summer 8', '#ffe9c4', '#6b2d12', '#ff7a29'],
    ['gameboy', 'Game Boy', '#9bbc0f', '#0f380f', '#306230'],
    ['synthwave', 'Synthwave', '#1a0b3d', '#ff71ce', '#01cdfe'],
    ['candy', 'Candy pop', '#ffd6ec', '#7a2d5a', '#ff5fa8'],
    ['love', 'Love letter', '#3b0a1e', '#ffd9d9', '#ff4d6d'],
    ['terminal', 'Terminal', '#04100a', '#3dff7a', '#1fa04f'],
    ['instant', 'Instant', '#f3efe6', '#2a2a2a', '#d2cabb']
  ];
  const INTERVALS = [5, 10, 30];
  const DEFAULT_INTERVAL = 30;
  const API = () => window.FrameStudio;
  const state = () => API().getState();
  const frameCount = () => (state().frameCount === 3 ? 3 : 4);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------------- Theme + frames picker (left column) ---------------- */
  function buildPicker() {
    const heading = $('.studio-heading');
    if (!heading || $('.studio-picker')) return;
    const wrap = document.createElement('div');
    wrap.className = 'studio-picker';
    wrap.innerHTML =
      '<p class="picker-label" id="theme-label">Theme</p>' +
      '<div class="theme-list" role="radiogroup" aria-labelledby="theme-label"></div>' +
      '<p class="picker-label" id="frames-label">Frames</p>' +
      '<div class="frames-toggle" role="radiogroup" aria-labelledby="frames-label"></div>' +
      '<button class="button button-light booth-cta" type="button" id="booth-open">Start photobooth <span>●</span></button>' +
      '<p class="booth-hint">3-2-1 countdown, then a new photo on a timer. Retake any frame you don’t like.</p>';
    heading.appendChild(wrap);

    const list = $('.theme-list', wrap);
    THEMES.forEach(([key, name, bg, fg, accent]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'theme-chip';
      b.dataset.theme = key;
      b.setAttribute('role', 'radio');
      b.innerHTML = '<span class="chip-swatch" aria-hidden="true"><b style="background:' + bg + '"></b><b style="background:' + accent + '"></b><b style="background:' + fg + '"></b></span><span class="chip-name">' + name + '</span>';
      b.addEventListener('click', () => chooseTheme(key));
      list.appendChild(b);
    });
    list.addEventListener('keydown', e => roving(e, $$('.theme-chip', list)));

    const frames = $('.frames-toggle', wrap);
    [3, 4].forEach(n => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'theme-chip frames-chip';
      b.dataset.frames = String(n);
      b.setAttribute('role', 'radio');
      b.textContent = n + ' frames';
      b.addEventListener('click', () => chooseFrames(n));
      frames.appendChild(b);
    });
    frames.addEventListener('keydown', e => roving(e, $$('.frames-chip', frames)));
    $('#booth-open', wrap).addEventListener('click', () => openBooth({ mode: 'sequence' }));
  }

  function roving(e, items) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    const next = items[(i + step + items.length) % items.length];
    next.focus();
    next.click();
  }

  function chooseTheme(key) {
    if (API() && typeof API().setTemplate === 'function') API().setTemplate(key);
    syncPicker();
  }
  function chooseFrames(n) {
    const btn = $('[data-frame-count="' + n + '"]');
    if (btn) btn.click();
    syncPicker();
  }
  function syncPicker() {
    const film = $('#large-film');
    const theme = film ? film.dataset.template : 'editorial';
    $$('.theme-chip[data-theme]').forEach(b => {
      const on = b.dataset.theme === theme;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    let count = 4;
    try { count = frameCount(); } catch (_) {}
    $$('.frames-chip').forEach(b => {
      const on = Number(b.dataset.frames) === count;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  }

  /* ---------------- Photobooth ---------------- */
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SETTINGS_KEY = 'frame-studio-booth-settings-v1';
  const booth = { run: 0, seq: false, skip: false, stream: null, facing: 'user', interval: DEFAULT_INTERVAL, open: false, busy: false, flash: !reduceMotion, torch: false, target: null };
  try {
    const saved = JSON.parse(sessionStorage.getItem(SETTINGS_KEY) || '{}');
    if (INTERVALS.includes(saved.interval)) booth.interval = saved.interval;
    if (typeof saved.flash === 'boolean') booth.flash = saved.flash;
  } catch (_) {}
  const saveSettings = () => { try { sessionStorage.setItem(SETTINGS_KEY, JSON.stringify({ interval: booth.interval, flash: booth.flash })); } catch (_) {} };
  let modal, video, countEl, flashEl, statusEl, thumbsEl, startBtn, shootBtn, intervalSel, lastFocus, lightEl, lightNum, counterText, counterDots, flashBtn;

  function buildModal() {
    if (modal) return;
    modal = document.createElement('div');
    modal.className = 'booth';
    modal.id = 'booth';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'booth-title');
    modal.setAttribute('aria-hidden', 'true');
    modal.innerHTML =
      '<div class="booth-card">' +
      '<div class="booth-top"><h2 id="booth-title">Photobooth</h2>' +
      '<button type="button" class="close-camera" id="booth-close" aria-label="Close photobooth">×</button></div>' +
      '<div class="booth-view" id="booth-view">' +
      '<video id="booth-video" autoplay playsinline muted></video>' +
      '<div class="booth-count" id="booth-count" aria-hidden="true"></div>' +
      '<div class="booth-flash" id="booth-flash" aria-hidden="true"></div>' +
      '<div class="booth-counter" aria-hidden="true"><span id="booth-counter-text"></span><span class="booth-dots" id="booth-dots"></span></div>' +
      '<div class="booth-error" id="booth-error" hidden></div></div>' +
      '<p class="booth-status" id="booth-status" role="status" aria-live="polite">Starting camera…</p>' +
      '<div class="booth-controls">' +
      '<button type="button" class="button button-light" id="booth-start">Start</button>' +
      '<button type="button" class="button booth-ghost" id="booth-shoot" hidden>Shoot now</button>' +
      '<label class="booth-interval">Pause between photos ' +
      '<select id="booth-interval">' + INTERVALS.map(n => '<option value="' + n + '"' + (n === DEFAULT_INTERVAL ? ' selected' : '') + '>' + n + ' seconds</option>').join('') + '</select></label>' +
      '<button type="button" class="button booth-ghost" id="booth-flash-toggle" aria-pressed="true">Flash: On</button>' +
      '<button type="button" class="reset-button" id="booth-flip">Switch camera</button>' +
      '<button type="button" class="reset-button" id="booth-done">Done</button></div>' +
      '<div class="booth-thumbs" id="booth-thumbs"></div></div>' +
      '<div class="booth-light" id="booth-light" aria-hidden="true"><span id="booth-light-num"></span></div>';
    document.body.appendChild(modal);
    video = $('#booth-video', modal);
    countEl = $('#booth-count', modal);
    flashEl = $('#booth-flash', modal);
    statusEl = $('#booth-status', modal);
    thumbsEl = $('#booth-thumbs', modal);
    startBtn = $('#booth-start', modal);
    shootBtn = $('#booth-shoot', modal);
    intervalSel = $('#booth-interval', modal);
    lightEl = $('#booth-light', modal);
    lightNum = $('#booth-light-num', modal);
    counterText = $('#booth-counter-text', modal);
    counterDots = $('#booth-dots', modal);
    flashBtn = $('#booth-flash-toggle', modal);
    intervalSel.value = String(booth.interval);
    syncFlashButton();
    flashBtn.addEventListener('click', () => {
      booth.flash = !booth.flash;
      syncFlashButton();
      saveSettings();
      say(booth.flash ? 'Flash on: the screen lights up for the last second before each photo.' : 'Flash off.');
    });

    $('#booth-close', modal).addEventListener('click', closeBooth);
    $('#booth-done', modal).addEventListener('click', closeBooth);
    startBtn.addEventListener('click', onStartClick);
    shootBtn.addEventListener('click', () => { booth.skip = true; });
    intervalSel.addEventListener('change', () => { booth.interval = Number(intervalSel.value); saveSettings(); });
    $('#booth-flip', modal).addEventListener('click', flipCamera);
    modal.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); closeBooth(); return; }
      if (e.key !== 'Tab') return;
      const f = $$('button:not([hidden]):not([disabled]), select', modal).filter(el => el.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && booth.open && !modal.contains(document.activeElement)) { e.preventDefault(); closeBooth(); }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && booth.open && (booth.seq || booth.busy)) {
        stopRun();
        say('Paused because the tab was hidden. Press Start to continue.');
        updateControls();
      }
    });
  }

  const say = t => { if (statusEl) statusEl.textContent = t; };

  function syncFlashButton() {
    if (!flashBtn) return;
    flashBtn.textContent = 'Flash: ' + (booth.flash ? 'On' : 'Off');
    flashBtn.setAttribute('aria-pressed', String(booth.flash));
  }
  async function setTorch(on) {
    const track = booth.stream && booth.stream.getVideoTracks()[0];
    if (!track || !booth.torch) return;
    try { await track.applyConstraints({ advanced: [{ torch: on }] }); } catch (_) {}
  }
  function lightOn(label) {
    if (!booth.flash || !lightEl) return;
    if (booth.facing === 'user') { lightNum.textContent = label || ''; lightEl.classList.add('on'); }
    else setTorch(true);
  }
  function lightOff() {
    if (lightEl) { lightEl.classList.remove('on'); lightNum.textContent = ''; }
    setTorch(false);
  }
  function updateCounter() {
    if (!counterText) return;
    const total = frameCount();
    const photos = state().photos || [];
    let taken = 0;
    for (let i = 0; i < total; i++) if (photos[i] && photos[i].src) taken++;
    counterText.textContent = booth.target != null ? 'PHOTO ' + (booth.target + 1) + ' / ' + total : taken + ' / ' + total + ' TAKEN';
    counterDots.innerHTML = '';
    for (let i = 0; i < total; i++) {
      const d = document.createElement('i');
      if (photos[i] && photos[i].src) d.className = 'on';
      if (i === booth.target) d.className = (d.className + ' now').trim();
      counterDots.appendChild(d);
    }
  }
  const stopRun = () => { booth.run++; booth.seq = false; booth.busy = false; booth.skip = false; booth.target = null; countEl.textContent = ''; lightOff(); updateCounter(); };

  function frameAspect(i) {
    const f = $$('#film-images .film-photo')[i];
    const w = f && f.offsetWidth, h = f && f.offsetHeight;
    return w && h ? w / h : 4 / 3;
  }
  function setAspect(i) {
    $('#booth-view', modal).style.setProperty('--ar', String(frameAspect(i)));
  }

  async function startCamera() {
    const err = $('#booth-error', modal);
    err.hidden = true;
    stopCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      err.hidden = false;
      err.textContent = 'This browser can’t open the camera here. Camera access needs https or localhost. You can still use Upload.';
      return false;
    }
    try {
      booth.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: booth.facing, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false
      });
      video.srcObject = booth.stream;
      video.classList.toggle('is-rear', booth.facing !== 'user');
      const track = booth.stream.getVideoTracks()[0];
      booth.torch = !!(track && track.getCapabilities && track.getCapabilities().torch);
      await new Promise(res => {
        if (video.readyState >= 2) return res();
        video.onloadedmetadata = () => res();
        setTimeout(res, 2500);
      });
      return true;
    } catch (_) {
      err.hidden = false;
      err.textContent = 'Camera access was blocked or unavailable. Allow the camera in your browser, or close this and use Upload.';
      return false;
    }
  }
  function stopCamera() {
    if (booth.stream) booth.stream.getTracks().forEach(t => t.stop());
    booth.stream = null;
    if (video) video.srcObject = null;
  }
  async function flipCamera() {
    booth.facing = booth.facing === 'user' ? 'environment' : 'user';
    const was = booth.seq;
    stopRun();
    const ok = await startCamera();
    say(ok ? 'Camera switched.' : 'Could not switch camera.');
    updateControls();
    if (ok && was) say('Camera switched. Press Start to continue.');
  }

  function firstEmpty() {
    const photos = state().photos || [];
    for (let i = 0; i < frameCount(); i++) if (!photos[i] || !photos[i].src) return i;
    return -1;
  }

  function renderThumbs() {
    const photos = state().photos || [];
    const focused = document.activeElement && document.activeElement.closest ? document.activeElement.closest('.booth-thumb') : null;
    const focusIdx = focused && focused.parentElement === thumbsEl ? [...thumbsEl.children].indexOf(focused) : -1;
    thumbsEl.innerHTML = '';
    for (let i = 0; i < frameCount(); i++) {
      const cell = document.createElement('div');
      cell.className = 'booth-thumb';
      const pic = document.createElement('div');
      pic.className = 'booth-thumb-pic';
      pic.style.setProperty('--ar', String(frameAspect(i)));
      const p = photos[i];
      if (p && p.src) pic.style.backgroundImage = 'url("' + p.src + '")';
      else pic.textContent = String(i + 1);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'reset-button booth-retake';
      b.textContent = p && p.src ? 'Retake ' + (i + 1) : 'Take ' + (i + 1);
      b.addEventListener('click', () => retake(i));
      cell.append(pic, b);
      thumbsEl.appendChild(cell);
    }
    updateCounter();
    if (focusIdx >= 0) { const again = $$('.booth-retake', thumbsEl)[focusIdx]; if (again) again.focus(); }
  }

  function updateControls() {
    const running = booth.seq || booth.busy;
    const empty = firstEmpty();
    startBtn.textContent = running ? 'Pause' : empty === -1 ? 'Retake all' : (empty === 0 && !(state().photos || []).some(p => p && p.src)) ? 'Start' : 'Continue';
    shootBtn.hidden = !booth.seq;
    $$('.booth-retake', thumbsEl).forEach(b => { b.disabled = false; });
  }

  async function countdown(n, id) {
    for (let k = n; k >= 1; k--) {
      if (booth.run !== id) return false;
      countEl.textContent = String(k);
      countEl.classList.remove('pop'); void countEl.offsetWidth; countEl.classList.add('pop');
      if (k === 1) lightOn('1');
      const end = Date.now() + 1000;
      while (Date.now() < end) { if (booth.run !== id) { countEl.textContent = ''; return false; } await sleep(60); }
    }
    countEl.textContent = '';
    return booth.run === id;
  }

  async function waitSeconds(total, id, label) {
    const end = Date.now() + total * 1000;
    let lastShown = -1;
    while (true) {
      if (booth.run !== id) return false;
      if (booth.skip) { booth.skip = false; return true; }
      const left = Math.ceil((end - Date.now()) / 1000);
      if (left <= 0) return true;
      if (left !== lastShown && (left <= 10 || left % 5 === 0)) { say(label(left)); lastShown = left; }
      await sleep(150);
    }
  }

  function grabFrame(i) {
    const vw = video.videoWidth || 1280, vh = video.videoHeight || 960;
    const ar = frameAspect(i);
    let cw = vw, ch = vw / ar;
    if (ch > vh) { ch = vh; cw = vh * ar; }
    const sx = (vw - cw) / 2, sy = (vh - ch) / 2;
    const outW = Math.min(1280, Math.round(cw));
    const outH = Math.round(outW / ar);
    const c = document.createElement('canvas');
    c.width = outW; c.height = outH;
    const x = c.getContext('2d');
    if (booth.facing === 'user') { x.translate(outW, 0); x.scale(-1, 1); }
    x.drawImage(video, sx, sy, cw, ch, 0, 0, outW, outH);
    return c.toDataURL('image/jpeg', 0.9);
  }

  async function capture(i) {
    flashEl.classList.remove('go'); void flashEl.offsetWidth; flashEl.classList.add('go');
    const before = ((state().photos || [])[i] || {}).photoId || null;
    await API().setPhoto(i, grabFrame(i));
    const after = ((state().photos || [])[i] || {}).photoId || null;
    lightOff();
    renderThumbs();
    return after !== before;
  }

  async function shoot(i, id, waitSec, total) {
    booth.target = i;
    API().selectFrame(i, false);
    setAspect(i);
    renderThumbs();
    if (waitSec > 3) {
      const ok = await waitSeconds(waitSec - 3, id, s => 'Photo ' + (i + 1) + ' of ' + total + ' in ' + (s + 3) + ' seconds. Get in position.');
      if (!ok) return false;
    }
    say('Photo ' + (i + 1) + ' of ' + total + ': smile!');
    if (!(await countdown(3, id))) return false;
    const replaced = await capture(i);
    say(replaced ? 'Photo ' + (i + 1) + ' taken.' : 'Kept the existing photo for frame ' + (i + 1) + '.');
    return true;
  }

  async function sequence(from, firstWait) {
    const id = ++booth.run;
    booth.seq = true; booth.busy = false; booth.skip = false;
    updateControls();
    const total = frameCount();
    for (let i = from; i < total; i++) {
      const wait = i === from ? (firstWait ? booth.interval : 0) : booth.interval;
      const ok = await shoot(i, id, wait, total);
      if (!ok) return;
    }
    if (booth.run !== id) return;
    booth.seq = false;
    booth.target = null;
    updateCounter();
    say('All ' + total + ' photos taken. Retake any you don’t like, or press Done.');
    updateControls();
  }

  async function retake(i) {
    if (!booth.stream && !(await startCamera())) return;
    const wasSeq = booth.seq;
    const id = ++booth.run;
    booth.seq = false; booth.busy = true; booth.skip = false;
    updateControls();
    const ok = await shoot(i, id, 0, frameCount());
    if (booth.run !== id) return;
    booth.busy = false;
    booth.target = null;
    updateCounter();
    if (ok && wasSeq && firstEmpty() !== -1) {
      say('Retake done. Continuing in ' + booth.interval + ' seconds.');
      sequence(firstEmpty(), true);
      return;
    }
    updateControls();
  }

  async function onStartClick() {
    if (booth.seq || booth.busy) {
      stopRun();
      say('Paused. Press Continue when you’re ready.');
      updateControls();
      return;
    }
    if (!booth.stream && !(await startCamera())) return;
    let from = firstEmpty();
    if (from === -1) {
      if (!window.confirm('Retake all frames? Your current photos will be replaced.')) return;
      from = 0;
    }
    sequence(from, from !== 0);
  }

  async function openBooth(opts) {
    if (!API()) return;
    buildModal();
    lastFocus = document.activeElement;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    booth.open = true;
    document.body.classList.add('booth-open');
    $('#booth-close', modal).focus();
    renderThumbs();
    setAspect(Math.min(state().activeFrame || 0, frameCount() - 1));
    updateControls();
    say('Starting camera…');
    const ok = await startCamera();
    if (!ok) { say('Camera not available.'); return; }
    say(opts && opts.mode === 'retake' ? 'Get ready to retake frame ' + (opts.index + 1) + '.' : 'Camera ready. Press Start for a 3-2-1 countdown.');
    updateControls();
    if (opts && opts.mode === 'retake') retake(opts.index);
  }

  function closeBooth() {
    if (!modal) return;
    stopRun();
    stopCamera();
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    booth.open = false;
    document.body.classList.remove('booth-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  /* ---------------- Photos tab: booth + retake buttons ---------------- */
  function addPhotoTabButtons() {
    const actions = $('.capture-actions');
    if (!actions || $('#open-booth')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'button booth-ghost';
    b.id = 'open-booth';
    b.innerHTML = 'Photobooth <span>◉</span>';
    b.addEventListener('click', () => openBooth({ mode: 'sequence' }));
    actions.appendChild(b);

    const r = document.createElement('button');
    r.type = 'button';
    r.className = 'reset-button retake-selected';
    r.id = 'retake-selected';
    r.addEventListener('click', () => openBooth({ mode: 'retake', index: Math.min(state().activeFrame || 0, frameCount() - 1) }));
    actions.parentElement.appendChild(r);
    const label = () => { r.textContent = 'Retake frame ' + ((state().activeFrame || 0) + 1) + ' with the timer'; };
    label();
    document.addEventListener('frame-studio-frame-selected', label);
  }

  function init() {
    if (!API()) return;
    buildPicker();
    addPhotoTabButtons();
    syncPicker();
    const film = $('#large-film');
    if (film) new MutationObserver(syncPicker).observe(film, { attributes: true, attributeFilter: ['data-template'] });
    document.addEventListener('frame-studio-local-change', syncPicker);
    $$('[data-frame-count]').forEach(b => b.addEventListener('click', () => setTimeout(syncPicker, 0)));
    const hint = $('#status');
    if (hint && /template above|pick a theme/i.test(hint.textContent)) hint.textContent = '';
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(init, 0));
  else setTimeout(init, 0);
})();
