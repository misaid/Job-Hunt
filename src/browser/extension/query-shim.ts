export const QUERY_SHIM_SOURCE = `
(() => {
  const all = (sel) => Array.from(document.querySelectorAll(sel));
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const byRole = (role, name) => all('[role],button,a,input,textarea').filter((el) =>
    (el.getAttribute('role') || (el.tagName === 'BUTTON' ? 'button' : el.tagName === 'A' ? 'link' : '')) === role &&
    (name === undefined || (el.getAttribute('aria-label') || el.textContent || '').toLowerCase().includes(name.toLowerCase()))
  );
  const resolveList = (spec) => {
    if (typeof spec === 'object' && spec.role) return byRole(spec.role, spec.name);
    return typeof spec === 'string' ? all(spec) : [];
  };
  window.__jobhuntQuery = {
    resolve(spec, filter) {
      let list = resolveList(spec).filter(visible);
      if (filter?.hasText) list = list.filter((el) => (el.textContent || '').includes(filter.hasText));
      if (filter?.visibleOnly === false) list = resolveList(spec);
      return list.map((el) => ({ text: el.textContent || '', value: el.value ?? '', html: el.outerHTML }));
    },
    point(spec, index = 0) {
      const el = resolveList(spec).filter(visible)[index];
      if (!el) throw new Error('element not found: ' + JSON.stringify(spec));
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    count(spec) { return resolveList(spec).filter(visible).length; },
    html() { return document.documentElement.outerHTML; },
    url() { return location.href; },
    title() { return document.title; },
  };
})();
`;
