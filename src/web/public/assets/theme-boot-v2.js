// Applies the stored theme preset to <html> before first paint, so the page never flashes the wrong colours.
// A file, not an inline script, because the dashboard's CSP allows only same-origin scripts. Keep it tiny and in sync
// with src/web/lib/appearance.ts (key jh-theme-preset, legacy jh-theme + jh-palette). Versioned: /assets/ is cached a year.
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
    if (!/^(system|light|dark|dim)$/.test(preset)) preset = 'system';
    var resolved = preset === 'system'
      ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : (preset === 'dim' ? 'dark' : preset);
    root.setAttribute('data-theme', resolved);
    if (preset === 'dim') root.setAttribute('data-tone', 'dim');
    else root.removeAttribute('data-tone');
  } catch (e) {
    // storage blocked: the system theme and the default tone apply
  }
})();
