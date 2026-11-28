// Applies the stored theme preset to <html> before first paint, so the page never flashes the wrong colours.
// A file, not an inline script, because the dashboard's CSP allows only same-origin scripts. Keep it tiny and in sync
// with src/web/lib/appearance.ts (key jh-theme-preset, legacy jh-theme + jh-palette). Versioned: /assets/ is cached a year.
// v4 adds the light companions reached by the header toggle (Rose Pine Dawn, Nord Light, ...).
(function () {
  try {
    var root = document.documentElement;
    var preset = localStorage.getItem('jh-theme-preset');
    var theme = localStorage.getItem('jh-theme');
    var palette = localStorage.getItem('jh-palette');
    // Legacy keys are read only when the new key is absent; an unknown new value is ignored, never a fallback.
    if (preset === null) {
      preset = theme === 'dark' && palette === 'midnight' ? 'dim'
        : (theme === 'light' || theme === 'dark' ? theme : 'system');
    }
    var known = /^(system|light|dark|dim|sepia|slate|rose-pine|nord|catppuccin|dracula|gruvbox|tokyo-night|solarized-light|solarized-dark|rose-pine-dawn|nord-light|catppuccin-latte|dracula-light|gruvbox-light|tokyo-night-light)$/;
    if (!known.test(preset)) preset = 'system';
    var tone = /^(dim|sepia|slate|rose-pine|nord|catppuccin|dracula|gruvbox|tokyo-night|solarized-light|solarized-dark|rose-pine-dawn|nord-light|catppuccin-latte|dracula-light|gruvbox-light|tokyo-night-light)$/.test(preset) ? preset : null;
    var resolved = preset === 'system'
      ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : (/^(dark|dim|slate|rose-pine|nord|catppuccin|dracula|gruvbox|tokyo-night|solarized-dark)$/.test(preset) ? 'dark' : 'light');
    root.setAttribute('data-theme', resolved);
    if (tone === null) root.removeAttribute('data-tone');
    else root.setAttribute('data-tone', tone);
  } catch (e) {
    // storage blocked: the system theme and the default tone apply
  }
})();
