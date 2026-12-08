// Keep in sync with src/apply/field-map.ts and classify.ts; tests/apply/engine-parity.test.ts enforces it.
//
// Deterministic apply engine: reads a form, classifies fields with the same rules
// as the TypeScript side and fills ONLY exact-match fields from the local Apply
// Profile. Classic script, no modules, no network, no model. It never clicks,
// never submits and never returns a field value (only whether a field is filled).
(function () {
  'use strict';

  var MAX_FILE_BYTES = 10 * 1024 * 1024;
  var MAX_LABEL = 200;
  var WARN = '⚠️';

  // ---------------------------------------------------------------- rules (ports)

  function normalizeLabel(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[*:：]/g, ' ')
      .replace(/[^\p{L}\p{N}\s/+-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  var RULES = [
    // Status screens must stay ahead of work_auth: "authorized to work ... on a
    // permanent basis" is a knock-out question, not a profile fact.
    // Citizenship, nationality, US-person / ITAR / export-control and clearance questions are status screens
    // too: "Country of citizenship" must never be read as a location field.
    { kind: 'status_screen', re: /\b(citizen\w*|nationality|u\.?s\.? person|u s person|itar|export control\w*|security clearance|permanent resident|permanent basis|green card holder)\b/ },
    // EEO sits right after status screens so a word like "state" or "name" in an EEO label cannot win first.
    // It is classified so the caller can skip it; it is never auto-filled.
    { kind: 'eeo', re: /\b(gender|race|ethnicity|veteran|protected veteran|disability|sexual orientation|demographic|pronouns?|transgender|lgbtq\w*)\b/ },
    { kind: 'sponsorship', re: /\b(sponsorship|visa sponsorship|require (a )?visa|need (a )?visa)\b/ },
    { kind: 'work_auth', re: /\b(legally authorized|authorized to work|work authorization|right to work)\b/ },
    { kind: 'first_name', re: /\b(first name|given name)\b/ },
    { kind: 'last_name', re: /\b(last name|surname|family name)\b/ },
    { kind: 'full_name', re: /\b(full name|legal name|^name$)\b/ },
    { kind: 'email', re: /\b(email|e mail)\b/ },
    // "Mobile app experience" is not a phone number: a bare "mobile" counts only as the whole label.
    { kind: 'phone', re: /\b(phone|telephone|mobile (phone|number)|cell)\b|^mobile$/ },
    { kind: 'linkedin', re: /\blinkedin\b/ },
    { kind: 'github', re: /\bgithub\b/ },
    { kind: 'portfolio', re: /\b(portfolio|website|personal site|personal url)\b/ },
    { kind: 'location_city', re: /\b(city|current location)\b/ },
    // A bare "Location" could be city, region or country; flag it, do not fill it.
    { kind: 'location_city', re: /^location$/, confidence: 'ambiguous' },
    // "State your salary expectations" is not a location: only the bare word or a clear location question.
    { kind: 'location_state', re: /^(state|province|region|state\/province|state or province)$|\b(your|current|home) (state|province|region)\b/ },
    { kind: 'location_country', re: /\bcountry\b/ },
    { kind: 'postal', re: /\b(postal|zip)\b/ },
    { kind: 'address', re: /\b(address|street)\b/ },
    { kind: 'availability', re: /\b(start date|availability|notice period|when can you start)\b/ },
    {
      kind: 'salary',
      re: /\b(salary|compensation|pay|pay rate|salary range|compensation range|pay range|expected (salary|compensation|pay)|desired (salary|compensation|pay))\b/,
    },
    { kind: 'yoe', re: /\b(years of experience|years.*experience)\b/ },
    { kind: 'degree', re: /\b(degree|highest education|education level)\b/ },
    { kind: 'work_mode', re: /\b(relocat\w*|remote|hybrid|onsite|in office|commute)\b/ },
    { kind: 'resume_file', re: /\b(resume|cv|curriculum vitae)\b/ },
    { kind: 'cover_letter_file', re: /\bcover letter\b/ },
  ];

  function classify(input) {
    var label = normalizeLabel(input.label);
    var type = String(input.type || '').toLowerCase();
    if (type === 'email' || /\bemail\b/.test(label)) {
      return { kind: 'email', confidence: 'exact', reason: 'email' };
    }
    for (var i = 0; i < RULES.length; i++) {
      var rule = RULES[i];
      if (!rule.re.test(label)) continue;
      // Past/current salary is not the expected salary the profile holds.
      if (rule.kind === 'salary' && /\b(salary history|past salary|current salary|current compensation|previous salary)\b/.test(label)) {
        return { kind: 'unknown', confidence: 'none', reason: 'salary-history-not-mapped' };
      }
      // A cover letter written into a textarea is drafted, not uploaded.
      if (rule.kind === 'cover_letter_file' && type !== 'file') {
        return { kind: 'cover_letter_text', confidence: 'exact', reason: 'cover-letter-text' };
      }
      // Mentioning a resume in prose does not make the field a file upload.
      if (rule.kind === 'resume_file' && type !== 'file') {
        return { kind: 'unknown', confidence: 'none', reason: 'resume-mentioned-not-file' };
      }
      // "Years of experience with Python" is a per-skill answer the profile's single total cannot give.
      if (rule.kind === 'yoe' && /\bexperience\b.*\b(with|in|using|on|at|as)\b\s+\S/.test(label)) {
        return { kind: 'yoe', confidence: 'ambiguous', reason: 'yoe-per-skill' };
      }
      return { kind: rule.kind, confidence: rule.confidence || 'exact', reason: rule.kind };
    }
    return { kind: 'unknown', confidence: 'none', reason: 'no-rule' };
  }

  var NON_NARRATIVE_KINDS = ['resume_file', 'cover_letter_file', 'eeo', 'status_screen'];

  var NARRATIVE_INTENT =
    /\b(why|what interests you|tell us about|about yourself|cover letter|anything else|additional information|describe|motivation|accomplishment|challenge|project|role description|message to|strength|weakness|how would you|what makes you)\b/;

  function isNarrative(input) {
    var type = String(input.type || '').toLowerCase();
    // A written answer lives in a text box. Choices, uploads, numbers and dates are never drafted.
    if (type !== '' && type !== 'text' && type !== 'textarea') return false;
    var label = normalizeLabel(input.label);
    var kind = classify({ label: input.label, type: type }).kind;
    if (NON_NARRATIVE_KINDS.indexOf(kind) !== -1) return false;
    if (kind !== 'unknown' && kind !== 'cover_letter_text') return false;
    if (type === 'textarea') return true;
    if (kind === 'cover_letter_text') return true;
    return NARRATIVE_INTENT.test(label);
  }

  // Countries and regions a work authorization question may name, matched on the normalized label.
  var LABEL_COUNTRY_RE = /\b(united states of america|united states|usa|u s a|u s|canada|united kingdom|uk|european union|europe|eu|australia|germany|india)\b/g;

  var COUNTRY_ALIASES = {
    'united states of america': 'us', 'united states': 'us', usa: 'us', 'u s a': 'us', 'u s': 'us', us: 'us', america: 'us',
    'united kingdom': 'uk', uk: 'uk', 'great britain': 'uk', britain: 'uk', england: 'uk',
    'european union': 'eu', europe: 'eu', eu: 'eu',
  };

  function canonCountry(s) {
    var n = normalizeLabel(s);
    return Object.prototype.hasOwnProperty.call(COUNTRY_ALIASES, n) ? COUNTRY_ALIASES[n] : n;
  }

  /** True when a work authorization question names a country other than the profile's. */
  function namesOtherCountry(label, profileCountry) {
    var norm = normalizeLabel(label);
    var mine = canonCountry(profileCountry || '');
    var re = new RegExp(LABEL_COUNTRY_RE.source, 'g');
    var m;
    while ((m = re.exec(norm)) !== null) {
      if (canonCountry(m[1]) !== mine) return true;
    }
    return false;
  }

  function knockoutWarnings(profile, fields) {
    var out = [];
    var p = profile || {};
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      var kind = f.kind !== undefined && f.kind !== null ? f.kind : classify({ label: f.label, type: f.type }).kind;
      var label = f.label;
      if (kind === 'sponsorship' && p.sponsorship) {
        out.push(WARN + ' KNOCK-OUT WARNING: The form asks "' + label + '". Profile sponsorship answer: "' + p.sponsorship + '". This may trigger rejection. Confirm how to answer or skip.');
      }
      if (kind === 'work_auth' && p.workAuthorization) {
        out.push(WARN + ' KNOCK-OUT WARNING: The form asks "' + label + '". Profile work authorization: "' + p.workAuthorization + '". Confirm the answer matches.');
      }
      if (kind === 'sponsorship' && !p.sponsorship) {
        out.push(WARN + ' KNOCK-OUT WARNING: The form asks "' + label + '" and the profile has no sponsorship answer. Left blank; answer it yourself.');
      }
      if (kind === 'work_auth' && !p.workAuthorization) {
        out.push(WARN + ' KNOCK-OUT WARNING: The form asks "' + label + '" and the profile has no work authorization answer. Left blank; answer it yourself.');
      }
      if ((kind === 'work_auth' || kind === 'sponsorship') && namesOtherCountry(label, p.country)) {
        out.push(WARN + ' KNOCK-OUT WARNING: The form asks "' + label + '", which names a different country than your profile'
          + (p.country ? ' (' + p.country + ')' : '') + '. Left blank; answer it yourself.');
      }
      if (kind === 'yoe' || kind === 'degree' || kind === 'salary' || kind === 'work_mode') {
        var noun;
        var value;
        if (kind === 'yoe') { noun = 'years of experience'; value = p.yoe; }
        else if (kind === 'degree') { noun = 'degree'; value = p.degree; }
        else if (kind === 'salary') { noun = 'salary expectation'; value = p.desiredComp; }
        else { noun = 'work mode or relocation'; value = p.workMode; }
        out.push(value
          ? WARN + ' KNOCK-OUT CHECK: The form asks "' + label + '" (' + noun + '). Profile answer: "' + value + '". Confirm it fits the posting before continuing.'
          : WARN + ' KNOCK-OUT CHECK: The form asks "' + label + '" (' + noun + ') and the profile has no answer. Left blank; answer it yourself.');
      }
      if (kind === 'status_screen') {
        out.push(WARN + ' STATUS-SCREEN WARNING: The form asks "' + label + '". This may screen for immigration status rather than work authorization. Do not auto-answer; review carefully.');
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- DOM reading

  // fieldId -> { els: Element[], field: object }. Module-private, never on window.
  var registry = new Map();
  // Optional per-ATS fallback label source, set by adapters.js through the content script.
  var labelHint = null;
  var MAX_SHADOW_DEPTH = 8;

  var SKIP_INPUT_TYPES = ['submit', 'button', 'image', 'reset', 'password'];
  var WRAPPER_SELECTOR = '[class*=field],[class*=question],[class*=form-group],[data-qa]';
  var CAPTCHA_RE = /captcha|turnstile/i;

  function cleanText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
  }

  /** Text of a node without the text of any form controls nested in it. */
  function textWithoutControls(node) {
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

  function isInIgnored(el) {
    return el.closest('#jobhunt-apply-panel, [data-jobhunt-ignore]') !== null;
  }

  function isCaptcha(el) {
    for (var n = el; n && n.nodeType === 1; n = parentOf(n)) {
      var cls = typeof n.className === 'string' ? n.className : '';
      if (CAPTCHA_RE.test(cls) || CAPTCHA_RE.test(n.id || '') || /g-recaptcha/i.test(cls)) return true;
    }
    var name = el.getAttribute('name') || '';
    return /g-recaptcha-response|h-captcha-response|cf-turnstile-response/i.test(name);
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

  /** label[for] index for one root (the document or one open shadow root). */
  function labelsForIndex(root) {
    var map = new Map();
    var labels = root.querySelectorAll('label');
    for (var i = 0; i < labels.length; i++) {
      var f = labels[i].getAttribute('for');
      if (!f) continue;
      if (!map.has(f)) map.set(f, []);
      map.get(f).push(labels[i]);
    }
    return map;
  }

  function labelledByText(el) {
    var ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    var parts = [];
    for (var i = 0; i < ids.length; i++) {
      var scope = typeof el.getRootNode === 'function' ? el.getRootNode() : el.ownerDocument;
      var ref = scope && typeof scope.getElementById === 'function' ? scope.getElementById(ids[i]) : null;
      if (!ref) ref = el.ownerDocument.getElementById(ids[i]);
      if (ref) parts.push(textWithoutControls(ref));
    }
    return cleanText(parts.join(' '));
  }

  /** Last label-like element before `el` inside its field wrapper, skipping `exclude`. */
  function precedingLabel(el, exclude) {
    var wrapper = el.closest(WRAPPER_SELECTOR);
    if (!wrapper) return '';
    var cands = wrapper.querySelectorAll('label, legend, h1, h2, h3, h4, h5, h6, [class*=label]');
    var best = '';
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      if (exclude(c)) continue;
      // Only elements that come before the control (DOCUMENT_POSITION_PRECEDING = 2).
      if (!(el.compareDocumentPosition(c) & 2)) continue;
      if (c.contains(el)) continue;
      var t = textWithoutControls(c);
      if (t) best = t;
    }
    return best;
  }

  /** Adapter-supplied label; only reached when nothing in the markup labelled the control. */
  function hintedLabel(el) {
    if (typeof labelHint !== 'function') return '';
    try {
      var h = labelHint(el, el.ownerDocument);
      return typeof h === 'string' ? cleanText(h) : '';
    } catch (e) {
      return '';
    }
  }

  function fallbackLabel(el, exclude) {
    var fieldset = el.closest('fieldset');
    if (fieldset) {
      var lg = fieldset.querySelector('legend');
      if (lg) {
        var lt = textWithoutControls(lg);
        if (lt) return lt;
      }
    }
    var pre = precedingLabel(el, exclude);
    if (pre) return pre;
    var hint = hintedLabel(el);
    if (hint) return hint;
    return cleanText(el.getAttribute('placeholder')) || cleanText(el.getAttribute('name'));
  }

  function resolveLabel(el, forMap) {
    var id = el.id;
    if (id && forMap.has(id)) {
      var t = cleanText(forMap.get(id).map(textWithoutControls).join(' '));
      if (t) return t;
    }
    var wrap = el.closest('label');
    if (wrap) {
      var wt = textWithoutControls(wrap);
      if (wt) return wt;
    }
    var aria = cleanText(el.getAttribute('aria-label'));
    if (aria) return aria;
    var by = labelledByText(el);
    if (by) return by;
    return fallbackLabel(el, function () { return false; });
  }

  function radioOptionLabel(el, forMap) {
    if (el.id && forMap.has(el.id)) {
      var t = cleanText(forMap.get(el.id).map(textWithoutControls).join(' '));
      if (t) return t;
    }
    var wrap = el.closest('label');
    if (wrap) {
      var wt = textWithoutControls(wrap);
      if (wt) return wt;
    }
    return cleanText(el.getAttribute('aria-label')) || cleanText(el.getAttribute('value'));
  }

  function radioGroupLabel(group, forMap) {
    var first = group[0];
    var grp = first.closest('[role=radiogroup]');
    if (grp) {
      var a = cleanText(grp.getAttribute('aria-label')) || labelledByText(grp);
      if (a) return a;
    }
    var fs = first.closest('fieldset');
    if (fs) {
      var lg = fs.querySelector('legend');
      if (lg) {
        var lt = textWithoutControls(lg);
        if (lt) return lt;
      }
    }
    // Skip labels that belong to an option of the group itself.
    var ids = new Set(group.map(function (g) { return g.id; }).filter(Boolean));
    var question = precedingLabel(first, function (c) {
      if (c.tagName === 'LABEL') {
        var f = c.getAttribute('for');
        if (f && ids.has(f)) return true;
        if (c.querySelector('input[type=radio]')) return true;
      }
      return false;
    });
    if (question) return question;
    var by = labelledByText(first);
    if (by) return by;
    return hintedLabel(first) || cleanText(first.getAttribute('name'));
  }

  function selectOptions(sel) {
    var out = [];
    for (var i = 0; i < sel.options.length; i++) {
      var o = sel.options[i];
      var text = cleanText(o.textContent);
      if (text === '' || o.value === '') continue;
      out.push(text);
    }
    return out;
  }

  function hasValue(el, type) {
    if (type === 'checkbox' || type === 'radio') return el.checked === true;
    if (type === 'file') return !!(el.files && el.files.length > 0);
    if (el.tagName === 'SELECT') return String(el.value || '') !== '';
    return String(el.value || '').trim() !== '';
  }

  /** Every extractable control, in document order, descending into OPEN shadow roots. */
  function gather(root, acc, depth) {
    var all = root.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var node = all[i];
      var name = node.tagName.toLowerCase();
      if (name === 'input' || name === 'select' || name === 'textarea') acc.push(node);
      // A closed root has no shadowRoot property, so it is ignored without error.
      if (node.shadowRoot && depth < MAX_SHADOW_DEPTH) gather(node.shadowRoot, acc, depth + 1);
    }
    return acc;
  }

  /** Group controls into fields (radios by name) without reading any labels. */
  function collectFields(doc) {
    var nodes = gather(doc, [], 0);
    var radioGroups = new Map(); // form or root -> name -> record
    var out = [];
    var index = 0;

    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var tag = el.tagName.toLowerCase();
      var itype = tag === 'input' ? String(el.getAttribute('type') || 'text').toLowerCase() : tag;
      if (tag === 'input' && (itype === 'hidden' || SKIP_INPUT_TYPES.indexOf(itype) !== -1)) continue;
      // Custom upload widgets usually hide the real file input, so file inputs skip the visibility test.
      if (isInIgnored(el) || isCaptcha(el) || (itype !== 'file' && !isVisible(el))) continue;

      if (itype === 'radio' && el.getAttribute('name')) {
        var fkey = el.form || el.getRootNode();
        var byName = radioGroups.get(fkey);
        if (!byName) { byName = new Map(); radioGroups.set(fkey, byName); }
        var existing = byName.get(el.getAttribute('name'));
        if (existing) { existing.els.push(el); continue; }
        var rec = { els: [el], field: null, radio: true };
        byName.set(el.getAttribute('name'), rec);
        rec.id = 'jh-' + index++;
        out.push(rec);
        continue;
      }

      var one = { els: [el], field: null, radio: itype === 'radio', id: 'jh-' + index++ };
      out.push(one);
    }
    return out;
  }

  /** How many fields extractFields would return; touches no state. */
  function countFields(doc) {
    return collectFields(doc).length;
  }

  function extractFields(doc) {
    registry = new Map();
    var forMaps = new Map();
    function forMapOf(node) {
      var root = typeof node.getRootNode === 'function' ? node.getRootNode() : doc;
      var m = forMaps.get(root);
      if (!m) { m = labelsForIndex(root); forMaps.set(root, m); }
      return m;
    }
    var out = collectFields(doc);

    var fields = [];
    for (var j = 0; j < out.length; j++) {
      var r = out[j];
      var first = r.els[0];
      var t = first.tagName.toLowerCase();
      var type = t === 'input' ? String(first.getAttribute('type') || 'text').toLowerCase() : t;
      var label;
      var options;
      if (type === 'radio') {
        label = radioGroupLabel(r.els, forMapOf(first));
        options = r.els.map(function (e) { return radioOptionLabel(e, forMapOf(e)); }).filter(Boolean);
      } else {
        label = resolveLabel(first, forMapOf(first));
        if (t === 'select') options = selectOptions(first);
      }
      var m = classify({
        label: label,
        type: type,
        name: first.getAttribute('name') || undefined,
        autocomplete: first.getAttribute('autocomplete') || undefined,
        options: options,
      });
      var maxLength = (t === 'input' || t === 'textarea') && first.maxLength > 0 ? first.maxLength : undefined;
      var filled = false;
      for (var k = 0; k < r.els.length; k++) if (hasValue(r.els[k], type)) filled = true;
      var field = {
        fieldId: r.id,
        label: label,
        name: first.getAttribute('name') || '',
        id: first.id || '',
        type: type,
        required: r.els.some(function (e) { return e.required === true || e.getAttribute('aria-required') === 'true'; }) || /\*/.test(label),
        kind: m.kind,
        confidence: m.confidence,
        reason: m.reason,
        narrative: isNarrative({ label: label, type: type, maxLength: maxLength }),
        filled: filled,
      };
      if (options !== undefined) field.options = options;
      if (maxLength !== undefined) field.maxLength = maxLength;
      registry.set(r.id, { els: r.els, field: field });
      fields.push(field);
    }
    return fields;
  }

  // ---------------------------------------------------------------- filling

  var PROFILE_KEY = {
    first_name: 'firstName', last_name: 'lastName', full_name: 'fullName', email: 'email', phone: 'phone',
    location_city: 'city', location_state: 'state', location_country: 'country', address: 'address', postal: 'postal',
    linkedin: 'linkedinUrl', github: 'githubUrl', portfolio: 'portfolioUrl', availability: 'availability',
    salary: 'desiredComp', yoe: 'yoe', degree: 'degree', work_mode: 'workMode',
    work_auth: 'workAuthorization', sponsorship: 'sponsorship',
  };
  var KNOCKOUT_KINDS = ['work_auth', 'sponsorship', 'yoe', 'degree', 'salary', 'work_mode'];
  var TEXT_TYPES = ['text', 'email', 'tel', 'url', 'number', 'search', 'textarea'];

  function fire(el, type, bubbles) {
    var win = el.ownerDocument.defaultView;
    el.dispatchEvent(new win.Event(type, { bubbles: bubbles, cancelable: false }));
  }

  function setNative(el, value) {
    var win = el.ownerDocument.defaultView;
    var proto = el.tagName === 'SELECT' ? win.HTMLSelectElement.prototype
      : el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype
        : win.HTMLInputElement.prototype;
    var desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
  }

  function announce(el) {
    fire(el, 'input', true);
    fire(el, 'change', true);
    fire(el, 'blur', false);
    fire(el, 'focusout', true);
  }

  function fillSelect(el, wanted) {
    var target = normalizeLabel(wanted);
    if (target === '') return 'no matching option';
    var hit = -1;
    for (var i = 0; i < el.options.length; i++) {
      var o = el.options[i];
      if (o.value === '' && cleanText(o.textContent) === '') continue;
      if (normalizeLabel(o.textContent) !== target) continue;
      if (hit !== -1) return 'ambiguous options';
      hit = i;
    }
    if (hit === -1) return 'no matching option';
    setNative(el, el.options[hit].value);
    if (el.selectedIndex !== hit) el.selectedIndex = hit;
    announce(el);
    return '';
  }

  function fillDeterministic(doc, fields, profile) {
    var p = profile || {};
    var result = { filled: 0, flagged: 0, skipped: 0, details: [] };
    function note(fieldId, kind, outcome, reason) {
      result[outcome] += 1;
      var d = { fieldId: fieldId, kind: kind, outcome: outcome };
      if (reason) d.reason = reason;
      result.details.push(d);
    }

    for (var i = 0; i < fields.length; i++) {
      var id = fields[i] && fields[i].fieldId;
      var entry = registry.get(id);
      if (!entry) { note(String(id), 'unknown', 'skipped', 'unknown field'); continue; }
      // Decide from what the engine itself read, never from caller-supplied kinds.
      var f = entry.field;
      var el = entry.els[0];
      var kind = f.kind;

      if (kind === 'status_screen' || kind === 'eeo') { note(id, kind, 'flagged', 'left blank for you'); continue; }
      if (f.confidence === 'ambiguous') { note(id, kind, 'flagged', 'ambiguous label'); continue; }
      if (f.narrative || kind === 'cover_letter_text') { note(id, kind, 'skipped', 'drafted separately'); continue; }
      if (kind === 'resume_file' || kind === 'cover_letter_file') { note(id, kind, 'skipped', 'use attach'); continue; }
      var key = PROFILE_KEY[kind];
      if (f.confidence !== 'exact' || key === undefined) { note(id, kind, 'skipped', 'no rule'); continue; }
      // The profile's work authorization answer is about its own country, never another one.
      if ((kind === 'work_auth' || kind === 'sponsorship') && namesOtherCountry(f.label, p.country)) {
        note(id, kind, 'flagged', 'question names a different country than your profile');
        continue;
      }
      if (f.type === 'checkbox' || f.type === 'radio') { note(id, kind, 'flagged', 'checkbox or radio is never set automatically'); continue; }
      if (f.filled) { note(id, kind, 'skipped', 'already filled'); continue; }
      if (!el.isConnected || isCaptcha(el) || isInIgnored(el)) { note(id, kind, 'skipped', 'not fillable'); continue; }
      if (el.disabled || el.readOnly) { note(id, kind, 'skipped', 'disabled or read-only'); continue; }
      if (f.type !== 'select' && TEXT_TYPES.indexOf(f.type) === -1) { note(id, kind, 'flagged', 'unsupported field type'); continue; }

      var raw = p[key];
      var value = typeof raw === 'string' ? raw.trim() : (typeof raw === 'number' ? String(raw) : '');
      if (value === '') { note(id, kind, 'flagged', 'no profile value'); continue; }

      var knock = KNOCKOUT_KINDS.indexOf(kind) !== -1;
      if (f.type === 'select') {
        var problem = fillSelect(el, value);
        if (problem) { note(id, kind, 'flagged', problem); continue; }
        note(id, kind, 'filled', knock ? 'knockout-check' : undefined);
        continue;
      }
      if (el.maxLength > 0 && value.length > el.maxLength) { note(id, kind, 'flagged', 'longer than the field allows'); continue; }
      setNative(el, value);
      if (String(el.value) !== value) {
        // The input sanitised it away (for example text in a number box): put it back as it was.
        setNative(el, '');
        note(id, kind, 'flagged', 'field rejected the value');
        continue;
      }
      announce(el);
      note(id, kind, 'filled', knock ? 'knockout-check' : undefined);
    }
    return result;
  }

  // ---------------------------------------------------------------- file attach

  function attachFile(doc, fieldId, file) {
    var entry = registry.get(fieldId);
    if (!entry) return { ok: false, reason: 'unknown field' };
    var el = entry.els[0];
    var f = entry.field;
    if (!el.isConnected || el.tagName !== 'INPUT' || f.type !== 'file') return { ok: false, reason: 'not a file input' };
    if (f.kind !== 'resume_file' && f.kind !== 'cover_letter_file') return { ok: false, reason: 'not a resume or cover letter input' };
    if (isCaptcha(el) || isInIgnored(el)) return { ok: false, reason: 'not attachable' };
    if (!file || typeof file !== 'object') return { ok: false, reason: 'no file' };
    if (file.mime !== 'application/pdf') return { ok: false, reason: 'only PDF files can be attached' };
    var name = typeof file.fileName === 'string' ? file.fileName.split(/[\\/]/).pop().trim() : '';
    if (name === '' || name.length > 200) return { ok: false, reason: 'invalid file name' };
    var b64 = typeof file.base64 === 'string' ? file.base64 : '';
    if (b64 === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 === 1) return { ok: false, reason: 'invalid file data' };
    if (Math.floor((b64.length * 3) / 4) > MAX_FILE_BYTES) return { ok: false, reason: 'file is over 10 MB' };
    if (el.files && el.files.length > 0) return { ok: false, reason: 'already has a file' };

    var win = doc.defaultView;
    if (!win || typeof win.DataTransfer !== 'function') return { ok: false, reason: 'browser cannot attach files here' };
    var bytes;
    try {
      var bin = win.atob(b64);
      if (bin.length > MAX_FILE_BYTES) return { ok: false, reason: 'file is over 10 MB' };
      bytes = new win.Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } catch (e) {
      return { ok: false, reason: 'invalid file data' };
    }
    try {
      var dt = new win.DataTransfer();
      dt.items.add(new win.File([bytes], name, { type: 'application/pdf' }));
      el.files = dt.files;
    } catch (e) {
      return { ok: false, reason: 'browser rejected the file' };
    }
    if (!el.files || el.files.length !== 1) return { ok: false, reason: 'browser rejected the file' };
    fire(el, 'input', true);
    fire(el, 'change', true);
    return { ok: true };
  }

  // ---------------------------------------------------------------- written answers

  var MAX_NARRATIVE_CHARS = 20000;
  // element -> the last text this function put there, so a user-initiated re-insert after an edit works.
  var insertedText = new WeakMap();

  /** Writes reviewed text into a written-answer box. Only ever called from a user click in the panel. */
  function setNarrativeText(doc, fieldId, text) {
    var entry = registry.get(fieldId);
    if (!entry) return { ok: false, reason: 'unknown field' };
    var f = entry.field;
    var el = entry.els[0];
    if (f.kind === 'eeo' || f.kind === 'status_screen') return { ok: false, reason: 'not a written answer' };
    if (f.narrative !== true && f.kind !== 'cover_letter_text') return { ok: false, reason: 'not a written answer' };
    var isTextarea = el.tagName === 'TEXTAREA';
    var isTextInput = el.tagName === 'INPUT' && f.type === 'text';
    if (!isTextarea && !isTextInput) return { ok: false, reason: 'not a text box' };
    if (typeof text !== 'string' || text.trim() === '') return { ok: false, reason: 'no text' };
    if (text.length > MAX_NARRATIVE_CHARS) return { ok: false, reason: 'text is too long' };
    if (f.maxLength !== undefined && text.length > f.maxLength) return { ok: false, reason: 'longer than the field allows' };
    if (el.maxLength > 0 && text.length > el.maxLength) return { ok: false, reason: 'longer than the field allows' };
    if (!el.isConnected || isCaptcha(el) || isInIgnored(el)) return { ok: false, reason: 'not fillable' };
    if (el.disabled || el.readOnly) return { ok: false, reason: 'disabled or read-only' };
    var current = String(el.value || '');
    if (current.trim() !== '' && current !== insertedText.get(el)) return { ok: false, reason: 'field already has text' };
    setNative(el, text);
    if (String(el.value) !== text) {
      setNative(el, current);
      return { ok: false, reason: 'field rejected the text' };
    }
    insertedText.set(el, text);
    announce(el);
    return { ok: true };
  }

  window.__jobhuntApply = {
    classify: classify,
    normalizeLabel: normalizeLabel,
    isNarrative: isNarrative,
    extractFields: extractFields,
    fillDeterministic: fillDeterministic,
    attachFile: attachFile,
    setNarrativeText: setNarrativeText,
    knockoutWarnings: knockoutWarnings,
    namesOtherCountry: namesOtherCountry,
    countFields: countFields,
    setLabelHint: function (fn) { labelHint = typeof fn === 'function' ? fn : null; },
  };
})();
