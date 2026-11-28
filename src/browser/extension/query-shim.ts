export const QUERY_SHIM_SOURCE = `
(() => {
  const splitSelectors = (input) => {
    const parts = [];
    let start = 0;
    let quote = null;
    let depth = 0;
    for (let i = 0; i < input.length; i += 1) {
      const ch = input[i];
      if (quote !== null) {
        if (ch === quote && input[i - 1] !== '\\\\') quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      else if (ch === ',' && depth === 0) { parts.push(input.slice(start, i).trim()); start = i + 1; }
    }
    parts.push(input.slice(start).trim());
    return parts.filter((part) => part !== '');
  };
  const parseHasText = (input) => {
    const texts = [];
    let base = input;
    for (;;) {
      const at = base.indexOf(':has-text(');
      if (at < 0) break;
      const start = at + ':has-text('.length;
      const quote = base[start];
      if (quote !== '"' && quote !== "'") { base = base.slice(0, at) + base.slice(start); continue; }
      let end = start + 1;
      while (end < base.length && base[end] !== quote) end += 1;
      texts.push(base.slice(start + 1, end));
      base = base.slice(0, at) + base.slice(Math.min(end + 2, base.length));
    }
    return { css: base.trim(), texts };
  };
  const allElements = (root) => {
    const out = [];
    const walk = (node) => {
      if (node === null || node === undefined) return;
      for (const el of Array.from(node.querySelectorAll('*'))) {
        out.push(el);
        if (el.shadowRoot !== null) walk(el.shadowRoot);
      }
    };
    const scope = root || document;
    if (scope !== document && scope.nodeType === 1) {
      out.push(scope);
      if (scope.shadowRoot !== null) walk(scope.shadowRoot);
    }
    walk(scope);
    return out;
  };
  const unique = (list) => Array.from(new Set(list));
  const pinned = new Map();
  let pinCounter = 0;
  const deepText = (el) => {
    let text = el.textContent || '';
    for (const child of Array.from(el.querySelectorAll('*'))) {
      if (child.shadowRoot !== null) text += ' ' + deepText(child);
    }
    return text;
  };
  const roleOf = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit !== null) return explicit.toLowerCase();
    const tag = el.tagName.toLowerCase();
    if (tag === 'button') return 'button';
    if (tag === 'a') return 'link';
    if (tag === 'input' || tag === 'textarea') return 'textbox';
    return '';
  };
  // LinkedIn renders button labels with surrounding newlines/indentation. Accessible-name
  // matching must ignore that whitespace or anchored nameRegex values never match.
  const nameOf = (el) => String(el.getAttribute('aria-label') || deepText(el)).replace(/\\s+/g, ' ').trim();
  const matchSelectors = (selector, scope) => {
    const nodes = allElements(scope);
    const found = [];
    for (const part of splitSelectors(String(selector))) {
      const { css, texts } = parseHasText(part);
      if (css === '') continue;
      for (const el of nodes) {
        if (!el.matches(css)) continue;
        if (!texts.every((text) => deepText(el).includes(text))) continue;
        found.push(el);
      }
    }
    return unique(found);
  };
  const resolveList = (spec, scope) => {
    if (spec === null || spec === undefined) return [];
    if (typeof spec === 'string') return matchSelectors(spec, scope);
    if (typeof spec !== 'object') return [];
    let list;
    if (typeof spec.pinned === 'string') {
      const host = pinned.get(String(spec.pinned));
      const inner = Object.assign({}, spec);
      delete inner.pinned;
      list = host === undefined ? [] : (Object.keys(inner).length === 0 ? [host] : resolveList(inner, host));
    } else if (typeof spec.selector === 'string') list = matchSelectors(spec.selector, scope);
    else if (typeof spec.role === 'string') list = allElements(scope).filter((el) => roleOf(el) === String(spec.role).toLowerCase());
    else if (typeof spec.regex === 'string') {
      const re = new RegExp(spec.regex, spec.flags || '');
      list = allElements(scope).filter((el) => re.test(deepText(el)));
    } else list = allElements(scope);
    if (spec.within !== undefined) {
      const hosts = resolveList(spec.within, scope);
      const inner = Object.assign({}, spec);
      delete inner.within;
      // An index selects across every scoped host, like Playwright's nth(), not once per host.
      delete inner.index;
      list = unique(hosts.flatMap((host) => resolveList(inner, host)));
    }
    if (spec.hasText !== undefined) list = list.filter((el) => deepText(el).includes(String(spec.hasText)));
    if (spec.name !== undefined) list = list.filter((el) => nameOf(el).toLowerCase().includes(String(spec.name).toLowerCase()));
    if (spec.nameRegex !== undefined) {
      const re = new RegExp(String(spec.nameRegex), spec.nameFlags || 'i');
      list = list.filter((el) => re.test(nameOf(el)));
    }
    if (spec.index !== undefined) list = list[spec.index] === undefined ? [] : [list[spec.index]];
    return unique(list);
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const first = (spec, includeHidden) => {
    const list = resolveList(spec).filter((el) => includeHidden || visible(el));
    return list[0];
  };
  const escapeAttr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const escapeText = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const serialize = (node) => {
    if (node.nodeType === 3) return escapeText(node.textContent || '');
    if (node.nodeType !== 1) return '';
    const el = node;
    const tag = el.tagName.toLowerCase();
    const attrs = el.getAttributeNames().map((name) => ' ' + name + '="' + escapeAttr(el.getAttribute(name)) + '"').join('');
    const children = el.shadowRoot !== null ? el.shadowRoot.childNodes : el.childNodes;
    const inner = Array.from(children).map(serialize).join('');
    return '<' + tag + attrs + '>' + inner + '</' + tag + '>';
  };
  const describe = (el) => ({
    text: deepText(el),
    value: el.value === undefined ? '' : String(el.value),
    src: el.getAttribute('src') || '',
    href: el.getAttribute('href') || '',
    html: serialize(el),
  });
  const summarize = (el) => ({
    tag: el.tagName.toLowerCase(),
    href: el.getAttribute('href') || '',
    text: (el.textContent || '').trim().slice(0, 120),
  });
  const clean = (el) => (el === null || el === undefined ? '' : deepText(el).replace(/\\s+/g, ' ').trim().slice(0, 120));
  const hitSummary = (el) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const top = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
    return {
      ok: top !== null && (el === top || el.contains(top) || top.contains(el)),
      top: top === null ? null : summarize(top),
    };
  };
  const activeSummary = () => {
    let el = document.activeElement;
    for (let depth = 0; el !== null && el.shadowRoot !== null && depth < 5; depth += 1) {
      const inner = el.shadowRoot.activeElement;
      if (inner === null || inner === el) break;
      el = inner;
    }
    return el === null ? null : {
      tag: el.tagName.toLowerCase(),
      ariaLabel: el.getAttribute('aria-label') || '',
      text: clean(el),
    };
  };
  // Mirrors headless navigate()'s short render settle so SPA content is not read before React paints.
  window.__jobhuntRenderSettle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  window.__jobhuntQuery = {
    resolve(spec, filter) {
      let list = resolveList(spec);
      if (filter !== undefined && filter.hasText !== undefined) list = list.filter((el) => deepText(el).includes(String(filter.hasText)));
      if (filter === undefined || filter.visibleOnly !== false) list = list.filter(visible);
      return list.map(describe);
    },
    point(spec, index = 0) {
      const el = resolveList(spec).filter(visible)[index];
      if (!el) throw new Error('element not found: ' + JSON.stringify(spec));
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    hitTest(spec, index = 0) {
      const el = resolveList(spec).filter(visible)[index];
      if (!el) throw new Error('element not found: ' + JSON.stringify(spec));
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      // jsdom (and some unusual page states) has no hit-test API; treat that as an
      // unobstructed request and let CdpPage.click fall back to the node's own click().
      const top = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
      const ok = top !== null && (el === top || el.contains(top) || top.contains(el));
      return { x, y, ok, top: top === null ? null : summarize(top) };
    },
    click(spec, index = 0) {
      const el = resolveList(spec).filter(visible)[index];
      if (!el) throw new Error('element not found: ' + JSON.stringify(spec));
      if (typeof el.click !== 'function') throw new Error('element is not clickable: ' + JSON.stringify(spec));
      el.click();
    },
    cancelDiscardDialog() {
      const overlays = resolveList('.artdeco-modal-overlay--layer-confirmation, [role="alertdialog"]')
        .filter((el) => /discard this message/i.test(deepText(el).replace(/\\s+/g, ' ').trim()));
      for (const overlay of overlays) {
        const cancel = resolveList('button', overlay).filter(visible)
          .find((el) => /^cancel$/i.test(deepText(el).replace(/\\s+/g, ' ').trim()));
        if (cancel === undefined || typeof cancel.click !== 'function') continue;
        cancel.click();
        if (overlay.parentElement !== null) overlay.parentElement.removeChild(overlay);
        return true;
      }
      return false;
    },
    focus(spec, index = 0) {
      const el = resolveList(spec).filter(visible)[index];
      if (!el) throw new Error('element not found: ' + JSON.stringify(spec));
      if (typeof el.focus === 'function') el.focus();
      const root = typeof el.getRootNode === 'function' ? el.getRootNode() : document;
      const active = root && root.activeElement !== undefined ? root.activeElement : document.activeElement;
      if (active !== el && !(active !== null && typeof el.contains === 'function' && el.contains(active))) {
        throw new Error('element did not take focus: ' + JSON.stringify(spec));
      }
      // Select only this field's contents. A document-level Ctrl+A highlights the whole
      // LinkedIn page when CDP mouse events fail to focus a contenteditable.
      if (typeof el.select === 'function') el.select();
      else if (typeof window.getSelection === 'function' && typeof document.createRange === 'function') {
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      return true;
    },
    rect(spec, index = 0) {
      const el = resolveList(spec).filter(visible)[index];
      if (!el) throw new Error('element not found: ' + JSON.stringify(spec));
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    },
    count(spec) { return resolveList(spec).filter(visible).length; },
    pin(spec, index = 0) {
      const el = resolveList(spec).filter(visible)[index];
      if (!el) throw new Error('element not found: ' + JSON.stringify(spec));
      const token = 'jh-pin-' + (++pinCounter);
      pinned.set(token, el);
      return token;
    },
    release(token) { pinned.delete(String(token)); },
    scrollTop(spec, value) {
      const el = first(spec, false);
      if (!el) return 0;
      if (typeof value === 'number') el.scrollTop = value;
      return el.scrollTop || 0;
    },
    scrollIntoView(spec) {
      const el = first(spec, false);
      if (el !== undefined && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'nearest' });
    },
    html(spec) {
      const root = spec === undefined ? document.documentElement : resolveList(spec)[0];
      return root === undefined ? '' : serialize(root);
    },
    url() { return location.href; },
    title() { return document.title; },
    diagnostics() {
      const messageControls = unique(resolveList({ role: 'link' }).concat(resolveList({ role: 'button' })))
        .filter((el) => /^message\\b/i.test(nameOf(el).trim()) || /^message\\b/i.test(clean(el)))
        .slice(0, 12)
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          text: clean(el),
          ariaLabel: el.getAttribute('aria-label') || '',
          href: el.getAttribute('href') || '',
          visible: visible(el),
          hit: hitSummary(el),
        }));
      const bubbles = resolveList('.msg-overlay-conversation-bubble:not(.msg-overlay-conversation-bubble--is-minimized)');
      const conversationBubbles = bubbles.slice(0, 8).map((bubble) => {
        const header = resolveList('header', bubble)[0];
        const sendButtons = resolveList('button', bubble)
          .filter((button) => /^send\\b/i.test(nameOf(button).trim()) || /^send\\b/i.test(clean(button)))
          .map((button) => ({
            text: clean(button),
            disabled: button.disabled === true || button.getAttribute('disabled') !== null,
            ariaDisabled: button.getAttribute('aria-disabled') || '',
          }));
        return {
          active: String(bubble.className).includes('--is-active'),
          header: clean(header ?? bubble),
          editors: resolveList('[contenteditable="true"]', bubble).map(clean),
          bodies: resolveList('.msg-s-event-listitem__body', bubble).map(clean).slice(-8),
          sendButtons,
        };
      });
      return {
        url: location.href,
        title: document.title,
        readyState: document.readyState,
        activeElement: activeSummary(),
        dialogs: resolveList('[role="dialog"]').length,
        messageControls,
        bubbleCount: resolveList('.msg-overlay-conversation-bubble').length,
        conversationBubbles,
      };
    },
  };
})();
`;
