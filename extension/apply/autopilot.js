// The only script allowed to click on the page, and only while the Autopilot setting is on. It never clicks a
// control that could submit the application; the final Submit is always left to the person.
(function () {
  'use strict';

  var APPLY_RE = /^((easy )?apply( now| for this job| for this position| to this job| for this role| online| manually| with indeed)?|i['’]m interested)$/i;
  var ADVANCE_RE = /^(next|next step|continue|save (and|&) continue|save (and|&) next|continue to (the )?(next step|application|review|next)|review( and continue| your application)?|continue applying)$/i;
  // Checked on text, aria-label, id and data-automation-id.
  var SUBMIT_RE = /submit|send( my)? application|finish|confirm|complete( application)?|\bapply\b|place|publish/i;
  // Checked on every other attribute that can name a control's job (name, title, test ids), whatever its text says.
  var SUBMIT_ATTR_RE = /submit|send-?application|finish|confirm/i;
  var MAX_SHADOW_DEPTH = 8;

  function site() {
    return window.__jobhuntApplyAdapters || {};
  }

  function parentOf(n) {
    if (n.parentElement) return n.parentElement;
    var root = typeof n.getRootNode === 'function' ? n.getRootNode() : null;
    return root && root.host ? root.host : null;
  }

  function isVisible(el) {
    var win = el.ownerDocument.defaultView;
    for (var n = el; n && n.nodeType === 1; n = parentOf(n)) {
      if (n.hasAttribute('hidden') || n.getAttribute('aria-hidden') === 'true') return false;
      var style = win ? win.getComputedStyle(n) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    }
    return true;
  }

  function deepElements(root, acc, depth) {
    var all = root.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      acc.push(all[i]);
      if (all[i].shadowRoot && depth < MAX_SHADOW_DEPTH) deepElements(all[i].shadowRoot, acc, depth + 1);
    }
    return acc;
  }

  function controls(doc, wide) {
    var out = [];
    var pageWide = wide === true && typeof site().applyOnPage === 'function' && site().applyOnPage(doc) === true;
    var roots = typeof site().scope === 'function' && !pageWide ? site().scope(doc) : null;
    var all = [];
    if (Array.isArray(roots)) roots.forEach(function (r) { deepElements(r, all, 0); });
    else deepElements(doc, all, 0);
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var tag = el.tagName;
      var type = String(el.getAttribute('type') || '').toLowerCase();
      var isControl = tag === 'BUTTON' || tag === 'A' || el.getAttribute('role') === 'button' || (tag === 'INPUT' && (type === 'button' || type === 'submit'));
      if (!isControl) continue;
      if (el.closest && el.closest('#jobhunt-apply-panel')) continue;
      out.push(el);
    }
    return out;
  }

  function labelOf(el) {
    var text = el.tagName === 'INPUT' ? el.value : el.textContent;
    return String(text || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  }

  function usable(el) {
    return !el.disabled && el.getAttribute('aria-disabled') !== 'true' && isVisible(el);
  }

  /** A submit button of a form that already has boxes to fill in: "Apply" there sends it, whatever the page looks like. */
  function submitsForm(el) {
    var type = String(el.getAttribute('type') || '').toLowerCase();
    var form = el.closest('form');
    if (form === null || (el.tagName !== 'BUTTON' && el.tagName !== 'INPUT') || (type !== '' && type !== 'submit')) return false;
    return form.querySelector('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea') !== null;
  }

  /** LinkedIn and Indeed are multi-step flows that say which page is the last, so their Continue buttons are safe to press. */
  function knownWizard(doc) {
    return typeof site().opensLater === 'function' && site().opensLater(doc) === true;
  }

  function findApply(doc) {
    var list = controls(doc, true);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var text = labelOf(el);
      var hit = (text.length > 0 && text.length <= 40 && APPLY_RE.test(text))
        || (el.tagName === 'A' && /\/apply(\?|#|$)/i.test(String(el.getAttribute('href') || '')) && (text === '' || /apply|interested|start/i.test(text)));
      if (hit && usable(el) && !submitsForm(el) && !namedSubmit(el)) return { el: el, label: text || 'Apply' };
    }
    return null;
  }

  function mentionsSubmit(el) {
    var haystack = [labelOf(el), el.getAttribute('aria-label') || '', el.id || '', el.getAttribute('data-automation-id') || '', el.getAttribute('data-qa') || ''].join(' ');
    return SUBMIT_RE.test(haystack) || namedSubmit(el);
  }

  function namedSubmit(el) {
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      if (a.name === 'name' || a.name === 'title' || a.name === 'value' || a.name === 'id' || a.name === 'formaction') {
        if (SUBMIT_ATTR_RE.test(a.value)) return true;
      } else if (a.name.indexOf('data-') === 0 && SUBMIT_ATTR_RE.test(a.name + ' ' + a.value)) return true;
    }
    return false;
  }

  function isLastPage(doc) {
    return typeof site().lastStep === 'function' && site().lastStep(doc) === true;
  }

  /** A Next / Continue control that cannot submit, or null. */
  function findAdvance(doc) {
    if (isLastPage(doc)) return null;
    var list = controls(doc);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var text = labelOf(el);
      if (text.length === 0 || text.length > 40 || !ADVANCE_RE.test(text)) continue;
      if (mentionsSubmit(el) || !usable(el)) continue;
      if (submitsForm(el) && !knownWizard(el.ownerDocument)) continue;
      return { el: el, label: text };
    }
    return null;
  }

  /** True when the page shows a final Submit control (never clicked here). */
  function hasSubmit(doc) {
    var list = controls(doc);
    for (var i = 0; i < list.length; i++) {
      var text = labelOf(list[i]);
      if (text.length > 0 && text.length <= 40 && /^(submit|submit (my |your )?application|send (my |your )?application|apply|finish|complete application)$/i.test(text) && isVisible(list[i])) return true;
    }
    return false;
  }

  /** Why the person must answer this field themselves, or '' when it is just an answer nobody has. */
  function reservedFor(f) {
    if (f.consent === true) return 'consent';
    if (f.kind === 'eeo') return 'eeo';
    if (f.kind === 'status_screen' || f.kind === 'work_auth' || f.kind === 'sponsorship') return 'workAuth';
    if (f.narrative === true || f.kind === 'cover_letter_text') return 'written';
    return '';
  }

  function openRequired(fields) {
    return fields.filter(function (f) { return f.required && !f.filled && f.type !== 'file'; });
  }

  /** Required fields left empty because no answer exists; fields reserved for the person are not failures. */
  function missingRequired(fields) {
    return openRequired(fields).filter(function (f) { return reservedFor(f) === ''; });
  }

  function shortLabel(f) {
    var text = String(f.label || '').replace(/[\s*✱]+$/, '').replace(/^[\s*✱]+/, '').trim();
    return text === '' ? '(no label)' : text.length > 60 ? text.slice(0, 57).trim() + '...' : text;
  }

  var RESERVED_NAMES = [
    ['workAuth', 'work authorization or citizenship question', 'work authorization or citizenship questions'],
    ['eeo', 'self-identification question', 'self-identification questions'],
    ['written', 'written answer', 'written answers'],
    ['consent', 'consent box', 'consent boxes'],
  ];

  /** text is '' when nothing required is open. */
  function needsYou(fields) {
    var missing = missingRequired(fields);
    var yours = { workAuth: 0, eeo: 0, written: 0, consent: 0 };
    openRequired(fields).forEach(function (f) { var why = reservedFor(f); if (why !== '') yours[why] += 1; });
    var parts = [];
    if (missing.length > 0) {
      parts.push(missing.length + ' required ' + (missing.length === 1 ? 'field needs' : 'fields need') + ' you: '
        + missing.slice(0, 3).map(shortLabel).join(', ') + (missing.length > 3 ? ', and ' + (missing.length - 3) + ' more' : '') + '.');
    }
    var left = RESERVED_NAMES.filter(function (r) { return yours[r[0]] > 0; })
      .map(function (r) { return yours[r[0]] + ' ' + (yours[r[0]] === 1 ? r[1] : r[2]); });
    if (left.length > 0) parts.push('Left for you to answer: ' + left.join(', ') + '.');
    return { missing: missing, yours: yours, text: parts.join(' ') };
  }

  // Re-checks the control right before pressing: a page can turn its Next button into Submit between the search and the click.
  function press(el) {
    if (!el.isConnected || !usable(el) || namedSubmit(el)) return false;
    if (submitsForm(el) && (/\bapply\b/i.test(labelOf(el)) || !knownWizard(el.ownerDocument))) return false;
    if (!APPLY_RE.test(labelOf(el)) && !/\/apply(\?|#|$)/i.test(String(el.getAttribute('href') || '')) && mentionsSubmit(el)) return false;
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* detached */ }
    el.click();
    return true;
  }

  window.__jobhuntAutopilot = {
    findApply: findApply,
    findAdvance: findAdvance,
    hasSubmit: hasSubmit,
    missingRequired: missingRequired,
    needsYou: needsYou,
    press: press,
  };
})();
