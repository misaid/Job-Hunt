// Applies the stored theme and palette to <html> before the first paint, so the page never flashes the wrong colours.
// A file, not an inline script, because the dashboard's CSP allows only same-origin scripts. Keep it tiny and in sync
// with src/web/lib/appearance.ts (keys jh-theme and jh-palette). Versioned name: /assets/ is cached for a year.
(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem('jh-theme');
    var palette = localStorage.getItem('jh-palette');
    if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
    root.setAttribute('data-palette', /^(graphite|midnight|forest|sand|slate)$/.test(palette || '') ? palette : 'graphite');
  } catch (e) {
    // storage blocked: the system theme and the default palette apply
  }
})();
