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
    linkedin: 'Easy Apply: check the resume LinkedIn picked, and the "Follow company" box on the last step',
  };

  var INTERSTITIAL_RE = /verify you are human|just a moment|checking your browser|unusual traffic/i;
  var CREATE_ACCOUNT_RE = /create account/i;
  var APPLY_TEXT_RE = /^((easy )?apply( now| for this job| for this position| to this job| for this role| online| manually| with indeed)?|i['’]m interested)$/i;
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
    if (/^www\.linkedin\.com$/.test(hostname)) return 'linkedin';
    return 'generic';
  }

  // ---------------------------------------------------------------- LinkedIn Easy Apply
  //
  // LinkedIn opens one of two dialogs. The older one sits in an open shadow root (#interop-outlet) as role="dialog"; the redesigned one
  // is a native <dialog> holding an Easy Apply screen, with no attributes on its buttons. How each is told apart follows the measured
  // notes in stickerdaniel/linkedin-mcp-server (Apache-2.0), docs/easy-apply-markup.md. The rest of a LinkedIn page is never read.

  var EASY_APPLY_SCREEN = '[data-sdui-screen$=".easyapply.EasyApply"]';
  var EASY_APPLY_MARK = '[data-easy-apply-next-button], [data-live-test-easy-apply-next-button], [data-live-test-easy-apply-review-button], '
    + '[data-live-test-easy-apply-submit-button], [id*="easyApplyFormElement"], .jobs-easy-apply-content, .jobs-easy-apply-form-element';

  /** The open Easy Apply dialog, or null. */
  function easyApplyDialog(doc) {
    var native = doc.querySelectorAll('dialog[open]');
    for (var i = 0; i < native.length; i++) if (native[i].querySelector(EASY_APPLY_SCREEN)) return native[i];
    var roots = [doc];
    var outlet = doc.getElementById('interop-outlet') || doc.querySelector('[data-testid="interop-shadowdom"]');
    if (outlet && outlet.shadowRoot) roots.push(outlet.shadowRoot);
    for (var r = 0; r < roots.length; r++) {
      var found = roots[r].querySelectorAll('[role="dialog"]');
      for (var j = 0; j < found.length; j++) {
        if ((found[j].matches('.jobs-easy-apply-modal') || found[j].querySelector(EASY_APPLY_MARK)) && isVisible(found[j])) return found[j];
      }
    }
    return null;
  }

  /** True on the page of the redesigned dialog whose last button submits: progress at 100, or a one-page form (no progress, one button). */
  function redesignedLastPage(dialog) {
    var bar = dialog.querySelector('[role="progressbar"][aria-valuenow], progress');
    if (bar) {
      var now = Number(bar.getAttribute('aria-valuenow') || bar.getAttribute('value'));
      var max = Number(bar.getAttribute('aria-valuemax') || bar.getAttribute('max') || 100);
      return !(now < max);
    }
    var footer = dialog.querySelector('footer');
    return !footer || footer.querySelectorAll('button').length < 2;
  }

  // ---------------------------------------------------------------- Indeed
  //
  // Indeed's own form runs on smartapply.indeed.com, one module per step. Its step names, question wrappers and field names follow the
  // public flow maps of juliannichollsc/gary (Apache-2.0), mk-knight23/mk-autoapply (MIT) and kacigaya/candibot (MIT).

  var INDEED_FORM_HOST = /^(smartapply|apply|m5\.apply)\.indeed\.com$/;
  var INDEED_NAMES = [
    [/^names-first-name$/, 'First name'], [/^names-last-name$/, 'Last name'], [/^phone$/, 'Phone'],
    [/^location-(fields-)?postal-code(-input)?$/, 'Postal code'], [/^location-(fields-)?locality(-input)?$/, 'City'],
    [/^location-(fields-)?address(-input)?$/, 'Street address'],
  ];

  function onIndeedForm(doc) {
    return INDEED_FORM_HOST.test(hostnameOf(doc, null));
  }

  function indeedStep(doc) {
    var m = /\/form\/([a-z-]+)/.exec(String(doc.location ? doc.location.pathname : ''));
    return m ? m[1] : '';
  }

  /**
   * Where the application is on a site that shows other things too: null for the whole page, otherwise the elements that hold it.
   * An empty list means no application is open, so the page's own search boxes are never read as a form.
   */
  function scope(doc) {
    var ats = atsFor(hostnameOf(doc, null));
    if (ats === 'linkedin') {
      var dialog = easyApplyDialog(doc);
      return dialog ? [dialog] : [];
    }
    if (ats === 'indeed') return onIndeedForm(doc) ? null : [];
    return null;
  }

  /** True when moving forward from this page would send the application. Checked before autopilot looks for a Next button. */
  function lastStep(doc) {
    var ats = atsFor(hostnameOf(doc, null));
    if (ats === 'linkedin') {
      var dialog = easyApplyDialog(doc);
      if (!dialog) return false;
      if (dialog.querySelector('[data-live-test-easy-apply-submit-button]')) return true;
      return dialog.tagName === 'DIALOG' && redesignedLastPage(dialog);
    }
    return ats === 'indeed' && /^review/.test(indeedStep(doc));
  }

  /** True while the site shows an application, whether or not the current step has anything to fill. */
  function isOpen(doc) {
    var here = scope(doc);
    return here === null || here.length > 0;
  }

  /** True where the application opens later, inside the page, so the panel has to keep looking for it. */
  function opensLater(doc) {
    var ats = atsFor(hostnameOf(doc, null));
    return ats === 'linkedin' || (ats === 'indeed' && onIndeedForm(doc));
  }

  /** Where the panel goes: a native modal dialog makes the rest of the page unusable, so the panel has to sit inside it. */
  function mountPoint(doc) {
    var dialog = atsFor(hostnameOf(doc, null)) === 'linkedin' ? easyApplyDialog(doc) : null;
    return dialog && dialog.tagName === 'DIALOG' ? dialog : doc.body || doc.documentElement;
  }

  /** The posting's own address when the page's is not it: LinkedIn keeps the open job in ?currentJobId. '' otherwise. */
  function postingUrl(loc) {
    if (atsFor(String(loc.hostname || '').toLowerCase()) !== 'linkedin') return '';
    var m = /\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})/.exec(String(loc.pathname)) || /[?&]currentJobId=(\d{6,})/.exec(String(loc.search));
    return m ? 'https://www.linkedin.com/jobs/view/' + m[1] + '/' : '';
  }

  /** The company the open application names, or ''. */
  function companyOf(doc) {
    var ats = atsFor(hostnameOf(doc, null));
    if (ats === 'linkedin') {
      var dialog = easyApplyDialog(doc);
      var head = dialog ? dialog.querySelector('h2') : null;
      var m = head ? /^apply to (.+)$/i.exec(textWithoutControls(head)) : null;
      return m ? m[1] : '';
    }
    return '';
  }

  /**
   * What the site says about a control beyond its label: that it is required, that it belongs to a self-identification step, or
   * (screening) that its work authorization answers can reject an application on the spot, so they are always left to the person.
   */
  function fieldFacts(el, doc) {
    var ats = atsFor(hostnameOf(doc, null));
    if (ats === 'indeed') {
      if (/demographic/.test(indeedStep(doc))) return { eeo: true };
      var q = closestDeep(el, '[data-testid^="input-q_"]');
      return { screening: true, required: q !== null && q.querySelector('[data-testid$="-label-asterisk"]') !== null };
    }
    if (ats === 'linkedin') {
      var block = questionBlock(el);
      // The redesigned dialog marks some required questions only with the * ending their title.
      var title = block ? titleBefore(block, el) : null;
      return { screening: true, required: title !== null && /\*\s*$/.test(String(title.textContent)) };
    }
    return {};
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

  /** The largest box around a control that holds no other question's control. */
  function questionBlock(el) {
    var type = String(el.getAttribute('type') || '').toLowerCase();
    var choice = type === 'radio' || type === 'checkbox';
    var name = el.getAttribute('name');
    var set = choice ? closestDeep(el, 'fieldset, [role="radiogroup"]') : null;
    var stop = closestDeep(el, 'dialog, [role="dialog"], [data-testid="lazy-column"], form');
    var block = null;
    for (var n = set || el; n && n !== stop; n = parentOf(n)) {
      var others = n.querySelectorAll('input:not([type="hidden"]), select, textarea');
      for (var i = 0; i < others.length; i++) {
        var o = others[i];
        if (o !== el && !(set && set.contains(o)) && !(choice && name && o.getAttribute('name') === name)) return block;
      }
      block = n;
    }
    return block;
  }

  /** The paragraph that titles a question: the first in its block, before the control and not part of an option. */
  function titleBefore(block, el) {
    var found = block.querySelectorAll('p, legend, h3, h4');
    for (var i = 0; i < found.length; i++) {
      if ((el.compareDocumentPosition(found[i]) & 2) === 0) continue;
      if (found[i].closest('[role="radio"], [role="checkbox"], label, [aria-live]')) continue;
      if (textWithoutControls(found[i])) return found[i];
    }
    return null;
  }

  function hintLinkedIn(el) {
    var block = questionBlock(el);
    var title = block ? titleBefore(block, el) : null;
    return title ? textWithoutControls(title) : hintGeneric(el);
  }

  function hintIndeed(el) {
    var q = closestDeep(el, '[data-testid^="input-q_"]');
    var label = q ? firstText(q, '[data-testid$="-label"]', el) : '';
    if (label) return label;
    var own = [el.getAttribute('name'), el.getAttribute('data-testid')];
    for (var i = 0; i < own.length; i++) {
      for (var j = 0; j < INDEED_NAMES.length; j++) if (own[i] && INDEED_NAMES[j][0].test(own[i])) return INDEED_NAMES[j][1];
    }
    if (el.getAttribute('name') === 'resume-selection') return 'Which resume to send';
    return hintGeneric(el);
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
      else if (ats === 'linkedin') out = hintLinkedIn(el);
      else if (ats === 'indeed') out = hintIndeed(el);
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
    var open = scope(doc);
    if (ats === 'linkedin' && passwords === 0) {
      // The panel only ever works inside an Easy Apply dialog the person opened; a job page by itself is left alone.
      return { ats: ats, stage: open.length > 0 ? 'form' : 'unknown', notes: notes };
    }
    if (ats === 'indeed' && open !== null && !/\/viewjob/.test(String(loc.pathname || ''))) applyLink = false;
    if (fieldCount < 3 && (pageHas(INTERSTITIAL_RE) || (captcha && fieldCount === 0 && passwords === 0))) {
      stage = 'captcha';
    } else if (passwords > 0) {
      stage = passwords >= 2 || pageHas(CREATE_ACCOUNT_RE) ? 'account' : 'login';
    } else if (fieldCount >= 3 || (ats === 'indeed' && open === null && indeedStep(doc) !== '')) {
      // A step of Indeed's form can hold one question, or none at all.
      stage = 'form';
    } else if (applyLink) {
      stage = 'posting';
      notes.push('apply-link-present');
    } else {
      stage = 'unknown';
    }
    return { ats: ats, stage: stage, notes: notes };
  }

  window.__jobhuntApplyAdapters = {
    detect: detect, labelHint: labelHint, scope: scope, fieldFacts: fieldFacts, lastStep: lastStep,
    isOpen: isOpen, opensLater: opensLater, mountPoint: mountPoint, postingUrl: postingUrl, companyOf: companyOf,
  };
  // The engine reads through these on every site; the label hint is wired by the panel.
  var engineNow = window.__jobhuntApply;
  if (engineNow && typeof engineNow.setScope === 'function') { engineNow.setScope(scope); engineNow.setFieldFacts(fieldFacts); }
})();
