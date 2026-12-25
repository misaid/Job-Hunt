// Autopilot helpers for the apply panel: finds the page's own "Apply" and "Next" controls, and clicks one.
// This is the only script allowed to click anything on the page. It never clicks a control that could submit the
// application: anything whose text, label or id mentions submit, send, finish, confirm or apply is refused when
// advancing, and the final Submit is always left to the person. Opt-in: the panel only calls it while the
// Autopilot setting is on.
(function () {
  'use strict';

  var APPLY_RE = /^(easy )?apply( now| for this job| for this position| to this job| for this role| online| manually)?$/i;
  var ADVANCE_RE = /^(next|next step|continue|save (and|&) continue|save (and|&) next|continue to (the )?(next step|application|review|next)|review( and continue)?)$/i;
  // Anything that may send the application. Checked on text, aria-label, id and data-automation-id.
  var SUBMIT_RE = /submit|send( my)? application|finish|confirm|complete( application)?|\bapply\b|place|publish/i;
  var MAX_SHADOW_DEPTH = 4;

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
    var all = deepElements(doc, [], 0);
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

  /** The job posting's own Apply control, or null. */
  function findApply(doc) {
    var list = controls(doc);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var text = labelOf(el);
      var hit = (text.length > 0 && text.length <= 40 && APPLY_RE.test(text))
        || (el.tagName === 'A' && /\/apply(\?|#|$)/i.test(String(el.getAttribute('href') || '')));
      if (hit && usable(el)) return { el: el, label: text || 'Apply' };
    }
    return null;
  }

  function mentionsSubmit(el) {
    var haystack = [labelOf(el), el.getAttribute('aria-label') || '', el.id || '', el.getAttribute('data-automation-id') || '', el.getAttribute('data-qa') || ''].join(' ');
    return SUBMIT_RE.test(haystack);
  }

  /** A Next / Continue control that cannot submit the application, or null. */
  function findAdvance(doc) {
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
      if (text.length > 0 && text.length <= 40 && /^(submit|submit application|send application|apply|finish|complete application)$/i.test(text) && isVisible(list[i])) return true;
    }
    return false;
  }

  /** Required fields still empty after filling: the ones a person has to deal with. */
  function missingRequired(fields) {
    var out = [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (f.required && !f.filled && f.type !== 'file') out.push(f);
    }
    return out;
  }

  /** The only click. Scrolls the control into view first, the way a person would. */
  function press(el) {
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* detached */ }
    el.click();
  }

  window.__jobhuntAutopilot = {
    findApply: findApply,
    findAdvance: findAdvance,
    hasSubmit: hasSubmit,
    missingRequired: missingRequired,
    press: press,
  };
})();
