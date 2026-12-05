// litedown colour toggle: auto (follows OS) -> light -> black -> pure black
document.addEventListener('DOMContentLoaded', () => {
  const modes = ['auto', 'light', 'black', 'pure black'], b = document.createElement('button');
  let i = 0;
  b.className = 'theme-toggle'; b.textContent = modes[0];
  b.onclick = () => b.textContent = document.documentElement.dataset.theme = modes[i = (i + 1) % 4];
  document.body.appendChild(b);
});
