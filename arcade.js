(() => {
  const KEY = 'frame-studio-visual-theme';
  const button = document.getElementById('arcade-toggle');
  const sheet = document.getElementById('arcade-css');
  if (!button || !sheet) return;

  const apply = theme => {
    const arcade = theme !== 'classic';
    document.documentElement.dataset.theme = arcade ? 'arcade' : 'classic';
    sheet.media = arcade ? 'all' : 'not all';
    button.textContent = arcade ? 'Arcade' : 'Classic';
    button.setAttribute('aria-pressed', String(arcade));
    button.setAttribute('aria-label', arcade ? 'Switch to classic style' : 'Switch to arcade style');
  };

  let saved = 'arcade';
  try { saved = localStorage.getItem(KEY) || saved; } catch (_) {}
  apply(saved);

  button.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'classic' ? 'arcade' : 'classic';
    apply(next);
    try { localStorage.setItem(KEY, next); } catch (_) {}
  });
})();
