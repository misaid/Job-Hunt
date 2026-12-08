// Per-ATS knowledge for the apply panel: which ATS a page is, which stage the
// application is in (so the panel can tell the human to take over) and an extra
// label source for fields the generic label lookup could not name.
// Classic script, read-only: it never clicks, never submits, never reads input
// values, never solves captchas and never touches the network.
(function () {
  'use strict';

  var MAX_LABEL = 200;
  var MAX_SHADOW_DEPTH = 8;
  var MAX_TEXT = 20000;

  var NOTES = {
    lever: 'checkboxes and radios are never set automatically; captcha is yours',
    workday: 'dropdowns and multi-step pages are manual in v1',
    indeed: 'multi-step; rescan on each step',
    icims: 'form lives in an iframe',
  };

  var INTERSTITIAL_RE = /verify you are human|just a moment|checking your browser|unusual traffic/i;
  var CREATE_ACCOUNT_RE = /create account/i;
  var APPLY_TEXT_RE = /^(easy )?apply( now| for this job| for this position| to this job| for this role| online| manually)?$/i;
  var APPLY_HREF_RE = /\/apply(\?|#|$)/i;
  var CAPTCHA_SELECTOR = '.g-recaptcha, iframe[src*=recaptcha], iframe[src*=hcaptcha], [class*=captcha], iframe[src*="challenges.cloudflare"], [data-sitekey]';
  var HANDOFF_SKIP_TYPES = ['hidden', 'submit', 'button', 'image', 'reset', 'password'];

  // ---------------------------------------------------------------- helpers

  function cleanText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
  }

  /** Text of a node without the text of any form controls nested in it. */
  function textWithoutControls(node) {
    if (!node) return '';
    var clone = node.cloneNode(true);
    var inner = clone.querySelectorAll('input, select, textarea, option, button, script, style');
    for (var i = 0; i < inner.length; i++) inner[i].remove();
    return cleanText(clone.textContent);
  }

  /** Parent element, stepping out of an open shadow root onto its host. */
  function parentOf(n) {
    if (n.parentElement) return n.parentElement;
    var root = typeof n.getRootNode === 'function' ? n.getRootNode() : null;
    return root && root.host ? root.host : null;
  }

  function closestDeep(el, selector) {
    for (var n = el; n && n.nodeType === 1; n = parentOf(n)) {
      if (n.matches(selector)) return n;
    }
    return null;
  }

  function isVisible(el) {
    var win = el.ownerDocument.defaultView;
    for (var n = el; n && n.nodeType === 1; n = parentOf(n)) {
      if (n.hasAttribute('hidden')) return false;
      var style = win ? win.getComputedStyle(n) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    }
    return true;
  }

  /** Every element under root, in document order, descending into OPEN shadow roots. */
  function deepElements(root, acc, depth) {
    var all = root.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      acc.push(all[i]);
      if (all[i].shadowRoot && depth < MAX_SHADOW_DEPTH) deepElements(all[i].shadowRoot, acc, depth + 1);
    }
    return acc;
  }

  /** True when the scope holds at most one control (radios of one name count once). */
  function atMostOneControl(scope) {
    var seen = new Set();
    var els = deepElements(scope, [], 0);
    for (var i = 0; i < els.length; i++) {
      var tag = els[i].tagName.toLowerCase();
      if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') continue;
      var type = tag === 'input' ? String(els[i].getAttribute('type') || 'text').toLowerCase() : tag;
      if (HANDOFF_SKIP_TYPES.indexOf(type) !== -1) continue;
      seen.add(type === 'radio' && els[i].getAttribute('name') ? 'radio:' + els[i].getAttribute('name') : els[i]);
      if (seen.size > 1) return false;
    }
    return true;
  }

  /** Text of the first matching element in scope that does not contain `el`. */
  function firstText(scope, selector, el) {
    var found = scope.querySelectorAll(selector);
    for (var i = 0; i < found.length; i++) {
      if (found[i].contains(el)) continue;
      var t = textWithoutControls(found[i]);
      if (t) return t;
    }
    return '';
  }

  function hostnameOf(doc, loc) {
    var h = loc && loc.hostname ? loc.hostname : doc && doc.location ? doc.location.hostname : '';
    return String(h || '').toLowerCase();
  }

  function atsFor(hostname) {
    if (/^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(hostname)) return 'greenhouse';
    if (/^jobs(\.eu)?\.lever\.co$/.test(hostname)) return 'lever';
    if (/(^|\.)ashbyhq\.com$/.test(hostname)) return 'ashby';
    if (/(^|\.)workable\.com$/.test(hostname)) return 'workable';
    if (/(^|\.)myworkdayjobs\.com$/.test(hostname)) return 'workday';
    if (/(^|\.)icims\.com$/.test(hostname)) return 'icims';
    if (/^jobs\.smartrecruiters\.com$/.test(hostname)) return 'smartrecruiters';
    if (/(^|\.)indeed\.com$/.test(hostname)) return 'indeed';
    return 'generic';
  }

  // ---------------------------------------------------------------- labelHint

  function hintWorkday(el) {
    var wrap = closestDeep(el, '[data-automation-id^="formField"]');
    if (wrap && atMostOneControl(wrap)) {
      var t = firstText(wrap, '[data-automation-id="formLabel"]', el) || firstText(wrap, 'label', el);
      if (t) return t;
      var wa = cleanText(wrap.getAttribute('aria-label'));
      if (wa) return wa;
    }
    return cleanText(el.getAttribute('aria-label'));
  }

  function hintLever(el) {
    var q = closestDeep(el, '.application-question');
    if (q && atMostOneControl(q)) {
      var t = firstText(q, '.application-label', el) || firstText(q, 'label', el);
      if (t) return t;
    }
    var field = closestDeep(el, '.application-field');
    var prev = field ? field.previousElementSibling : null;
    return prev && !prev.querySelector('input, select, textarea') ? textWithoutControls(prev) : '';
  }

  function hintAshby(el) {
    var entry = closestDeep(el, '[class*="_fieldEntry"], [class*="ashby-application-form-field-entry"]');
    return entry && atMostOneControl(entry) ? firstText(entry, 'label', el) : '';
  }

  function hintWorkable(el) {
    var n = parentOf(el);
    for (var depth = 0; n && depth < 8; depth++, n = parentOf(n)) {
      if (!n.hasAttribute('data-ui')) continue;
      if (!atMostOneControl(n)) return '';
      var t = firstText(n, 'label, [data-ui*=label]', el);
      if (t) return t;
    }
    return '';
  }

  function hintSmartRecruiters(el) {
    var seen = 0;
    for (var n = parentOf(el); n && seen < 3; n = parentOf(n)) {
      if (n.tagName.indexOf('-') === -1) continue;
      seen += 1;
      var attr = cleanText(n.getAttribute('aria-label')) || cleanText(n.getAttribute('label'));
      if (attr) return attr;
      var scopes = n.shadowRoot ? [n.shadowRoot, n] : [n];
      for (var s = 0; s < scopes.length; s++) {
        if (!atMostOneControl(scopes[s])) continue;
        var t = firstText(scopes[s], 'label', el);
        if (t) return t;
      }
    }
    return '';
  }

  function hintGeneric(el) {
    var n = parentOf(el);
    for (var depth = 0; n && depth < 6; depth++, n = parentOf(n)) {
      if (!n.matches('[class*=field],[class*=question]')) continue;
      if (!atMostOneControl(n)) return '';
      var t = firstText(n, 'h1, h2, h3, h4, h5, h6, label, legend, [class*=label]', el);
      if (t) return t;
    }
    return '';
  }

  /** Extra label text for a control, text only; never reads the control's value. */
  function labelHint(el, doc) {
    if (!el || el.nodeType !== 1) return '';
    var ats = atsFor(hostnameOf(doc || el.ownerDocument, null));
    var out;
    try {
      if (ats === 'workday') out = hintWorkday(el);
      else if (ats === 'lever') out = hintLever(el);
      else if (ats === 'ashby') out = hintAshby(el);
      else if (ats === 'workable') out = hintWorkable(el);
      else if (ats === 'smartrecruiters') out = hintSmartRecruiters(el);
      else out = hintGeneric(el);
    } catch (e) {
      out = '';
    }
    return cleanText(out);
  }

  // ---------------------------------------------------------------- detect

  /** Visible page text (no scripts or styles, not our own panel), capped. */
  function pageText(doc) {
    var body = doc.body;
    var out = String(doc.title || '');
    if (!body) return out;
    var walker = doc.createTreeWalker(body, 4, null);
    for (var node = walker.nextNode(); node && out.length < MAX_TEXT; node = walker.nextNode()) {
      var p = node.parentElement;
      if (!p || /^(script|style|noscript|template)$/i.test(p.tagName)) continue;
      if (p.closest('#jobhunt-apply-panel')) continue;
      out += ' ' + node.nodeValue;
    }
    return out;
  }

  function isApplyControl(el) {
    var tag = el.tagName;
    if (tag !== 'A' && tag !== 'BUTTON' && el.getAttribute('role') !== 'button') return false;
    var text = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length > 0 && text.length <= 40 && APPLY_TEXT_RE.test(text)) return true;
    return tag === 'A' && APPLY_HREF_RE.test(String(el.getAttribute('href') || ''));
  }

  function detect(loc, doc) {
    var ats = atsFor(hostnameOf(doc, loc));
    var notes = NOTES[ats] ? [NOTES[ats]] : [];
    var win = doc.defaultView || window;
    var engine = win.__jobhuntApply;
    var fieldCount = engine && typeof engine.countFields === 'function' ? engine.countFields(doc) : 0;

    var passwords = 0;
    var captcha = false;
    var applyLink = false;
    var all = deepElements(doc, [], 0);
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.closest('#jobhunt-apply-panel')) continue;
      if (el.tagName === 'INPUT' && String(el.getAttribute('type') || '').toLowerCase() === 'password') {
        if (isVisible(el)) passwords += 1;
      } else if (!captcha && el.matches(CAPTCHA_SELECTOR) && isVisible(el)) {
        captcha = true;
      } else if (!applyLink && isApplyControl(el) && isVisible(el)) {
        applyLink = true;
      }
    }
    if (captcha) notes.push('captcha-present');

    var text = null;
    function pageHas(re) {
      if (text === null) text = pageText(doc);
      return re.test(text);
    }

    var stage;
    if (fieldCount < 3 && (pageHas(INTERSTITIAL_RE) || (captcha && fieldCount === 0 && passwords === 0))) {
      stage = 'captcha';
    } else if (passwords > 0) {
      stage = passwords >= 2 || pageHas(CREATE_ACCOUNT_RE) ? 'account' : 'login';
    } else if (fieldCount >= 3) {
      stage = 'form';
    } else if (applyLink) {
      stage = 'posting';
      notes.push('apply-link-present');
    } else {
      stage = 'unknown';
    }
    return { ats: ats, stage: stage, notes: notes };
  }

  window.__jobhuntApplyAdapters = { detect: detect, labelHint: labelHint };
})();
