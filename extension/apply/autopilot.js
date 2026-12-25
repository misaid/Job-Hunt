// Autopilot helpers for the apply panel: finds the page's own "Apply" and "Next" controls, and clicks one.
// This is the only script allowed to click anything on the page. It never clicks a control that could submit the
// application: anything whose text, label or id mentions submit, send, finish, confirm or apply is refused when
// advancing, and the final Submit is always left to the person. Opt-in: the panel only calls it while the
// Autopilot setting is on.
(function () {
  'use strict';

  var APPLY_RE = /^((easy )?apply( now| for this job| for this position| to this job| for this role| online| manually| with indeed)?|i['’]m interested)$/i;
  var ADVANCE_RE = /^(next|next step|continue|save (and|&) continue|save (and|&) next|continue to (the )?(next step|application|review|next)|review( and continue| your application)?|continue applying)$/i;
  // Anything that may send the application. Checked on text, aria-label, id and data-automation-id.
  var SUBMIT_RE = /submit|send( my)? application|finish|confirm|complete( application)?|\bapply\b|place|publish/i;
  // Checked on every other attribute that can name a control's job (its name, title, test ids), whatever its text says.
  var SUBMIT_ATTR_RE = /submit|send-?application|finish|confirm/i;
  var MAX_SHADOW_DEPTH = 8;

  /** Per-site knowledge from adapters.js, or an empty object without it. */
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

  function controls(doc) {
    var out = [];
    // On a site that shows other things too, only the application's own part counts.
    var roots = typeof site().scope === 'function' ? site().scope(doc) : null;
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

  /** The job posting's own Apply control, or null. */
  function findApply(doc) {
    var list = controls(doc);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var text = labelOf(el);
      var hit = (text.length > 0 && text.length <= 40 && APPLY_RE.test(text))
        || (el.tagName === 'A' && /\/apply(\?|#|$)/i.test(String(el.getAttribute('href') || '')));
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

  /** True when the site's own signs say that moving forward from this page would send the application. */
  function isLastPage(doc) {
    return typeof site().lastStep === 'function' && site().lastStep(doc) === true;
  }

  /** A Next / Continue control that cannot submit the application, or null. */
  function findAdvance(doc) {
    if (isLastPage(doc)) return null;
    var list = controls(doc);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var text = labelOf(el);
      if (text.length === 0 || text.length > 40 || !ADVANCE_RE.test(text)) continue;
      if (mentionsSubmit(el) || !usable(el)) continue;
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

  /** Why a person has to answer this field themselves, or '' when it is just an answer nobody has. */
  function reservedFor(f) {
    if (f.kind === 'eeo') return 'eeo';
    if (f.consent === true) return 'consent';
    if (f.kind === 'status_screen' || f.kind === 'work_auth' || f.kind === 'sponsorship') return 'workAuth';
    if (f.narrative === true || f.kind === 'cover_letter_text') return 'written';
    return '';
  }

  function openRequired(fields) {
    return fields.filter(function (f) { return f.required && !f.filled && f.type !== 'file'; });
  }

  /** Required fields still empty after filling that Jobhunt had no answer for. What it leaves to the person on purpose is not a failure. */
  function missingRequired(fields) {
    return openRequired(fields).filter(function (f) { return reservedFor(f) === ''; });
  }

  /** A label for a message: no required star, and short. */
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

  /**
   * What stands between this page and the next: the fields nobody had an answer for, and the ones left to the person on purpose.
   * text is '' when nothing required is open.
   */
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

  /**
   * The only click. Scrolls the control into view first, the way a person would. Looks once more at what it is about to press, since
   * a page can turn its Next button into Submit between the search and the click. Returns false when it did not press.
   */
  function press(el) {
    if (!el.isConnected || !usable(el) || namedSubmit(el)) return false;
    if (submitsForm(el) && /\bapply\b/i.test(labelOf(el))) return false;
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
