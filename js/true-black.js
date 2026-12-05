// litedown colour toggle: auto (follows OS) -> light -> black -> pure black
// click = next mode, right-click = previous mode
document.addEventListener('DOMContentLoaded', () => {
  const modes = ['auto', 'light', 'black', 'pure black'], b = document.createElement('button');
  let i = 0;
  const go = n => b.textContent = document.documentElement.dataset.theme = modes[i = (i + n) % 4];
  b.className = 'theme-toggle'; b.textContent = modes[0]; b.title = 'click: next, right-click: previous';
  b.onclick = () => go(1);
  b.oncontextmenu = e => (e.preventDefault(), go(3));
  document.body.appendChild(b);
});
