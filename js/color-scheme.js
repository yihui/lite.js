// litedown color scheme toggle: auto (follows OS) -> dark -> pure black -> light
(d => {
  const key = 'litedown-theme', modes = ['auto', 'dark', 'pure black', 'light'];
  let i = 0;
  try {
    i = Math.max(0, modes.indexOf(localStorage.getItem(key)));
  } catch {}
  const apply = () => {
    if (modes[i] === 'auto') d.documentElement.removeAttribute('data-theme');
    else d.documentElement.dataset.theme = modes[i];
  };
  apply();
  d.addEventListener('DOMContentLoaded', () => {
    const b = d.createElement('a');
    b.href = '#';
    b.setAttribute('role', 'button');
    const update = () => {
      apply();
      b.className = 'theme-toggle';
      b.textContent = ['◐', '☾', '●', '☀'][i];
      b.title = b.ariaLabel = `Color scheme: ${modes[i]}`;
    };
    b.onclick = e => {
      e.preventDefault();
      i = (i + 1) % modes.length;
      update();
      try {
        if (i === 0) localStorage.removeItem(key);
        else localStorage.setItem(key, modes[i]);
      } catch {}
    };
    update();
    const place = parent => parent && parent.appendChild(b);
    place(d.querySelector('.site-tools, .pagesjs-tools') || d.body);
    addEventListener('pagesjs:tools', e => place(e.detail.tools));
  });
})(document);
