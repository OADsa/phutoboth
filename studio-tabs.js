/* Compact tabbed controls for the studio panel.
   Only classifies and re-parents existing nodes: no ids, listeners or
   IDs used by script.js / shared-strip.js are created, removed or renamed. */
(function () {
  const TABS = [
    { id: 'photos', label: 'Photos' },
    { id: 'style', label: 'Style' },
    { id: 'stickers', label: 'Stickers' },
    { id: 'share', label: 'Share' }
  ];
  const STORAGE_KEY = 'frame-studio-active-tab-v1';
  const ALERT_STATES = ['offline', 'error', 'blocked'];
  let controls = null, tabbar = null, dock = null, active = 'photos', syncMirror = null;

  const classify = el => {
    if (el.matches('.capture-tools')) return ['photos', 1];
    if (el.matches('.crop-editor')) return ['photos', 2];
    if (el.matches('.label-editor')) return ['style', 1];
    if (el.matches('.option-editor')) return ['style', 2];
    if (el.querySelector('#caption')) return ['style', 3];
    if (el.querySelector('.swatches')) return ['style', 4];
    if (el.querySelector('#tilt')) return ['style', 5];
    if (el.matches('.emoji-editor')) return ['stickers', 1];
    if (el.matches('.sticker-editor')) return ['stickers', 2];
    if (el.matches('.room-editor')) return ['share', 1];
    if (el.matches('.reaction-editor')) return ['share', 2];
    if (el.matches('.control-actions, .control-hint')) return ['dock', 0];
    return null;
  };

  function buildChrome() {
    if (tabbar) return;
    tabbar = document.createElement('div');
    tabbar.className = 'tabbar';
    tabbar.setAttribute('role', 'tablist');
    tabbar.setAttribute('aria-label', 'Studio controls');
    TABS.forEach(tab => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab-button';
      b.id = 'tab-' + tab.id;
      b.setAttribute('role', 'tab');
      b.dataset.tab = tab.id;
      b.textContent = tab.label;
      b.addEventListener('click', () => setTab(tab.id, true));
      tabbar.appendChild(b);
    });
    tabbar.addEventListener('keydown', e => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const i = TABS.findIndex(t => t.id === active);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1
        : (i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
      setTab(TABS[next].id, true);
    });
    controls.prepend(tabbar);

    dock = document.createElement('div');
    dock.className = 'controls-dock';
    syncMirror = document.createElement('p');
    syncMirror.className = 'sync-status tab-sync';
    syncMirror.hidden = true;
    syncMirror.setAttribute('aria-hidden', 'true');
    dock.appendChild(syncMirror);
    controls.appendChild(dock);
  }

  function foldRecovery() {
    const room = controls.querySelector('.room-editor');
    if (!room || room.querySelector('.recover-fold')) return;
    const ids = ['recovery-code', 'recovery-phrase-input', 'recover-room'];
    const nodes = [];
    ids.forEach(id => {
      const el = room.querySelector('#' + id);
      if (!el) return;
      const label = el.tagName === 'INPUT' ? room.querySelector('label[for="' + id + '"]') : null;
      if (label) nodes.push(label);
      nodes.push(el);
    });
    const anchor = room.querySelector('#room-code-display');
    if (!nodes.length || !anchor) return;
    const details = document.createElement('details');
    details.className = 'recover-fold';
    const summary = document.createElement('summary');
    summary.textContent = 'Lost your seat? Recover it';
    details.appendChild(summary);
    nodes.forEach(n => details.appendChild(n));
    room.insertBefore(details, anchor);
  }

  function organize() {
    if (!controls) return;
    buildChrome();
    [...controls.children].forEach(el => {
      if (el === tabbar || el === dock) return;
      const found = classify(el);
      if (!found) return;
      if (found[0] === 'dock') { dock.appendChild(el); return; }
      el.dataset.tabPanel = found[0];
      el.style.order = String(found[1]);
    });
    applyVisibility();
    foldRecovery();
    controls.dataset.tab = active;
  }

  function applyVisibility() {
    if (!controls) return;
    controls.querySelectorAll(':scope > [data-tab-panel]').forEach(el => {
      el.style.display = el.dataset.tabPanel === active ? '' : 'none';
    });
  }

  function setTab(id, focus) {
    if (!TABS.some(t => t.id === id)) id = 'photos';
    active = id;
    if (controls) controls.dataset.tab = id;
    applyVisibility();
    TABS.forEach(t => {
      const b = document.getElementById('tab-' + t.id);
      if (!b) return;
      const on = t.id === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) b.removeAttribute('data-alert');
      if (on && focus) b.focus();
    });
    try { sessionStorage.setItem(STORAGE_KEY, id); } catch (_) {}
    if (controls && focus) controls.scrollTop = 0;
  }

  function watchSync() {
    const source = document.getElementById('sync-status');
    if (!source || !syncMirror) return;
    const mirror = () => {
      syncMirror.hidden = false;
      syncMirror.textContent = source.textContent;
      syncMirror.dataset.state = source.dataset.state || 'local';
      const share = document.getElementById('tab-share');
      if (share && active !== 'share' && ALERT_STATES.includes(source.dataset.state)) share.setAttribute('data-alert', '');
      if (share && !ALERT_STATES.includes(source.dataset.state)) share.removeAttribute('data-alert');
    };
    new MutationObserver(mirror).observe(source, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-state'] });
    mirror();
  }

  function init() {
    controls = document.querySelector('.controls');
    if (!controls) return;
    organize();
    let start = 'photos';
    try { start = sessionStorage.getItem(STORAGE_KEY) || 'photos'; } catch (_) {}
    const joinCode = document.getElementById('room-code');
    if (joinCode && joinCode.value.trim()) start = 'share';
    setTab(start, false);
    watchSync();
    new MutationObserver(organize).observe(controls, { childList: true });
    // Tapping a sticker on the strip opens its tools.
    document.addEventListener('pointerdown', e => {
      if (e.target.closest && e.target.closest('.sticker-item, .sticker')) setTab('stickers', false);
    });
    // Keep the active frame's photo tools one tap away.
    const strip = document.getElementById('film-images');
    if (strip) strip.addEventListener('click', e => {
      if (e.target.closest('.film-photo') && !e.target.closest('.sticker-item, .sticker')) setTab('photos', false);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
