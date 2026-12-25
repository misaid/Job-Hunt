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
    // "Authorized to work ... without requiring sponsorship" asks if you may work, so the answer is yes, not the sponsorship answer.
    { kind: 'work_auth', re: /\b(work|employ\w*|authori[sz]ed|eligible)\b[^?]*\bwithout (requiring |needing |the need for |needing the )?(visa |employer |immigration )*sponsor/ },
    { kind: 'sponsorship', re: /\b(sponsorship|visa sponsorship|require (a )?visa|need (a )?visa)\b/ },
    { kind: 'work_auth', re: /\b(legally authorized|authorized to work|work authorization|right to work)\b/ },
    // Profile facts forms ask for often. They sit ahead of the first-name rule so "preferred first name" is not a legal first name.
    { kind: 'preferred_name', re: /\b(preferred (first )?name|nickname|goes by|known as)\b/ },
    { kind: 'school', re: /\b(school|university|college|institution)\b/ },
    { kind: 'field_of_study', re: /\b(field of study|major|discipline|area of study)\b/ },
    { kind: 'graduation', re: /\bgraduat\w*\b/ },
    { kind: 'gpa', re: /\b(gpa|grade point)\b/ },
    { kind: 'current_employer', re: /\b(current|most recent|present|latest) (company|employer|organi[sz]ation)\b/ },
    { kind: 'current_title', re: /\b(current|most recent|present|latest) (job )?(title|role|position)\b/ },
    { kind: 'how_heard', re: /\b(how did you (hear|find|learn)|hear about (us|this|the)|where did you (hear|find|learn))\b/ },
    { kind: 'legal_age', re: /\b(18 years|over 18|at least 18|18 or older|legal (working )?age|age of majority)\b/ },
    { kind: 'office_days', re: /\b(days?\b.*\b(in|at) (the |an )?office|in office days|days per week)\b/ },
    { kind: 'relocate', re: /\brelocat\w*\b/ },
    { kind: 'travel', re: /\btravel\w*\b/ },
    { kind: 'timezone', re: /\btime ?zone\b/ },
    { kind: 'language', re: /\b(english|language)\b.*\b(proficien\w*|fluen\w*|level|speak\w*)\b|\bfluen\w* in english\b/ },
    { kind: 'drivers_license', re: /\b(driver s|drivers|driving) licen[cs]e\b/ },
    { kind: 'background_check', re: /\bbackground (check|screening|investigation)\b/ },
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
    { kind: 'location_state', re: /^(state|province|region|territory)( ?(\/|or|and|,) ?(state|province|region|territory))*$|\b(your|current|home) (state|province|region)\b/ },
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
      // A phone extension is not the phone number, so it is never filled from the profile.
      if (rule.kind === 'phone' && /\b(ext|extension)\b/.test(label)) {
        return { kind: 'unknown', confidence: 'none', reason: 'phone-extension-not-mapped' };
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
    // A work or education "Role Description" is filled from the resume's own bullets, so Claude Code never drafts it.
    if (/\brole description\b/.test(label)) return false;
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
    canadian: 'canada', american: 'us', british: 'uk',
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

  function knockoutWarnings(profile, fields, doc) {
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
      if (kind === 'yoe' || kind === 'degree' || kind === 'salary' || kind === 'work_mode' || kind === 'relocate') {
        var noun;
        var value;
        if (kind === 'yoe') { noun = 'years of experience'; value = p.yoe; }
        else if (kind === 'degree') { noun = 'degree'; value = p.degree; }
        else if (kind === 'salary') {
          noun = 'salary expectation';
          var posted = doc ? postedSalary(doc, false, p.country) : '';
          value = posted !== '' ? posted + ', the range the posting states' : p.desiredComp;
        }
        else if (kind === 'relocate') { noun = 'work mode or relocation'; value = p.willingToRelocate; }
        else { noun = 'work mode or relocation'; value = p.workMode; }
        out.push(value
          ? WARN + ' KNOCK-OUT CHECK: The form asks "' + label + '" (' + noun + '). Profile answer: "' + value + '". Confirm it fits the posting before continuing.'
          : WARN + ' KNOCK-OUT CHECK: The form asks "' + label + '" (' + noun + ') and the profile has no answer. Left blank; answer it yourself.');
      }
      if (kind === 'status_screen') {
        var spec = sensitiveSpec(label, p);
        var answer = spec && typeof spec.value === 'string' ? spec.value.trim() : '';
        out.push(answer !== ''
          ? WARN + ' STATUS-SCREEN WARNING: The form asks "' + label + '". Profile answer: "' + answer + '". Check it fits before you continue.'
          : WARN + ' STATUS-SCREEN WARNING: The form asks "' + label + '". This may screen for immigration status rather than work authorization. Do not auto-answer; review carefully.');
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- DOM reading

  // fieldId -> { els: Element[], field: object }. Module-private, never on window.
  var registry = new Map();
  // Optional per-ATS fallback label source, set by adapters.js through the content script.
  var labelHint = null;
  // Optional per-site scope, set by adapters.js: returns null for the whole page, or the elements that hold the
  // application (LinkedIn's Easy Apply dialog, Indeed's own form). An empty list means the page holds no application.
  var scopeOf = null;
  // Optional per-site facts about one control, set by adapters.js: { required: true } or { eeo: true }.
  var factsOf = null;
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
    var inner = clone.querySelectorAll('input, select, textarea, option, button, script, style, svg, [role="listbox"], .dropdown-container');
    for (var i = 0; i < inner.length; i++) inner[i].remove();
    return undouble(cleanText(clone.textContent));
  }

  /** LinkedIn says a label twice, once for the eye and once for a screen reader: "Email address Email address" -> "Email address". */
  function undouble(text) {
    if (text.length < 6) return text;
    var half = Math.floor(text.length / 2);
    var a = text.slice(0, half).trim();
    return a.length > 2 && a === text.slice(half).trim() ? a : text;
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
      // Lever wraps the whole question, help text and all, in one label; the question itself has its own element.
      var named = wrap.querySelector('.application-label');
      var wt = (named ? textWithoutControls(named) : '') || textWithoutControls(wrap);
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
    var role = el.parentElement ? el.parentElement.closest('[role="radio"], [role="checkbox"]') : null;
    var rt = role ? textWithoutControls(role) || cleanText(role.getAttribute('aria-label')) : '';
    return rt || cleanText(el.getAttribute('aria-label')) || cleanText(el.getAttribute('value'));
  }

  var GENERIC_UPLOAD_RE = /^(attach( (a )?file)?|choose (a )?file|upload( (a )?file)?|browse|select (a )?file|drop files? here.*)?$/i;

  /** An upload box is often labelled only "Attach" or "Choose file"; the group around it, or its own id, says what it is for. */
  function uploadLabel(el, label) {
    if (!GENERIC_UPLOAD_RE.test(label.replace(/[*✱]/g, '').trim())) return label;
    var group = el.closest('[role="group"][aria-labelledby], [role="group"][aria-label]');
    var named = group ? labelledByText(group) || cleanText(group.getAttribute('aria-label')) : '';
    if (named) return named;
    var own = [el.id, el.getAttribute('name'), el.getAttribute('data-ui'), el.getAttribute('data-testid')].join(' ').toLowerCase();
    if (/cover.?letter/.test(own)) return 'Cover letter';
    if (/\b(resume|cv)\b/.test(own.replace(/[_-]+/g, ' '))) return 'Resume/CV';
    return label;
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
        if (c.querySelector('input[type=radio], input[type=checkbox]')) return true;
      }
      return false;
    });
    if (question) return question;
    var by = labelledByText(first);
    if (by) return by;
    var hint = hintedLabel(first);
    if (hint) return hint;
    // Every option carrying the same aria-label means the label is the question's (LinkedIn's redesigned dialog).
    var shared = cleanText(first.getAttribute('aria-label'));
    if (shared && group.length > 1 && group.every(function (g) { return cleanText(g.getAttribute('aria-label')) === shared; })) return shared;
    return cleanText(first.getAttribute('name'));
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
    if (el.tagName === 'SELECT') return String(el.value || '') !== '' && !isPlaceholderOption(el);
    if (type === 'combobox') return pickedText(el) !== '';
    if (type === 'yesno') return el.checked === true || yesNoBox(el).querySelector('[aria-pressed="true"]') !== null;
    return String(el.value || '').trim() !== '';
  }

  /** A first option like "Select an option" can carry its own text as its value (LinkedIn does this), and it answers nothing. */
  function isPlaceholderOption(sel) {
    if (sel.selectedIndex !== 0) return false;
    return /^(select|choose|please (select|choose)|pick)\b|^-+/.test(normalizeLabel(sel.options[0].textContent)) || /^\W*$/.test(String(sel.options[0].textContent));
  }

  // ---------------------------------------------------------------- pick lists (reading)

  var TEXTY = ['text', 'search', 'tel', 'email', 'url', 'number'];

  /** The visible box of a react-select, which holds the picked answer beside its own search input. */
  function reactSelectBox(el) {
    return el.closest('.select__control, [class*="-control"]');
  }

  /**
   * True for a text input whose answer is picked from a list the page draws: a react-select, a location search, an autocomplete.
   * Workday's own search prompts and skills boxes are filled by the resume functions, so they stay plain text here.
   */
  function isPickList(el, itype) {
    if (el.tagName !== 'INPUT' || TEXTY.indexOf(itype) === -1) return false;
    if (el.getAttribute('data-uxi-widget-type') === 'selectinput' || el.closest('[data-automation-id^="formField"]') !== null) return false;
    if (el.closest('.application-field') !== null && el.closest('.application-field').querySelector('.dropdown-results') !== null) return true;
    return el.getAttribute('role') === 'combobox' || /^(list|both)$/.test(String(el.getAttribute('aria-autocomplete') || ''));
  }

  /** What a pick list says is picked: the drawn value of a react-select, otherwise the input's own text. */
  function pickedText(el) {
    var box = reactSelectBox(el);
    if (box !== null && box.querySelector('[class*="value-container"], [class*="ValueContainer"], [class*="placeholder"]') !== null) {
      var picked = box.querySelector('[class*="single-value"], [class*="singleValue"], [class*="multi-value"], [class*="multiValue"]');
      return picked ? cleanText(picked.textContent) : '';
    }
    // Lever keeps the picked place in a hidden box beside the search text; text alone was never picked.
    var held = el.id === 'location-input' && el.parentElement ? el.parentElement.querySelector('input[type="hidden"]') : null;
    if (held !== null && String(held.value || '') === '') return '';
    return cleanText(el.value);
  }

  /** Ashby draws a yes/no question as two buttons over a hidden checkbox. */
  function yesNoBox(el) {
    return el.closest('[class*="yesno"], [class*="yes-no"]');
  }

  /**
   * Inputs the page keeps for itself: the hidden box a select library adds for the browser's own "required" check, and the
   * search box inside a phone field's country list. A person never sees or fills them.
   */
  function isHelperInput(el, itype) {
    if (el.tagName !== 'INPUT' || itype === 'file' || itype === 'radio' || itype === 'checkbox') return false;
    if (el.getAttribute('aria-hidden') === 'true' && el.getAttribute('tabindex') === '-1') return true;
    return el.closest('.iti__dropdown-content, .iti__country-container, .iti__country-selector') !== null;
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

  /** The controls to read: the whole page, or only the part the site's adapter says holds the application. */
  function scopedNodes(doc) {
    var roots = null;
    if (typeof scopeOf === 'function') {
      try { roots = scopeOf(doc); } catch (e) { roots = null; }
    }
    if (!Array.isArray(roots)) return gather(doc, [], 0);
    var out = [];
    for (var i = 0; i < roots.length; i++) gather(roots[i], out, 0);
    return out;
  }

  /** The box around one question's checkboxes, when it holds two or more and nothing else to answer. */
  function checkboxBox(el) {
    var box = el.closest('fieldset, [role="group"], [data-test-form-element]');
    if (box === null) return null;
    var all = box.querySelectorAll('input:not([type="hidden"]), select, textarea');
    if (all.length < 2) return null;
    for (var i = 0; i < all.length; i++) {
      // Boxes that are each required on their own (two separate consents) are separate questions.
      if (String(all[i].getAttribute('type') || '').toLowerCase() !== 'checkbox' || all[i].required) return null;
    }
    return box;
  }

  /** What makes checkboxes one question: a shared name in one form, or one box around them. Null for a checkbox on its own. */
  function checkboxGroupKey(el, nodes) {
    var name = el.getAttribute('name');
    if (name) {
      var home = el.form || el.getRootNode();
      for (var i = 0; i < nodes.length; i++) {
        var o = nodes[i];
        if (o !== el && o.tagName === 'INPUT' && o.type === 'checkbox' && o.getAttribute('name') === name && (o.form || o.getRootNode()) === home) return { home: home, name: name };
      }
    }
    var box = checkboxBox(el);
    return box === null ? null : { home: box, name: '' };
  }

  /** Group controls into fields (radios and checkboxes by question) without reading any labels. */
  function collectFields(doc) {
    var nodes = scopedNodes(doc);
    var radioGroups = new Map(); // form or root -> name -> record
    var out = [];
    var index = 0;

    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var tag = el.tagName.toLowerCase();
      var itype = tag === 'input' ? String(el.getAttribute('type') || 'text').toLowerCase() : tag;
      if (tag === 'input' && (itype === 'hidden' || SKIP_INPUT_TYPES.indexOf(itype) !== -1)) continue;
      // Custom upload widgets usually hide the real file input, so file inputs skip the visibility test.
      var yesno = itype === 'checkbox' && yesNoBox(el) !== null;
      if (isInIgnored(el) || isCaptcha(el) || isHelperInput(el, itype)) continue;
      if (itype !== 'file' && !isVisible(yesno ? yesNoBox(el) : el)) continue;

      var group = itype === 'radio' && el.getAttribute('name') ? { home: el.form || el.getRootNode(), name: 'r:' + el.getAttribute('name') }
        : itype === 'checkbox' && !yesno ? checkboxGroupKey(el, nodes) : null;
      if (group !== null) {
        var fkey = group.home;
        var gname = itype === 'checkbox' ? 'c:' + group.name : group.name;
        var byName = radioGroups.get(fkey);
        if (!byName) { byName = new Map(); radioGroups.set(fkey, byName); }
        var existing = byName.get(gname);
        if (existing) { existing.els.push(el); continue; }
        var rec = { els: [el], field: null, radio: true };
        byName.set(gname, rec);
        rec.id = 'jh-' + index++;
        out.push(rec);
        continue;
      }

      var one = { els: [el], field: null, radio: itype === 'radio', yesno: yesno, id: 'jh-' + index++ };
      out.push(one);
    }
    return out;
  }

  /** How many fields extractFields would return; touches no state. */
  function countFields(doc) {
    return collectFields(doc).length;
  }

  function siteFacts(el) {
    if (typeof factsOf !== 'function') return {};
    try { return factsOf(el, el.ownerDocument) || {}; } catch (e) { return {}; }
  }

  /** Some pages mark a question as required only with a class on its label ("_required_", "is-required"). */
  function markedRequired(el, forMap) {
    var labels = el.id && forMap.has(el.id) ? forMap.get(el.id) : [];
    var entry = el.closest('[class*="_fieldEntry"], [class*="field-entry"], [data-test-form-element]');
    if (entry) labels = labels.concat(Array.prototype.slice.call(entry.querySelectorAll('label')).slice(0, 1));
    return labels.some(function (l) { return /(^|[\s_-])required([\s_-]|$)/.test(typeof l.className === 'string' ? l.className : ''); });
  }

  var CONTACT_KINDS = ['first_name', 'last_name', 'full_name', 'email', 'phone', 'linkedin', 'github', 'portfolio',
    'location_city', 'location_state', 'location_country', 'postal', 'address'];
  var LINK_KINDS = ['linkedin', 'github', 'portfolio'];
  // Someone else's details: "Referrer's email", "Emergency contact phone", "Your manager's name".
  var OTHER_PERSON_RE = /\b(referr\w*|referral|references?|managers?|supervisors?|emergency|recruiters?|spouse|next of kin)\b/;
  var OTHER_NAME_RE = /\b(previous|former|maiden|middle|other)\b.*\bname/;
  // A question about the applicant, not a request for one contact detail.
  var ASKS_RE = /\b(describe|explain|tell us|why|how (many|much|often|did|do|would)|have you|do you|are you|did you|will you|would you|can you|could you|feel|comfortable|examples?|contributions?|intend|plan)\b/;
  var CONSENT_RE = /\b(consent\w*|i agree|agree to|acknowledge\w*|i understand|i have read|i certify|certify that|i confirm|confirm that|terms (and|of|&)|privacy|gdpr|data processing|opt in|contact me about|future (job )?opportunities|sms|text messages|whatsapp)\b/;

  /** "Able to work from our office / weekends" asks about arrangements, not about papers. */
  var SCHEDULE_RE = /\bable to work\b.*\b(office|on ?site|hybrid|remote|remotely|home|hours|shifts?|weekends?|days|evenings?|nights?|overtime)\b/;

  /** Words that leave a question about years of experience a general one. Anything else ("React", "managing") names a part of it. */
  var GENERAL_YEARS_RE = /\b(how|many|much|total|overall|number|years?|yrs|yoe|of|professional|work|working|relevant|related|industry|employment|full|part|time|paid|experience|exp|do|did|does|you|your|have|had|has|in|the|a|an|this|similar|same|field|role|position|job|what|is|are|s|please|enter|select|specify|indicate|required|optional|and|or|with|for|to|date|so|far|currently|at|least)\b/g;

  /**
   * Second look at a field, with its type, its options and the page in view. classify() reads only the words of a label and must
   * stay the same as the TypeScript side; this only ever makes a field safer (a detail is not filled into a question that merely
   * mentions it) or names a control classify() cannot see.
   */
  function refine(f, el, facts) {
    var label = normalizeLabel(f.label);
    var choice = f.type === 'radio' || f.type === 'checkbox' || f.type === 'yesno';
    function become(kind, confidence, reason) { f.kind = kind; f.confidence = confidence; f.reason = reason; }

    if (facts.eeo === true) { become('eeo', 'exact', 'eeo-section'); f.narrative = false; return; }
    if (choice && (CONSENT_RE.test(label) || (f.options || []).some(function (o) { return CONSENT_RE.test(normalizeLabel(o)); }))) f.consent = true;
    if (/\b(hispanic|latino|latina|latinx)\b/.test(label) && f.kind === 'unknown') { become('eeo', 'exact', 'eeo'); f.narrative = false; return; }
    // "Eligible to work", "work permit" and "visa" ask what work authorization asks. Shown to the person, never answered.
    if (f.kind === 'unknown' || f.kind === 'location_country') {
      if (/\b(eligible|permitted|entitled|allowed|able) to (legally )?work\b|\bwork (permit|visa|eligibility)\b/.test(label) && !(SCHEDULE_RE.test(label) && !/\b(eligible|permitted|entitled|legally|visa|permit)\b/.test(label))) { become('work_auth', 'ambiguous', 'work-eligibility'); f.narrative = false; return; }
    }
    if (f.kind === 'unknown' && /\bsponsor(ed|s|ing)?\b|\bvisa\b|\bimmigration\b/.test(label)) { become('sponsorship', 'ambiguous', 'visa-question'); f.narrative = false; return; }

    // The profile has one number, for everything; it is not how long someone has used one tool.
    if (f.kind === 'yoe' && label.replace(GENERAL_YEARS_RE, '').trim() !== '') { become('yoe', 'ambiguous', 'years-of-one-thing'); return; }
    if (facts.screening === true && (f.kind === 'work_auth' || f.kind === 'sponsorship')) { become(f.kind, 'ambiguous', 'screening-question'); return; }

    if (f.kind === 'phone' && /\b(country code|dial(ling|ing)? code|country phone)\b/.test(label)) { become('location_country', 'exact', 'phone-country'); return; }
    if (f.kind === 'phone' && /\b(device type|phone type|type of phone)\b/.test(label)) { become('unknown', 'none', 'phone-type-not-mapped'); return; }
    if (f.kind === 'address' && /\bline (2|two)\b|\b(apt|apartment|suite|unit)\b/.test(label)) { become('unknown', 'none', 'address-line-2'); return; }

    if (CONTACT_KINDS.indexOf(f.kind) !== -1) {
      // "LinkedIn" among the ways you heard about a job, or a phone-messages consent, is not a request for the detail itself.
      if (choice) { if (f.options) become('unknown', 'none', 'choice-not-contact'); return; }
      if (OTHER_PERSON_RE.test(label) || OTHER_NAME_RE.test(label)) { become('unknown', 'none', 'someone-else'); return; }
      var isLink = LINK_KINDS.indexOf(f.kind) !== -1;
      var linkAsked = isLink && /\b(url|link)\b/.test(label) && !/\b(examples?|contributions?)\b/.test(label);
      var plainAsk = /^(what is|what s|whats|please (enter|provide|share)|enter) (your|the)\b/.test(label);
      if (!linkAsked && !plainAsk && (ASKS_RE.test(label) || label.split(' ').length > 14) && f.type !== 'email') {
        become('unknown', 'none', 'question-mentions-' + f.reason);
        return;
      }
    }
    // A place search shows full names ("Edmonton, Alberta, Canada"), so a bare "Location" is not a guess there.
    if (f.type === 'combobox' && f.kind === 'location_city' && f.confidence === 'ambiguous') become('location_city', 'exact', 'place-search');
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
      // Declared here, but shared by every pass of the loop: they must be cleared for each field.
      var label = '';
      var options = undefined;
      if (r.yesno) type = 'yesno';
      else if (isPickList(first, type)) type = 'combobox';
      if (type === 'radio' || type === 'yesno' || (type === 'checkbox' && r.els.length > 1)) {
        label = radioGroupLabel(r.els, forMapOf(first));
        options = type === 'yesno' ? ['Yes', 'No'] : r.els.map(function (e) { return radioOptionLabel(e, forMapOf(e)); }).filter(Boolean);
      } else {
        label = resolveLabel(first, forMapOf(first));
        if (type === 'file') label = uploadLabel(first, label);
        if (t === 'select') options = selectOptions(first);
      }
      var facts = siteFacts(first);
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
        required: r.els.some(function (e) { return e.required === true || e.getAttribute('aria-required') === 'true'; }) || /[*✱]/.test(label)
          || facts.required === true || markedRequired(first, forMapOf(first)),
        kind: m.kind,
        confidence: m.confidence,
        reason: m.reason,
        narrative: isNarrative({ label: label, type: type, maxLength: maxLength }),
        filled: filled,
      };
      if (options !== undefined) field.options = options;
      if (maxLength !== undefined) field.maxLength = maxLength;
      refine(field, first, facts);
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
    preferred_name: 'preferredName', school: 'school', field_of_study: 'fieldOfStudy', graduation: 'graduationDate', gpa: 'gpa',
    current_employer: 'currentEmployer', current_title: 'currentTitle', how_heard: 'howHeard', legal_age: 'legalAge',
    office_days: 'officeDays', relocate: 'willingToRelocate', travel: 'willingToTravel', timezone: 'timezone',
    language: 'englishLevel', drivers_license: 'driversLicense', background_check: 'backgroundCheck',
  };

  /** The profile's phone without a leading +1 country code, which is the only prefix stripped. */
  function nationalPhone(value) {
    return value.replace(/^\+1(?=[\s.\-(\d])[\s.\-]*/, '');
  }
  var KNOCKOUT_KINDS = ['work_auth', 'sponsorship', 'yoe', 'degree', 'salary', 'work_mode', 'relocate', 'background_check'];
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

  // Canada and US region names with their two-letter codes, so a dropdown that lists "AB" or "Alberta (AB)" still matches.
  var REGION_CODES = {
    'alberta': 'ab', 'british columbia': 'bc', 'manitoba': 'mb', 'new brunswick': 'nb', 'newfoundland and labrador': 'nl',
    'nova scotia': 'ns', 'northwest territories': 'nt', 'nunavut': 'nu', 'ontario': 'on', 'prince edward island': 'pe',
    'quebec': 'qc', 'saskatchewan': 'sk', 'yukon': 'yt',
    'alabama': 'al', 'alaska': 'ak', 'arizona': 'az', 'arkansas': 'ar', 'california': 'ca', 'colorado': 'co', 'connecticut': 'ct',
    'delaware': 'de', 'district of columbia': 'dc', 'florida': 'fl', 'georgia': 'ga', 'hawaii': 'hi', 'idaho': 'id', 'illinois': 'il',
    'indiana': 'in', 'iowa': 'ia', 'kansas': 'ks', 'kentucky': 'ky', 'louisiana': 'la', 'maine': 'me', 'maryland': 'md',
    'massachusetts': 'ma', 'michigan': 'mi', 'minnesota': 'mn', 'mississippi': 'ms', 'missouri': 'mo', 'montana': 'mt',
    'nebraska': 'ne', 'nevada': 'nv', 'new hampshire': 'nh', 'new jersey': 'nj', 'new mexico': 'nm', 'new york': 'ny',
    'north carolina': 'nc', 'north dakota': 'nd', 'ohio': 'oh', 'oklahoma': 'ok', 'oregon': 'or', 'pennsylvania': 'pa',
    'rhode island': 'ri', 'south carolina': 'sc', 'south dakota': 'sd', 'tennessee': 'tn', 'texas': 'tx', 'utah': 'ut',
    'vermont': 'vt', 'virginia': 'va', 'washington': 'wa', 'west virginia': 'wv', 'wisconsin': 'wi', 'wyoming': 'wy',
  };

  /** Does this option text name the wanted region, by name or code, possibly with a prefix or a bracketed code? */
  function regionOptionMatches(optionText, target) {
    var t = normalizeLabel(optionText);
    if (t === target) return true;
    var code = REGION_CODES[target];
    if (code === undefined) return false;
    if (t === code) return true;
    // "Alberta (AB)", "AB - Alberta", "CA-AB", "Canada - Alberta": drop country words, then name and/or code must remain.
    var rest = t.split(/[\s/-]+/).filter(function (w) { return w !== '' && ['ca', 'us', 'usa', 'canada', 'united', 'states'].indexOf(w) === -1; }).join(' ');
    return rest === target || rest === code || rest === target + ' ' + code || rest === code + ' ' + target;
  }

  // Three-letter codes place searches print ("Edmonton, AB, CAN").
  var COUNTRY_CODES = { can: 'canada', usa: 'us', gbr: 'uk', aus: 'australia', deu: 'germany', ind: 'india', fra: 'france', irl: 'ireland', nld: 'netherlands', nzl: 'new zealand' };

  function sameCountry(text, country) {
    var t = canonCountry(countryText(text));
    var want = canonCountry(country);
    return want !== '' && (t === want || COUNTRY_CODES[t] === want);
  }

  /** A country name without the dial code pages add to it: "Canada (+1)", "Canada +1", "+1 Canada" -> "Canada". */
  function countryText(text) {
    return String(text || '').replace(/\(?\+\s?\d[\d\s-]*\)?/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function fillSelect(el, wanted, region, country) {
    var target = normalizeLabel(wanted);
    if (target === '') return 'no matching option';
    var hit = -1;
    for (var i = 0; i < el.options.length; i++) {
      var o = el.options[i];
      if (o.value === '' && cleanText(o.textContent) === '') continue;
      var same = normalizeLabel(o.textContent) === target || (region === true && regionOptionMatches(o.textContent, target))
        || (country === true && sameCountry(o.textContent, wanted));
      if (!same) continue;
      if (hit !== -1) return 'ambiguous options';
      hit = i;
    }
    if (hit === -1) return 'no matching option';
    setNative(el, el.options[hit].value);
    if (el.selectedIndex !== hit) el.selectedIndex = hit;
    announce(el);
    return '';
  }


  /** Picks the one option that starts with the answer ("Yes, I am authorized"), for yes/no lists worded longer than yes or no. */
  function fillSelectStarting(el, wanted) {
    var target = normalizeLabel(wanted);
    var hits = [];
    for (var i = 0; i < el.options.length; i++) if (normalizeLabel(el.options[i].textContent).indexOf(target + ' ') === 0) hits.push(i);
    if (hits.length !== 1) return hits.length === 0 ? 'no matching option' : 'ambiguous options';
    setNative(el, el.options[hits[0]].value);
    if (el.selectedIndex !== hits[0]) el.selectedIndex = hits[0];
    announce(el);
    return '';
  }

  // ---------------------------------------------------------------- status and EEO answers
  // Citizenship, clearance and the voluntary self-identification questions are answered from the Apply Profile
  // only, and only when the profile holds an answer. A box that cannot be matched to one option stays blank.

  var SELF_ID_COUNTRIES = /\b(united states of america|united states|usa|u s a|u s|america|canada|canadian|american|british|united kingdom|uk|european union|eu|australia|germany|india|mexico|france|ireland|new zealand)\b/;
  var DECLINE_RE = /\b(wish|prefer|decline|choose not|rather not|disclose|specify|answer|not to (say|identify))\b/;
  var NEGATIVE_RE = /^(no\b|none\b|i am not\b|i m not\b|i do not\b|i don t\b|i dont\b|not a\b|not\b|n a\b|cisgender\b)/;

  function optionTexts(el) {
    var out = [];
    for (var i = 0; i < el.options.length; i++) {
      var o = el.options[i];
      if (o.value === '' && cleanText(o.textContent) === '') continue;
      out.push({ index: i, text: normalizeLabel(o.textContent) });
    }
    return out;
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /** Which profile answer a status-screen or EEO question wants, with whether the answer is a yes/no about a country. */
  function sensitiveSpec(label, profile) {
    var l = normalizeLabel(label);
    var p = profile || {};
    if (/\bsecurity clearance\b|\bclearance\b/.test(l)) return { key: 'securityClearance', value: p.securityClearance, mode: 'status' };
    if (/\b(u s person|u s s person|itar|export control\w*)\b/.test(l)) {
      var cz = canonCountry(p.citizenship || '');
      if (cz === '') return { key: 'citizenship', value: '', mode: 'yesno' };
      return { key: 'citizenship', value: cz === 'us' ? 'Yes' : 'No', mode: 'yesno' };
    }
    if (/\b(citizen\w*|nationality)\b/.test(l)) {
      var named = SELF_ID_COUNTRIES.exec(l);
      if (/\bpermanent\b|\bresident\b/.test(l)) {
        // "Citizen or permanent resident of X": a citizen of X satisfies it; anything else is the user's to answer.
        var home = canonCountry(p.citizenship || '');
        if (named && home !== '' && canonCountry(named[1]) === home) return { key: 'citizenship', value: 'Yes', mode: 'yesno' };
        return null;
      }
      if (named && /^(are you|do you|is your|have you|were you)\b/.test(l)) {
        // "Are you a citizen of Canada?" is a yes/no that follows from the profile's citizenship.
        var mine = canonCountry(p.citizenship || '');
        if (mine === '') return { key: 'citizenship', value: '', mode: 'yesno' };
        return { key: 'citizenship', value: canonCountry(named[1]) === mine ? 'Yes' : 'No', mode: 'yesno' };
      }
      if (/\bnationality\b/.test(l)) return { key: 'nationality', value: p.nationality || p.citizenship, alt: p.citizenship, mode: 'country' };
      return { key: 'citizenship', value: p.citizenship, alt: p.nationality, mode: 'country' };
    }
    if (/\b(permanent resident|permanent basis|green card holder)\b/.test(l)) return null;
    if (/\bsexual orientation\b/.test(l)) return { key: 'sexualOrientation', value: p.sexualOrientation, mode: 'orientation' };
    if (/\btransgender\b|\btrans\b/.test(l)) return { key: 'transgender', value: p.transgender, mode: 'negative' };
    if (/\blgbtq\w*\b/.test(l)) return { key: 'transgender', value: p.transgender, mode: 'negative' };
    if (/\bveteran\b/.test(l)) return { key: 'veteran', value: p.veteran, mode: 'negative' };
    if (/\bdisabilit\w*\b/.test(l)) return { key: 'disability', value: p.disability, mode: 'negative' };
    if (/\bpronouns?\b/.test(l)) return { key: 'pronouns', value: p.pronouns, mode: 'pronouns' };
    if (/\b(race|ethnic\w*)\b/.test(l)) return { key: 'race', value: p.race, mode: 'race' };
    if (/\bgender\b|\bsex\b/.test(l)) return { key: 'gender', value: p.gender, mode: 'gender' };
    return null;
  }

  /** Ordered tests an option's normalised text must pass for this spec; the first test with a hit wins. */
  function sensitiveTests(spec, value) {
    var v = normalizeLabel(value);
    var exact = function (t) { return t === v; };
    var tests = [];
    var yes = /^(yes|true|y)\b/.test(v);
    var no = /^(no|none|false|n|not|never|cisgender|negative)\b/.test(v);
    if (spec.mode === 'yesno') {
      tests.push(function (t) { return t === (yes ? 'yes' : 'no'); });
      tests.push(function (t) { return yes ? /^yes\b/.test(t) : /^no\b/.test(t); });
      return tests;
    }
    if (spec.mode === 'negative' || (spec.mode === 'status' && no)) {
      if (yes) { tests.push(function (t) { return t === 'yes'; }); tests.push(function (t) { return /^yes\b/.test(t) && !DECLINE_RE.test(t); }); return tests; }
      if (no) {
        tests.push(function (t) { return t === 'no'; });
        tests.push(function (t) { return t === 'none'; });
        tests.push(function (t) { return NEGATIVE_RE.test(t) && !DECLINE_RE.test(t); });
        tests.push(function (t) { return /\b(no|not|do not|don t)\b.*\b(veteran|disabilit\w*|transgender|clearance)\b/.test(t) && !DECLINE_RE.test(t); });
        return tests;
      }
    }
    if (spec.mode === 'gender') {
      if (/^(male|man|m)$/.test(v)) { tests.push(function (t) { return t === 'male' || t === 'man'; }); tests.push(function (t) { return /^(male|man)\b/.test(t); }); return tests; }
      if (/^(female|woman|f)$/.test(v)) { tests.push(function (t) { return t === 'female' || t === 'woman'; }); tests.push(function (t) { return /^(female|woman)\b/.test(t); }); return tests; }
    }
    if (spec.mode === 'race' && /\b(black|african)\b/.test(v)) {
      tests.push(function (t) { return /\bafrican canadian\b/.test(t); });
      tests.push(function (t) { return /\bblack\b/.test(t) && /\bafrican\b/.test(t); });
      tests.push(function (t) { return /\bafrican american\b/.test(t); });
      tests.push(function (t) { return /^black\b/.test(t); });
      return tests;
    }
    if (spec.mode === 'orientation' && /\b(straight|heterosexual)\b/.test(v)) {
      tests.push(function (t) { return /^(straight|heterosexual)\b/.test(t); });
      tests.push(function (t) { return /\b(straight|heterosexual)\b/.test(t) && !/\b(not|non)\b/.test(t); });
      return tests;
    }
    if (spec.mode === 'pronouns' && /\bhe\b/.test(v)) {
      tests.push(function (t) { return /^he\b.*\bhim\b/.test(t) || t === 'he'; });
      tests.push(function (t) { return /\bhe\b/.test(t) && /\bhim\b/.test(t); });
      return tests;
    }
    tests.push(exact);
    if (spec.mode === 'country' || spec.mode === 'status') {
      var w = new RegExp('(^| )' + escapeRe(v) + '( |$)');
      tests.push(function (t) { return w.test(t); });
    }
    return tests;
  }

  /** Fill a select from the first of the wanted values that matches exactly one option. Returns '' or the reason. */
  function fillSensitiveSelect(el, spec, values) {
    var options = optionTexts(el);
    var reason = 'no matching option';
    for (var vi = 0; vi < values.length; vi++) {
      var tests = sensitiveTests(spec, values[vi]);
      for (var ti = 0; ti < tests.length; ti++) {
        var hits = options.filter(function (o) { return tests[ti](o.text); });
        if (hits.length === 0) continue;
        if (hits.length > 1) { reason = 'ambiguous options'; break; }
        setNative(el, el.options[hits[0].index].value);
        if (el.selectedIndex !== hits[0].index) el.selectedIndex = hits[0].index;
        announce(el);
        return '';
      }
    }
    return reason;
  }

  function sensitiveText(spec, value) {
    // Free-text boxes get the answer exactly as the profile holds it; yes/no answers are not typed into text.
    return spec.mode === 'yesno' ? '' : String(value).trim();
  }

  /** One status-screen or EEO field: filled from the profile when it holds an answer, otherwise left for the user. */
  function fillSensitive(el, f, p, id, kind, note) {
    var spec = sensitiveSpec(f.label, p);
    var value = spec && typeof spec.value === 'string' ? spec.value.trim() : '';
    if (!spec || value === '') { note(id, kind, 'flagged', 'left blank for you'); return; }
    if (f.type === 'checkbox' || f.type === 'radio') { note(id, kind, 'flagged', 'checkbox or radio is never set automatically'); return; }
    if (f.filled) { note(id, kind, 'skipped', 'already filled'); return; }
    if (!el.isConnected || isCaptcha(el) || isInIgnored(el)) { note(id, kind, 'skipped', 'not fillable'); return; }
    if (el.disabled || el.readOnly) { note(id, kind, 'skipped', 'disabled or read-only'); return; }
    if (f.type === 'select') {
      var values = [value];
      if (spec.alt && String(spec.alt).trim() !== '' && spec.alt !== value) values.push(String(spec.alt).trim());
      var problem = fillSensitiveSelect(el, spec, values);
      if (problem) { note(id, kind, 'flagged', problem); return; }
      note(id, kind, 'filled', kind === 'status_screen' ? 'knockout-check' : 'self-identification');
      return;
    }
    if (TEXT_TYPES.indexOf(f.type) === -1) { note(id, kind, 'flagged', 'unsupported field type'); return; }
    var text = sensitiveText(spec, value);
    if (text === '') { note(id, kind, 'flagged', 'left blank for you'); return; }
    if (el.maxLength > 0 && text.length > el.maxLength) { note(id, kind, 'flagged', 'longer than the field allows'); return; }
    setNative(el, text);
    if (String(el.value) !== text) { setNative(el, ''); note(id, kind, 'flagged', 'field rejected the value'); return; }
    announce(el);
    note(id, kind, 'filled', kind === 'status_screen' ? 'knockout-check' : 'self-identification');
  }

  // ---------------------------------------------------------------- posted salary

  var SAL_CUR = '(?:(?:CAD|CA|C|USD|US|AUD|AU|A)\\s?)?[$\u20ac\u00a3]';
  var SAL_AMT = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
  var SAL_CONTEXT = /\b(salary|compensation|pay|base|range|ote|annual|annually|per year|a year|yearly|yr)\b/i;
  var SAL_SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, FORM: 1, LABEL: 1, LEGEND: 1, SELECT: 1, OPTION: 1, TEXTAREA: 1, TEMPLATE: 1 };
  var SAL_REGION = { canada: /\b(canada|canadian|cad)\b|\bca\$|\bc\$/i, us: /\b(united states|usa|usd)\b|\bus\$/i, uk: /\b(united kingdom|uk|gbp)\b|\u00a3/i };

  /** The visible text of the posting: everything outside forms, dialogs and scripts, so the form's own hints never read as a range. */
  function postingText(doc) {
    if (!doc || !doc.body || typeof doc.createTreeWalker !== 'function') return '';
    var out = [];
    var size = 0;
    var walker = doc.createTreeWalker(doc.body, 4 | 1, {
      acceptNode: function (n) {
        if (n.nodeType === 1) {
          if (SAL_SKIP_TAGS[n.tagName] || n.getAttribute('role') === 'dialog' || n.getAttribute('aria-hidden') === 'true') return 2;
          return 3;
        }
        return 1;
      }
    });
    var node = walker.nextNode();
    while (node && size < 400000) {
      if (node.nodeType === 3) { out.push(node.nodeValue); size += node.nodeValue.length; }
      node = walker.nextNode();
    }
    return out.join(' ').replace(/\s+/g, ' ');
  }

  function salaryNumber(digits, k) {
    var n = parseFloat(digits.replace(/,/g, ''));
    return k ? n * 1000 : n;
  }

  function money(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /**
   * The yearly pay range the posting itself states ("$120,000 - $150,000", "$60K-$80K CAD"), shaped as "$120,000 - $150,000 CAD".
   * Numbers-only boxes get the middle of the range. '' when the page states none, or states several that cannot be told apart.
   */
  function postedSalary(doc, numeric, country) {
    var text = postingText(doc);
    if (text === '') return '';
    var re = new RegExp('(' + SAL_CUR + ')\\s?(' + SAL_AMT + ')\\s?([kK])?(?!\\w)\\s*(?:-|\u2013|\u2014|to)\\s*(?:' + SAL_CUR + ')?\\s?(' + SAL_AMT + ')\\s?([kK])?(?!\\w)', 'g');
    var region = SAL_REGION[canonCountry(country || '')];
    var found = [];
    var prevEnd = 0;
    var m;
    while ((m = re.exec(text)) !== null) {
      var before = prevEnd;
      prevEnd = m.index + m[0].length;
      var kHigh = m[5] !== undefined;
      var lo = salaryNumber(m[2], m[3] !== undefined || (kHigh && parseFloat(m[2]) < 1000));
      var hi = salaryNumber(m[4], kHigh);
      if (!(lo >= 20000 && hi <= 2000000 && lo < hi && hi <= lo * 3)) continue;
      var around = text.slice(Math.max(before, m.index - 140), m.index + m[0].length + 60);
      if (!SAL_CONTEXT.test(around)) continue;
      // Which country a range belongs to is said just before it or right after it, never in the next range's label.
      var label = text.slice(Math.max(before, m.index - 60), m.index + m[0].length + 12);
      var code = /\b(CAD|USD|EUR|GBP|AUD)\b/.exec(text.slice(Math.max(0, m.index - 12), m.index + m[0].length + 12));
      var sym = (m[1].match(/[$\u20ac\u00a3]/) || ['$'])[0];
      found.push({ lo: lo, hi: hi, sym: sym, code: code ? code[1] : '', tagged: region !== undefined && region.test(label) });
    }
    if (found.length === 0) return '';
    var pick = null;
    for (var i = 0; i < found.length && pick === null; i++) if (found[i].tagged) pick = found[i];
    if (pick === null) {
      var first = found[0];
      var same = found.every(function (x) { return x.lo === first.lo && x.hi === first.hi; });
      if (!same) return '';
      pick = first;
    }
    if (numeric) return String(Math.round((pick.lo + pick.hi) / 2000) * 1000);
    return pick.sym + money(pick.lo) + ' - ' + pick.sym + money(pick.hi) + (pick.code !== '' ? ' ' + pick.code : '');
  }

  /** The profile value for a field, shaped the way the field asks for it. '' when the profile has none. */
  function profileValue(f, p) {
    var pkey = PROFILE_KEY[f.kind];
    if (f.kind === 'salary' && /\brange\b/.test(normalizeLabel(f.label)) && typeof p.salaryRange === 'string' && p.salaryRange.trim() !== '') pkey = 'salaryRange';
    var raw = p[pkey];
    var value = typeof raw === 'string' ? raw.trim() : (typeof raw === 'number' ? String(raw) : '');
    // Forms that ask for a phone number have their own country box, so the +1 is left out.
    if (f.kind === 'phone') value = nationalPhone(value);
    // "City, State" wants both, in one box.
    if (f.kind === 'location_city' && f.type !== 'combobox' && value !== '' && /\b(state|province|region)\b/.test(normalizeLabel(f.label)) && typeof p.state === 'string' && p.state.trim() !== '') {
      value += ', ' + p.state.trim();
    }
    return value;
  }

  /** LinkedIn marks boxes that take only a number in their id; others say so with the input's own type or mode. */
  function numbersOnly(el) {
    return el.type === 'number' || /^(numeric|decimal)$/.test(String(el.getAttribute('inputmode') || '')) || /-numeric$/.test(el.id || '');
  }

  /** One plain number out of a profile answer ("$65,000 CAD" -> 65000), or '' when it is a range or has none. */
  function plainNumber(value) {
    var found = value.replace(/(\d)[,\s](?=\d{3}\b)/g, '$1').match(/\d+(\.\d+)?/g) || [];
    return found.length === 1 && !/\d\s*k\b/i.test(value) ? found[0] : '';
  }

  /**
   * What to do with one field, decided from what the engine itself read. Every way of filling goes through this, so a rule about
   * what is left alone holds for text boxes, dropdowns and pick lists alike. Returns { value } or { outcome, reason }.
   */
  function decide(f, el, p) {
    var kind = f.kind;
    if (kind === 'status_screen' || kind === 'eeo') return { outcome: 'flagged', reason: 'left blank for you' };
    if (f.consent) return { outcome: 'flagged', reason: 'consent is yours to give' };
    // The standing answer to "authorized to work" and "need sponsorship" is the profile's, even when the wording is loose.
    var auth = (kind === 'work_auth' || kind === 'sponsorship') && (kind === 'work_auth' || /\bsponsor/.test(normalizeLabel(f.label)));
    if (f.confidence === 'ambiguous' && !auth) return { outcome: 'flagged', reason: 'ambiguous label' };
    if (f.narrative || kind === 'cover_letter_text') return { outcome: 'skipped', reason: 'drafted separately' };
    if (kind === 'resume_file' || kind === 'cover_letter_file') return { outcome: 'skipped', reason: 'use attach' };
    if ((f.confidence !== 'exact' && !auth) || PROFILE_KEY[kind] === undefined) return { outcome: 'skipped', reason: 'no rule' };
    // The profile's work authorization answer is about its own country, never another one.
    if ((kind === 'work_auth' || kind === 'sponsorship') && namesOtherCountry(f.label, p.country)) {
      return { outcome: 'flagged', reason: 'question names a different country than your profile' };
    }
    if (f.type === 'checkbox' || f.type === 'radio' || f.type === 'yesno') return { outcome: 'flagged', reason: 'checkbox or radio is never set automatically' };
    if (f.filled) return { outcome: 'skipped', reason: 'already filled' };
    if (!el.isConnected || isCaptcha(el) || isInIgnored(el)) return { outcome: 'skipped', reason: 'not fillable' };
    // A pick list may be read-only to typing and still open on a press.
    if (el.disabled || (el.readOnly && f.type !== 'combobox')) return { outcome: 'skipped', reason: 'disabled or read-only' };
    if (f.type !== 'select' && f.type !== 'combobox' && TEXT_TYPES.indexOf(f.type) === -1) return { outcome: 'flagged', reason: 'unsupported field type' };
    // A GPA is typed only when the form insists on it.
    if (kind === 'gpa' && f.required !== true) return { outcome: 'skipped', reason: 'optional, left blank' };
    var value = profileValue(f, p);
    // A salary the posting states beats the standing figure; with none stated the profile's is used.
    if (kind === 'salary') {
      var posted = postedSalary(el.ownerDocument, numbersOnly(el), p.country);
      if (posted !== '') value = posted;
    }
    // A yes/no list cannot take "Yes, Canadian citizen": it gets the yes or no the profile means.
    if (auth && (f.type === 'select' || f.type === 'combobox' || value === '')) value = authAnswer(kind, p);
    if (value === '') return { outcome: 'flagged', reason: 'no profile value' };
    return { value: value };
  }

  /** Yes or No for "authorized to work" and "need sponsorship": what the profile says, and Yes and No when it says nothing. */
  function authAnswer(kind, p) {
    var raw = String(kind === 'work_auth' ? p.workAuthorization || '' : p.sponsorship || '').trim().toLowerCase();
    if (kind === 'work_auth') return /^(no|not)\b/.test(raw) ? 'No' : 'Yes';
    return /^(yes|require|need)/.test(raw) ? 'Yes' : 'No';
  }

  /** Presses the Yes or No of a radio group. Returns '' or the reason it was left. */
  function fillAuthRadio(entry, answer) {
    var want = normalizeLabel(answer);
    var hit = -1;
    var count = 0;
    for (var i = 0; i < entry.els.length; i++) {
      var lab = normalizeLabel(radioOptionLabel(entry.els[i], labelsForIndex(entry.els[i].getRootNode())));
      if (lab === want || lab.indexOf(want + ' ') === 0) { hit = i; count += 1; }
    }
    if (count !== 1) return 'no single ' + answer + ' option';
    var box = entry.els[hit];
    if (box.disabled || !box.isConnected) return 'not fillable';
    pressControl(box);
    return box.checked === true ? '' : 'the page did not take ' + answer;
  }

  function tally() {
    return { filled: 0, flagged: 0, skipped: 0, details: [] };
  }

  function record(result, fieldId, kind, outcome, reason) {
    result[outcome] += 1;
    var d = { fieldId: fieldId, kind: kind, outcome: outcome };
    if (reason) d.reason = reason;
    result.details.push(d);
  }

  function fillDeterministic(doc, fields, profile) {
    var p = profile || {};
    var result = tally();
    function note(fieldId, kind, outcome, reason) { record(result, fieldId, kind, outcome, reason); }

    for (var i = 0; i < fields.length; i++) {
      var id = fields[i] && fields[i].fieldId;
      var entry = registry.get(id);
      if (!entry) { note(String(id), 'unknown', 'skipped', 'unknown field'); continue; }
      var f = entry.field;
      var el = entry.els[0];
      var kind = f.kind;
      // Status screens and EEO come from the profile; a pick list for them is left to the user.
      if (kind === 'status_screen' || kind === 'eeo') {
        if (f.type === 'combobox') note(id, kind, 'flagged', 'left blank for you');
        else fillSensitive(el, f, p, id, kind, note);
        continue;
      }
      if (f.type === 'radio' && (kind === 'work_auth' || kind === 'sponsorship') && !f.filled && !namesOtherCountry(f.label, p.country)) {
        var why = fillAuthRadio(entry, authAnswer(kind, p));
        note(id, kind, why === '' ? 'filled' : 'flagged', why === '' ? 'knockout-check' : why);
        continue;
      }
      var plan = decide(f, el, p);
      if (plan.outcome) { note(id, kind, plan.outcome, plan.reason); continue; }
      // Pick lists need the page to draw its options, so fillPicklists does them after this.
      if (f.type === 'combobox') { note(id, kind, 'skipped', 'pick list'); continue; }
      var value = plan.value;

      var knock = KNOCKOUT_KINDS.indexOf(kind) !== -1;
      if (f.type === 'select') {
        var problem = fillSelect(el, value, kind === 'location_state', kind === 'location_country');
        if (problem && (kind === 'work_auth' || kind === 'sponsorship')) problem = fillSelectStarting(el, value);
        if (problem) { note(id, kind, 'flagged', problem); continue; }
        note(id, kind, 'filled', knock ? 'knockout-check' : undefined);
        continue;
      }
      if ((kind === 'salary' || kind === 'yoe') && numbersOnly(el)) {
        value = plainNumber(value);
        if (value === '') { note(id, kind, 'flagged', 'wants one number; your profile has "' + plan.value + '"'); continue; }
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

  // ---------------------------------------------------------------- pick lists (filling)

  var LIST_WAIT_MS = 5000;

  /** The options the page has drawn for this pick list, and only this one: never another open list's. */
  function listOptions(el) {
    var doc = el.ownerDocument;
    var root = typeof el.getRootNode === 'function' ? el.getRootNode() : doc;
    var ids = ((el.getAttribute('aria-controls') || '') + ' ' + (el.getAttribute('aria-owns') || '')).split(/\s+/).filter(Boolean);
    for (var i = 0; i < ids.length; i++) {
      var list = (typeof root.getElementById === 'function' ? root.getElementById(ids[i]) : null) || doc.getElementById(ids[i]);
      if (list) return shownOptions(list);
    }
    var field = el.closest('.application-field');
    var lever = field ? field.querySelector('.dropdown-results') : null;
    if (lever) return Array.prototype.slice.call(lever.children).filter(isVisible);
    var shell = el.closest('.select-shell, [class*="-container"]');
    var near = shell ? shownOptions(shell) : [];
    if (near.length > 0) return near;
    var inside = componentOptions(el);
    if (inside.length > 0) return inside;
    // A list drawn elsewhere on the page counts only while this input says its own list is open.
    return el.getAttribute('aria-expanded') === 'true' ? shownOptions(root) : [];
  }

  /** An option's words: its own text, or for a web component's option (SmartRecruiters) the text its shadow host was given. */
  function optionText(o) {
    var n = o;
    for (var i = 0; i < 6 && n; i++) {
      if (cleanText(n.textContent) !== '') return String(n.textContent);
      var root = typeof n.getRootNode === 'function' ? n.getRootNode() : null;
      n = root && root.host ? root.host : null;
    }
    return '';
  }

  function deepOptions(scope, acc, depth) {
    Array.prototype.forEach.call(scope.querySelectorAll('*'), function (n) {
      var role = n.getAttribute('role');
      if (role === 'option' || /select__option/.test(String(n.getAttribute('class') || ''))) acc.push(n);
      if (n.shadowRoot && depth < MAX_SHADOW_DEPTH) deepOptions(n.shadowRoot, acc, depth + 1);
    });
    return acc;
  }

  function shownOptions(scope) {
    return deepOptions(scope, [], 0).filter(function (o) {
      return o.getAttribute('aria-disabled') !== 'true' && o.closest('.iti') === null && isVisible(o) && normalizeLabel(optionText(o)) !== '';
    });
  }

  /** The options a web-component dropdown drew inside the custom element around the input, nearest first. */
  function componentOptions(el) {
    var seen = 0;
    for (var n = parentOf(el); n && seen < 6; n = parentOf(n)) {
      if (String(n.tagName).indexOf('-') === -1) continue;
      seen += 1;
      var hits = shownOptions(n);
      if (hits.length === 0 && n.shadowRoot) hits = shownOptions(n.shadowRoot);
      if (hits.length > 0) return hits;
    }
    return [];
  }

  /**
   * The drawn place that is the profile's own: the first part must be the city, and the rest must name the state or the country, so
   * "Edmonton, Kentucky" is never taken for Edmonton, Alberta. A bare city counts only when it is the one place offered.
   */
  function findPlace(opts, p) {
    var city = normalizeLabel(p.city);
    var state = normalizeLabel(p.state);
    var country = String(p.country || '');
    if (city === '') return null;
    var best = null;
    var bestScore = 0;
    var bare = [];
    opts.forEach(function (o) {
      var parts = String(optionText(o)).split(/[,·|\n]+/).map(normalizeLabel).filter(Boolean);
      if (parts[0] !== city) return;
      var rest = parts.slice(1);
      if (rest.length === 0) { bare.push(o); return; }
      var hasCountry = country !== '' && rest.some(function (x) { return sameCountry(x, country); });
      var hasState = state !== '' && rest.some(function (x) { return regionOptionMatches(x, state); });
      // A second part that is neither the state nor the country is some other place with the same name.
      if (!hasState && !hasCountry) return;
      // A full "city, state, country" has to agree on both.
      if (rest.length > 1 && ((country !== '' && !hasCountry) || (state !== '' && !hasState))) return;
      var score = (hasState ? 2 : 0) + (hasCountry ? 1 : 0);
      if (score > bestScore) { best = o; bestScore = score; }
    });
    return best !== null ? best : bare.length === 1 && opts.length === 1 ? bare[0] : null;
  }

  /** The option that stands for a profile answer, or null. Every rule needs a real match; the nearest wrong one is never taken. */
  function findListOption(kind, opts, value, p) {
    function one(test) {
      var hits = opts.filter(function (o) { return test(cleanText(optionText(o))); });
      return hits.length === 1 ? hits[0] : null;
    }
    var want = normalizeLabel(value);
    if (kind === 'location_city') return findPlace(opts, p);
    if (kind === 'location_country') return one(function (t) { return sameCountry(t, value); });
    if (kind === 'location_state') return one(function (t) { return regionOptionMatches(t.split(',')[0], want); });
    var exact = one(function (t) { return normalizeLabel(t) === want; });
    if (exact) return exact;
    if (kind === 'work_auth' || kind === 'sponsorship') return one(function (t) { return normalizeLabel(t).indexOf(want + ' ') === 0; });
    if (kind === 'degree') {
      var level = degreeLevel(value);
      return level === '' ? null : one(function (t) { return degreeLevel(t) === level; });
    }
    return null;
  }

  /** What to type to make a page search for a value: the short form first, since a search may not know the long one. */
  function searchTexts(kind, value, p) {
    if (kind === 'location_city') return [p.city, p.city + ', ' + (p.state || p.country || '')];
    if (kind === 'degree') return [''];
    return [value];
  }

  function pollFor(win, ms, look) {
    var tries = Math.max(1, Math.ceil(ms / 100));
    function again() {
      var hit = look();
      if (hit) return Promise.resolve(hit);
      if (tries-- <= 0) return Promise.resolve(null);
      return delay(win, 100).then(again);
    }
    return again();
  }

  /** Empties the search text and leaves the box, so a list that had no match closes and nothing half-typed stays. No keys are sent: Escape would close a dialog. */
  function abandonList(el) {
    if (!el.isConnected) return;
    if (!el.readOnly && String(el.value) !== '') { setNative(el, ''); fire(el, 'input', true); }
    fire(el, 'change', true);
    if (el.ownerDocument.activeElement === el && typeof el.blur === 'function') el.blur();
    else { fire(el, 'blur', false); fire(el, 'focusout', true); }
  }

  /**
   * Picks an option from a pick list the way a person does: press the box, read what the page draws, type to search if it is not
   * there yet, press the match, then check the page shows it. `find` gets the drawn options and returns the match or null.
   * Resolves to '' or why not.
   */
  function pickListValue(el, texts, find, fixed) {
    var win = el.ownerDocument.defaultView;
    if (!el.isConnected || el.disabled || isCaptcha(el) || isInIgnored(el)) return Promise.resolve('not fillable');
    var box = reactSelectBox(el);
    var before = pickedText(el);
    if (typeof el.focus === 'function') el.focus();
    var drawn = listOptions(el).length > 0;
    if (!drawn) pressControl(box || el);
    function matched() { return find(listOptions(el)); }
    function search(i) {
      if (i >= texts.length || el.readOnly) return Promise.resolve(null);
      if (!texts[i]) return search(i + 1);
      // One key around the whole text: Lever's search starts on a keydown, others on the input event.
      var key = { key: texts[i].slice(-1), bubbles: true, cancelable: true };
      el.dispatchEvent(new win.KeyboardEvent('keydown', key));
      setNative(el, texts[i]);
      el.dispatchEvent(new win.InputEvent('input', { data: texts[i], inputType: 'insertText', bubbles: true }));
      el.dispatchEvent(new win.KeyboardEvent('keyup', key));
      return pollFor(win, LIST_WAIT_MS, matched).then(function (hit) { return hit || search(i + 1); });
    }
    // A fixed list is drawn on the press; a search draws nothing until something is typed.
    return pollFor(win, 500, matched).then(function (hit) {
      // A yes/no or a short list is all there: typing the answer into it would only hide the options.
      return hit || (fixed === true && listOptions(el).length > 0 ? null : search(0));
    }).then(function (hit) {
      if (!hit) {
        var n = listOptions(el).length;
        abandonList(el);
        return n > 0 ? 'none of the ' + n + ' options matches' : 'the page offered no options';
      }
      var text = cleanText(optionText(hit));
      if (typeof hit.scrollIntoView === 'function') hit.scrollIntoView({ block: 'nearest' });
      pressControl(hit);
      return pollFor(win, 1500, function () {
        // The page may have redrawn the box, so an input that is gone counts as taken only by the next scan.
        var now = pickedText(el);
        return !el.isConnected || (now !== '' && now !== before && listOptions(el).length === 0) ? true : null;
      }).then(function (ok) {
        if (ok || pickedText(el) === text) return '';
        abandonList(el);
        return 'the page did not take "' + text.slice(0, 60) + '"';
      });
    });
  }

  /** Fills the page's pick lists from the profile, one at a time, top to bottom. Resolves to the same shape fillDeterministic returns. */
  function fillPicklists(doc, profile) {
    var p = profile || {};
    var result = tally();
    var todo = [];
    extractFields(doc);
    var blocks = resumeBlocks();
    registry.forEach(function (entry) {
      var f = entry.field;
      if (f.type !== 'combobox') return;
      // School, degree and discipline of an education entry come from the resume, not from here.
      if (f.kind === 'degree' && blocks.some(function (b) { return b.section === 'education' && b.roles.school !== undefined && b.roles.degree !== undefined && b.roles.degree.el === entry.els[0]; })) return;
      var plan = decide(f, entry.els[0], p);
      if (plan.outcome) { record(result, f.fieldId, f.kind, plan.outcome, plan.reason); return; }
      todo.push({ el: entry.els[0], field: f, value: plan.value });
    });
    var chain = Promise.resolve();
    todo.forEach(function (job) {
      chain = chain.then(function () {
        var kind = job.field.kind;
        // Picking a country can redraw the fields after it; the same box is found again by its id.
        var el = job.el.isConnected || !job.el.id ? job.el : doc.getElementById(job.el.id) || job.el;
        return pickListValue(el, searchTexts(kind, job.value, p), function (opts) { return findListOption(kind, opts, job.value, p); }, kind.indexOf('location_') !== 0).then(function (why) {
          if (why !== '') record(result, job.field.fieldId, kind, 'flagged', why);
          else record(result, job.field.fieldId, kind, 'filled', KNOCKOUT_KINDS.indexOf(kind) !== -1 ? 'knockout-check' : undefined);
        });
      });
    });
    return chain.then(function () { extractFields(doc); return result; });
  }

  // ---------------------------------------------------------------- file attach

  /** True when the box's own surroundings name a resume (and not a cover letter), for upload boxes whose label is not a word the classifier knows. */
  function mentionsResume(el) {
    var node = el;
    for (var i = 0; i < 8 && node; i++) {
      node = node.parentElement;
      if (!node) break;
      var text = String(node.textContent || '').replace(/\s+/g, ' ');
      if (text.length > 400) break;
      if (/\bcover letter\b/i.test(text)) return false;
      if (/\b(resume|cv|curriculum vitae)\b/i.test(text)) return true;
    }
    return false;
  }

  /** True for a photo box: it accepts pictures and nothing a resume could be. */
  function imagesOnly(el) {
    var accept = String(el.getAttribute('accept') || '').toLowerCase().split(',').map(function (a) { return a.trim(); }).filter(Boolean);
    return accept.length > 0 && accept.every(function (a) { return /^image\/|^\.(png|jpe?g|gif|webp|svg|bmp|heic)$/.test(a); });
  }

  /**
   * The id of the empty upload box for a resume or cover letter: the one the classifier named, or for a resume an
   * unlabelled upload box whose surroundings name a resume. Null when the page has none.
   */
  function findUpload(kind) {
    var named = null;
    var nearby = null;
    registry.forEach(function (entry) {
      var f = entry.field;
      if (f.type !== 'file' || f.filled || !entry.els[0] || !entry.els[0].isConnected || imagesOnly(entry.els[0])) return;
      if (named === null && f.kind === kind) named = f.fieldId;
      if (nearby === null && kind === 'resume_file' && f.kind === 'unknown' && mentionsResume(entry.els[0])) nearby = f.fieldId;
    });
    return named !== null ? named : nearby;
  }

  function attachFile(doc, fieldId, file) {
    var entry = registry.get(fieldId);
    if (!entry) return { ok: false, reason: 'unknown field' };
    var el = entry.els[0];
    var f = entry.field;
    if (!el.isConnected || el.tagName !== 'INPUT' || f.type !== 'file') return { ok: false, reason: 'not a file input' };
    var resumeBox = f.kind === 'resume_file' || (f.kind === 'unknown' && mentionsResume(el));
    if (!resumeBox && f.kind !== 'cover_letter_file') return { ok: false, reason: 'not a resume or cover letter input' };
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

  // ---------------------------------------------------------------- resume sections

  // Fills the repeating Work Experience / Education blocks, the skills box and the websites boxes from the
  // tailored resume. Only ever called from a user click in the panel. Never clicks "Add", never submits.
  var WORK_ROLES = ['title', 'company', 'current', 'description'];
  var EDU_ROLES = ['school', 'degree', 'field'];
  var MAX_DESCRIPTION = 4000;

  function resumeRole(f, el) {
    var l = String(f.label || '').toLowerCase().replace(/current value is.*$/, '').replace(/[*:]/g, ' ').replace(/\s+/g, ' ').trim();
    if (f.type === 'checkbox') return /currently|current (job|role|position|employer)|\bpresent\b/.test(l) ? 'current' : '';
    if (f.type === 'radio' || f.type === 'file') return '';
    if (/description|responsibilit|duties|accomplishment/.test(l)) return f.type === 'textarea' || f.type === 'text' ? 'description' : '';
    if (/field of study|major|discipline|area of study/.test(l)) return 'field';
    if (/school|university|college|institution/.test(l)) return 'school';
    if (/^degree\b|degree type|level of education/.test(l)) return 'degree';
    if (/^(job |position |role )?title\b|^position\b|^role\b/.test(l)) return 'title';
    if (/^(company|employer|organi[sz]ation)\b/.test(l)) return 'company';
    if (/^(location|city)\b/.test(l)) return 'location';
    if (/^(from|start)\b/.test(l)) return 'from';
    if (/^(to|end|graduation)\b/.test(l)) return 'to';
    return '';
  }

  /** Workday and a few others split a date into separate month and year boxes. */
  function dateSegment(el) {
    var auto = String(el.getAttribute('data-automation-id') || '');
    var ph = String(el.getAttribute('placeholder') || '').trim();
    var aria = String(el.getAttribute('aria-label') || '').trim();
    if (/dateSectionMonth/i.test(auto) || /^mm$/i.test(ph) || /^month$/i.test(aria)) return 'month';
    if (/dateSectionYear/i.test(auto) || /^yyyy$/i.test(ph) || /^year$/i.test(aria)) return 'year';
    return '';
  }

  /** Splits the page's fields into work and education blocks, in document order. */
  function resumeBlocks() {
    var blocks = [];
    var open = null;
    registry.forEach(function (entry) {
      var f = entry.field;
      var el = entry.els[0];
      var role = resumeRole(f, el);
      var seg = f.type === 'text' || f.type === 'number' ? dateSegment(el) : '';
      if (seg !== '') {
        if (open === null) return;
        var which = role === 'from' || role === 'to' ? role : (open.segs.from && open.segs.from[seg] ? 'to' : 'from');
        if (open.segs[which] === undefined) open.segs[which] = {};
        if (open.segs[which][seg] === undefined) open.segs[which][seg] = { el: el, field: f };
        return;
      }
      if (role === '') return;
      var section = WORK_ROLES.indexOf(role) !== -1 ? 'work' : EDU_ROLES.indexOf(role) !== -1 ? 'education' : '';
      if (section !== '' && (open === null || open.section !== section || open.roles[role] !== undefined)) {
        open = { section: section, roles: {}, segs: {} };
        blocks.push(open);
      }
      if (open === null) return;
      if (open.roles[role] === undefined) open.roles[role] = { el: el, field: f };
    });
    return blocks;
  }

  /** Writes one date into a block's From or To, whether it is a single box or a month box and a year box. Returns '' or why not. */
  function fillDate(block, which, raw) {
    var segs = block.segs[which];
    if (segs !== undefined) {
      var m = /^(\d{4})(?:-(\d{2}))?$/.exec(typeof raw === 'string' ? raw : '');
      if (!m) return 'no date in the resume';
      if (segs.month && !m[2]) return 'resume has no month';
      var why = '';
      if (segs.month) why = typeDate(segs.month.el, segs.month.field, m[2]);
      if (why === '' && segs.year) why = typeDate(segs.year.el, segs.year.field, m[1]);
      return why;
    }
    var slot = block.roles[which];
    if (slot === undefined) return null;
    var d = dateText(raw, slot.el, slot.field);
    if (d.err) return d.err;
    return slot.field.type === 'select' || slot.field.type === 'month' || /^\d{4}-\d{2}$/.test(d.value) ? putValue(slot.el, slot.field, d.value) : typeDate(slot.el, slot.field, d.value);
  }

  /** Workday shows a month without its leading zero ("9/2025" for 09/2025), so months compare as numbers. */
  function sameMonth(shown, want) {
    return shown !== '' && want !== '' && Number(shown) === Number(want);
  }

  /** What the page itself says the date is: Workday keeps "current value is MM/YYYY" in a hidden label of the date group. */
  function segmentState(segs) {
    var month = segs.month ? segs.month.el : null;
    var year = segs.year ? segs.year.el : null;
    var any = month || year;
    var doc = any.ownerDocument;
    var group = any.closest('[role="group"]');
    var ids = group ? String(group.getAttribute('aria-labelledby') || '').split(/\s+/) : [];
    for (var i = 0; i < ids.length; i++) {
      var node = ids[i] === '' ? null : doc.getElementById(ids[i]);
      var m = node ? /value is\s*([^\s/]+)(?:\s*\/\s*([^\s/]+))?/i.exec(String(node.textContent || '')) : null;
      if (m) {
        var first = /^\d+$/.test(m[1]) ? m[1] : '';
        var second = m[2] !== undefined && /^\d+$/.test(m[2]) ? m[2] : '';
        return month && year ? { month: first, year: second } : month ? { month: first, year: '' } : { month: '', year: first };
      }
    }
    return { month: month ? String(month.value).replace(/\D/g, '') : '', year: year ? String(year.value).replace(/\D/g, '') : '' };
  }

  function segmentList(segs) { return [segs.month, segs.year].filter(function (x) { return x !== undefined; }); }

  /** What the page and the boxes say right now, for a note the user can act on. */
  function segmentReport(segs) {
    var st = segmentState(segs);
    var shown = segs.month && segs.year ? (st.month || 'MM') + '/' + (st.year || 'YYYY') : segs.month ? st.month || 'MM' : st.year || 'YYYY';
    var boxes = segmentList(segs).map(function (seg) { return '"' + String(seg.el.value) + '"'; }).join(' and ');
    return 'page says ' + shown + ', boxes hold ' + boxes;
  }

  /** '' while the page still shows the date, otherwise what it shows instead. */
  function dateHolds(block, which, raw) {
    if (!block) return 'the entry is gone';
    var m = /^(\d{4})(?:-(\d{2}))?$/.exec(typeof raw === 'string' ? raw : '');
    if (!m) return '';
    var segs = block.segs[which];
    if (segs !== undefined) {
      if (!(segs.month || segs.year).el.isConnected) return 'the page redrew the boxes';
      var st = segmentState(segs);
      return (!segs.month || sameMonth(st.month, m[2])) && (!segs.year || st.year === m[1]) ? '' : segmentReport(segs);
    }
    var slot = block.roles[which];
    if (!slot) return '';
    if (!slot.el.isConnected) return 'the page redrew the box';
    var d = dateText(raw, slot.el, slot.field);
    if (d.err || slot.field.type === 'select' || slot.field.type === 'month' || /^\d{4}-\d{2}$/.test(d.value)) return '';
    return String(slot.el.value).replace(/\D/g, '') === d.value.replace(/\D/g, '') ? '' : 'box shows "' + String(slot.el.value) + '"';
  }

  /**
   * Presses the grey MM / YYYY text laid over a Workday date box, the way a mouse does. A recording of a person's own entry showed
   * Workday starts every date from that press (mousedown, focus, click), then hands focus to the box. This is only ever sent to the
   * date box's own overlay inside its date group, never to a button.
   */
  function pressOverlay(el) {
    var doc = el.ownerDocument;
    var win = doc.defaultView;
    var group = el.closest('[role="group"]');
    var id = String(el.getAttribute('data-automation-id') || '');
    if (!group || !/^dateSection\w+-input$/.test(id)) return false;
    var shown = group.querySelector('[data-automation-id="' + id.replace(/-input$/, '-display') + '"]');
    if (!shown || shown.matches('button, [role="button"], a, input, select, textarea')) return false;
    var init = { bubbles: true, cancelable: true, composed: true, view: win };
    ['pointerdown', 'mousedown'].forEach(function (t) { shown.dispatchEvent(new win.MouseEvent(t, init)); });
    if (typeof shown.focus === 'function' && shown.hasAttribute('tabindex')) shown.focus();
    ['pointerup', 'mouseup', 'click'].forEach(function (t) { shown.dispatchEvent(new win.MouseEvent(t, init)); });
    return true;
  }

  /** Types month then year the way a person does, one key at a time, letting the page move focus between the boxes. */
  function typeSegments(segs, month, year) {
    var chain = Promise.resolve();
    [[segs.month, month], [segs.year, year]].forEach(function (pair) {
      if (!pair[0]) return;
      chain = chain.then(function () {
        var el = pair[0].el;
        var win = el.ownerDocument.defaultView;
        // Where the page already handed focus on (month to year), there is nothing to press.
        var pressed = el.ownerDocument.activeElement !== el && pressOverlay(el);
        return pressed ? delay(win, DIGIT_PAUSE) : undefined;
      }).then(function () {
        var el = pair[0].el;
        var win = el.ownerDocument.defaultView;
        var state = dateBegin(el);
        var inner = delay(win, DIGIT_PAUSE);
        pair[1].split('').forEach(function (ch) {
          inner = inner.then(function () { dateDigit(el, state, ch); return delay(win, DIGIT_PAUSE); });
        });
        return inner;
      });
    });
    return chain;
  }

  /** Sets month and year as values, announcing each as an edit, for pages that read the box instead of the keys. */
  function setSegments(segs, month, year) {
    var chain = Promise.resolve();
    [[segs.month, month], [segs.year, year]].forEach(function (pair) {
      if (!pair[0]) return;
      chain = chain.then(function () {
        var el = pair[0].el;
        if (typeof el.focus === 'function') el.focus();
        setNative(el, pair[1]);
        fire(el, 'input', true);
        fire(el, 'change', true);
        return delay(el.ownerDocument.defaultView, DIGIT_PAUSE);
      });
    });
    return chain;
  }

  function clearSegments(segs) {
    segmentList(segs).forEach(function (seg) {
      if (String(seg.el.value) === '') return;
      setNative(seg.el, '');
      fire(seg.el, 'input', true);
      fire(seg.el, 'change', true);
    });
  }

  /**
   * Moves focus to the next control on the page, as Tab does, so the page sees the date box lose focus to something else and commits it.
   * Chrome sends no focus events while the page's window is not the focused one, so they are sent by hand then.
   */
  function leaveField(el) {
    var doc = el.ownerDocument;
    var win = doc.defaultView;
    var group = el.closest('[role="group"]');
    var all = Array.prototype.slice.call(doc.querySelectorAll('input, textarea, select, button, [tabindex]'));
    var from = all.indexOf(el);
    var next = null;
    for (var i = from + 1; i < all.length && next === null; i++) {
      var c = all[i];
      if (group && group.contains(c)) continue;
      if (c.disabled || c.getAttribute('tabindex') === '-1' || c.type === 'hidden' || isInIgnored(c) || isCaptcha(c)) continue;
      if (typeof c.focus === 'function') next = c;
    }
    var tab = { key: 'Tab', code: 'Tab', keyCode: 9, which: 9, bubbles: true, cancelable: true };
    el.dispatchEvent(new win.KeyboardEvent('keydown', tab));
    el.dispatchEvent(new win.KeyboardEvent('keyup', tab));
    var unfocused = typeof doc.hasFocus === 'function' && !doc.hasFocus();
    if (unfocused) {
      el.dispatchEvent(new win.FocusEvent('blur', { relatedTarget: next }));
      el.dispatchEvent(new win.FocusEvent('focusout', { bubbles: true, relatedTarget: next }));
    }
    if (next !== null) {
      next.focus();
      if (unfocused) {
        next.dispatchEvent(new win.FocusEvent('focus', { relatedTarget: el }));
        next.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true, relatedTarget: el }));
      }
    } else if (typeof el.blur === 'function') el.blur();
  }

  /** Fills split month and year boxes, trying typing first and then plain values, and trusting only what the page reports back. */
  function fillSegmentsSlowly(segs, month, year) {
    var any = (segs.month || segs.year).el;
    var win = any.ownerDocument.defaultView;
    var guard = '';
    segmentList(segs).forEach(function (seg) { if (guard === '') guard = dateGuard(seg.el, seg.field, '0'); });
    if (guard !== '') return Promise.resolve(guard);
    var attempts = [typeSegments, setSegments];
    var seen = [];
    var tried = 0;
    function matches(st) { return (!segs.month || sameMonth(st.month, month)) && (!segs.year || st.year === year); }
    function next() {
      if (tried >= attempts.length) return Promise.resolve('date boxes show "' + seen.join('" and "') + '"; type ' + month + '/' + year + ' yourself');
      var go = attempts[tried++];
      return go(segs, month, year).then(function () { return delay(win, 250); }).then(function () {
        var st = segmentState(segs);
        if (matches(st)) {
          var last = (segs.year || segs.month).el;
          segmentList(segs).forEach(function (seg) { fire(seg.el, 'change', true); });
          // A person's own entry ended with Enter in the year box before clicking away. Only keydown and keyup go out, as in that recording.
          ['keydown', 'keyup'].forEach(function (type) {
            last.dispatchEvent(new win.KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
          });
          leaveField(last);
          return delay(win, 250).then(function () { return matches(segmentState(segs)) ? '' : 'the page cleared the date; type ' + month + '/' + year + ' yourself'; });
        }
        seen.push((st.month || 'MM') + '/' + (st.year || 'YYYY'));
        clearSegments(segs);
        return delay(win, DIGIT_PAUSE).then(next);
      });
    }
    return next();
  }

  /** The same as fillDate, typing slowly. Resolves to null, '' or why not. */
  function fillDateSlowly(block, which, raw) {
    if (!block) return Promise.resolve('the page redrew the entry');
    var segs = block.segs[which];
    if (segs !== undefined) {
      var m = /^(\d{4})(?:-(\d{2}))?$/.exec(typeof raw === 'string' ? raw : '');
      if (!m) return Promise.resolve('no date in the resume');
      if (segs.month && !m[2]) return Promise.resolve('resume has no month');
      return fillSegmentsSlowly(segs, m[2] || '', m[1]);
    }
    var slot = block.roles[which];
    if (slot === undefined) return Promise.resolve(null);
    var d = dateText(raw, slot.el, slot.field);
    if (d.err) return Promise.resolve(d.err);
    if (slot.field.type === 'select' || slot.field.type === 'month' || /^\d{4}-\d{2}$/.test(d.value)) return Promise.resolve(putValue(slot.el, slot.field, d.value));
    return typeDateSlowly(slot.el, slot.field, d.value);
  }

  function dateText(raw, el, f) {
    if (typeof raw !== 'string' || raw === '') return { err: 'no date in the resume' };
    var m = /^(\d{4})(?:-(\d{2}))?$/.exec(raw);
    if (!m) return { err: 'unreadable date' };
    var year = m[1];
    var month = m[2];
    var hint = (String(el.getAttribute('placeholder') || '') + ' ' + String(f.label || '') + ' ' + String(el.getAttribute('aria-label') || '')).toLowerCase();
    if (el.tagName === 'INPUT' && f.type === 'month') return month ? { value: year + '-' + month } : { err: 'resume has no month' };
    if (/yyyy.?mm/.test(hint)) return month ? { value: year + '-' + month } : { err: 'resume has no month' };
    // A box that only asks for a year ("current value is YYYY") never gets a month.
    if (/yyyy|\byear\b/.test(hint) && !/\bmm\b|mm\/|month/.test(hint)) return { value: year };
    // MM/YYYY is what the pages that show a hint use, and the safest guess when they show none.
    return month ? { value: month + '/' + year } : { err: 'resume has no month' };
  }

  function putValue(el, f, value) {
    if (!el.isConnected || isCaptcha(el) || isInIgnored(el)) return 'not fillable';
    if (el.disabled || el.readOnly) return 'disabled or read-only';
    if (f.type === 'select') return fillSelect(el, value, false);
    if (TEXT_TYPES.indexOf(f.type) === -1) return 'unsupported field type';
    if (el.maxLength > 0 && value.length > el.maxLength) return 'longer than the field allows';
    setNative(el, value);
    if (String(el.value) !== value) { setNative(el, ''); return 'field rejected the value'; }
    announce(el);
    return '';
  }

  var DIGIT_PAUSE = 90;
  function delay(win, ms) { return new Promise(function (resolve) { win.setTimeout(resolve, ms); }); }

  /**
   * Dates are typed one digit at a time. Workday's date boxes ignore a value that is only assigned; they take digits typed into
   * them, add the slash after the month, and re-render in between, so the slow path waits between digits.
   */
  function dateGuard(el, f, value) {
    if (!el.isConnected || isCaptcha(el) || isInIgnored(el)) return 'not fillable';
    if (el.disabled || el.readOnly) return 'disabled or read-only';
    if (TEXT_TYPES.indexOf(f.type) === -1) return 'unsupported field type';
    if (el.maxLength > 0 && value.replace(/\D/g, '').length > el.maxLength) return 'longer than the field allows';
    return '';
  }

  function dateBegin(el) {
    var doc = el.ownerDocument;
    var win = doc.defaultView;
    if (typeof el.focus === 'function') el.focus();
    // The browser's own text insertion keeps the caret and fires the events a person's typing does; synthetic keys are the fallback.
    var state = { native: typeof doc.execCommand === 'function' && typeof el.select === 'function' };
    if (state.native) {
      el.select();
      try { doc.execCommand('delete', false); } catch (e) { state.native = false; }
    }
    if (String(el.value) !== '') {
      setNative(el, '');
      el.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    }
    return state;
  }

  function dateDigit(el, state, ch) {
    var doc = el.ownerDocument;
    var win = doc.defaultView;
    var code = 48 + Number(ch);
    if (doc.activeElement !== el && typeof el.focus === 'function') el.focus();
    var keyInit = { key: ch, code: 'Digit' + ch, keyCode: code, which: code, bubbles: true, cancelable: true };
    // Some date widgets keep their own state from the key itself and cancel the key; others read the typed text. Do what a keyboard does.
    var handled = !el.dispatchEvent(new win.KeyboardEvent('keydown', keyInit));
    if (!handled) {
      el.dispatchEvent(new win.KeyboardEvent('keypress', { key: ch, code: 'Digit' + ch, keyCode: code, charCode: code, which: code, bubbles: true, cancelable: true }));
      var inserted = false;
      if (state.native) {
        try { inserted = doc.execCommand('insertText', false, ch); } catch (e) { inserted = false; }
        if (!inserted) state.native = false;
      }
      if (!inserted) {
        var before = new win.InputEvent('beforeinput', { data: ch, inputType: 'insertText', bubbles: true, cancelable: true });
        if (el.dispatchEvent(before)) {
          setNative(el, String(el.value) + ch);
          el.dispatchEvent(new win.InputEvent('input', { data: ch, inputType: 'insertText', bubbles: true }));
        }
      }
    }
    el.dispatchEvent(new win.KeyboardEvent('keyup', keyInit));
  }

  function dateFinish(el, value) {
    var win = el.ownerDocument.defaultView;
    var digits = value.replace(/\D/g, '');
    if (String(el.value).replace(/\D/g, '') !== digits) {
      // Leave the page's own state clean rather than half a date.
      var took = String(el.value || '');
      if (typeof el.select === 'function') el.select();
      setNative(el, '');
      el.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
      announce(el);
      return 'date box took only "' + took + '"; type ' + value + ' yourself';
    }
    if (String(el.value) !== value && value.length !== digits.length) {
      // The page kept bare digits; give it the formatted date it asked for.
      setNative(el, value);
      el.dispatchEvent(new win.InputEvent('input', { data: value, inputType: 'insertText', bubbles: true }));
    }
    fire(el, 'change', true);
    // A real blur, as when the person clicks away, is what commits the date in the page.
    if (typeof el.blur === 'function') el.blur(); else announce(el);
    return '';
  }

  function typeDate(el, f, value) {
    var why = dateGuard(el, f, value);
    if (why !== '') return why;
    var digits = value.replace(/\D/g, '');
    var state = dateBegin(el);
    for (var i = 0; i < digits.length; i++) dateDigit(el, state, digits.charAt(i));
    return dateFinish(el, value);
  }

  /** The same as typeDate, with a pause after each digit. Resolves to '' or why not. */
  function typeDateSlowly(el, f, value) {
    var why = dateGuard(el, f, value);
    if (why !== '') return Promise.resolve(why);
    var win = el.ownerDocument.defaultView;
    var digits = value.replace(/\D/g, '');
    var state = dateBegin(el);
    var chain = delay(win, DIGIT_PAUSE);
    digits.split('').forEach(function (ch) {
      chain = chain.then(function () { dateDigit(el, state, ch); return delay(win, DIGIT_PAUSE); });
    });
    return chain.then(function () { return dateFinish(el, value); }).then(function (why) {
      if (why !== '') return why;
      // The value has to survive the page's own commit.
      return delay(win, 250).then(function () {
        return !el.isConnected || String(el.value).replace(/\D/g, '') === digits ? '' : 'the page cleared the date; type ' + value + ' yourself';
      });
    });
  }

  var DEGREE_NAMES = {
    bsc: 'Bachelor of Science', bs: 'Bachelor of Science', ba: 'Bachelor of Arts', beng: 'Bachelor of Engineering',
    bcom: 'Bachelor of Commerce', bba: 'Bachelor of Business Administration', btech: 'Bachelor of Technology',
    msc: 'Master of Science', ms: 'Master of Science', ma: 'Master of Arts', meng: 'Master of Engineering',
    mba: 'Master of Business Administration', mtech: 'Master of Technology',
  };

  /** "Bachelor of Science in Computer Science" -> "Bachelor of Science"; "B.Sc." -> "Bachelor of Science". */
  function degreeName(degree) {
    var d = String(degree || '').replace(/\s+/g, ' ').trim().replace(/\s+in\s+.*$/i, '').trim();
    var code = d.toLowerCase().replace(/[.\s]/g, '');
    return DEGREE_NAMES[code] !== undefined ? DEGREE_NAMES[code] : d;
  }

  function descriptionText(bullets, limit) {
    var lines = [];
    var size = 0;
    for (var i = 0; i < bullets.length; i++) {
      var line = '- ' + bullets[i];
      if (size + line.length + 1 > limit) break;
      lines.push(line);
      size += line.length + 1;
    }
    return lines.join('\n');
  }

  function section(key) {
    var s = String(key || '');
    return s === 'work' || s === 'education' ? s : '';
  }

  function addNote(res, role, outcome, reason) {
    res[outcome] += 1;
    var d = { role: role, outcome: outcome };
    if (reason) d.reason = reason;
    res.details.push(d);
  }

  // These take their own arguments because the loop below reuses its variables for the next entry.
  function queueDate(later, locate, which, raw) {
    later.jobs.push({
      role: which,
      detail: null,
      run: function () { return fillDateSlowly(locate(), which, raw); },
      hold: function () { return dateHolds(locate(), which, raw); },
    });
  }

  /** Finds an entry's block again after the page has redrawn it, by the title or school it was filled with. */
  function blockLocator(doc, sec, anchor, key, block) {
    return function () {
      if (block.roles[anchor] && block.roles[anchor].el.isConnected) return block;
      extractFields(doc);
      var found = resumeBlocks().filter(function (b) {
        return b.section === sec && b.roles[anchor] !== undefined && normalizeLabel(String(b.roles[anchor].el.value || '')) === key;
      })[0];
      if (found) block = found;
      return found || null;
    };
  }

  /** Queues a pick from a page dropdown (Workday's degree) for an entry, once the entry is in place. */
  function queueDropdown(later, locate, aid, value) {
    later.jobs.push({
      role: aid,
      detail: null,
      run: function () { return pickDropdown(locate(), aid, value); },
    });
  }

  /** Workday's search multi-select (Field of Study): its box is marked selectinput, and its own field shows how many items are selected. */
  function isSearchSelect(el, field) {
    if (el.getAttribute('data-uxi-widget-type') === 'selectinput') return true;
    return /items? selected/i.test(String(field && field.label || '')) || /items? selected/i.test(selectBoxText(el));
  }

  /** The text of the page's box around a field, which for a multi-select says what is selected. */
  function selectBoxText(el) {
    var box = el.closest('[data-automation-id^="formField-"]');
    return box ? String(box.textContent || '') : '';
  }

  /** Queues a search-and-select multi-select field (Workday's Field of Study) for an entry, once the entry is in place. */
  function queueMultiPick(later, locate, role, value) {
    later.jobs.push({
      role: role,
      detail: null,
      run: function () { return pickMulti(locate(), role, value); },
    });
  }

  /** Queues a pick from an entry's own pick list (Greenhouse's school, degree and discipline). */
  function queueListPick(later, el, role, value) {
    later.jobs.push({
      role: role,
      detail: null,
      run: function () {
        return pickListValue(el, role === 'degree' ? [''] : [value], function (opts) {
          if (role === 'degree') return findListOption('degree', opts, value, {});
          var want = normalizeLabel(value);
          var hits = opts.filter(function (o) { return normalizeLabel(o.textContent) === want; });
          return hits[0] || null;
        }).then(function (why) { return why === '' ? '' : 'pick "' + value + '" yourself (' + why + ')'; });
      },
    });
  }

  /** The page's option for a value: an exact text match first, otherwise the shortest option that starts with it. */
  function findOption(doc, value) {
    var want = normalizeLabel(value);
    if (want === '') return null;
    var opts = Array.prototype.slice.call(doc.querySelectorAll('[role="option"]'));
    var exact = opts.filter(function (o) { return normalizeLabel(o.textContent) === want; })[0];
    if (exact) return exact;
    var starts = opts.filter(function (o) { return normalizeLabel(o.textContent).indexOf(want) === 0; });
    starts.sort(function (a, b) { return normalizeLabel(a.textContent).length - normalizeLabel(b.textContent).length; });
    return starts[0] || null;
  }

  /** The level a degree name stands for, whatever the wording: "B.Sc.", "Bachelor's", "Bachelors - Honours" -> bachelor. '' if none. */
  function degreeLevel(text) {
    var t = ' ' + String(text || '').toLowerCase().replace(/[’']/g, '').replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ') + ' ';
    if (/ (phd|dphil|doctor|doctors|doctorate|doctoral|jd|md|juris doctor) /.test(t)) return 'doctor';
    if (/ (mba|emba|master|masters|msc|ms|ma|meng|mtech|mphil|postgraduate|post graduate|graduate degree) /.test(t)) return 'master';
    if (/ (bachelor|bachelors|bsc|bs|ba|beng|bcom|bba|btech|bed|undergraduate|baccalaureate|honours|honors) /.test(t)) return 'bachelor';
    if (/ (associate|associates|aa|as|aas) /.test(t)) return 'associate';
    if (/ (high school|ged|secondary|highschool) /.test(t)) return 'highschool';
    if (/ (diploma|college diploma|advanced diploma) /.test(t)) return 'diploma';
    if (/ (certificate|certification|course) /.test(t)) return 'certificate';
    if (/ (trade|apprenticeship|vocational) /.test(t)) return 'trade';
    return '';
  }

  /** Words of a degree name with punctuation and filler dropped, and plurals/endings trimmed: "Bachelor's Degree" -> bachelor. */
  function degreeWords(text) {
    return String(text || '').toLowerCase().replace(/[’']/g, '').replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
      .filter(function (w) { return w !== '' && w !== 'degree' && w !== 'of' && w !== 'in' && w !== 'the' && w !== 'and'; })
      .map(function (w) { return w.replace(/ate$/, '').replace(/s$/, ''); });
  }

  /** How alike two strings are, 0 to 1, by shared letter pairs. */
  function likeness(a, b) {
    function pairs(x) { var out = []; var y = x.replace(/[^a-z0-9]/g, ''); for (var i = 0; i < y.length - 1; i++) out.push(y.slice(i, i + 2)); return out; }
    var pa = pairs(a.toLowerCase());
    var pb = pairs(b.toLowerCase());
    if (pa.length === 0 || pb.length === 0) return 0;
    var hit = 0;
    pa.forEach(function (p) { var k = pb.indexOf(p); if (k !== -1) { hit += 1; pb.splice(k, 1); } });
    return (2 * hit) / (pa.length + pb.length + hit * 0);
  }

  /**
   * The page's option for a degree, for lists worded differently by each company. After the exact and starts-with matches it takes
   * the option standing for the same level (bachelor, master, ...), preferring more shared words, then the shorter label; and
   * if no level matches, the option whose text is most alike.
   */
  function findDegreeOption(doc, value) {
    var direct = findOption(doc, value);
    if (direct) return direct;
    var opts = Array.prototype.slice.call(doc.querySelectorAll('[role="option"]')).filter(function (o) {
      return o.getAttribute('aria-disabled') !== 'true' && normalizeLabel(o.textContent) !== '' && !/^select/.test(normalizeLabel(o.textContent));
    });
    var want = degreeWords(value);
    var level = degreeLevel(value);
    var best = null;
    var bestScore = 0;
    if (level !== '') {
      opts.forEach(function (o) {
        if (degreeLevel(o.textContent) !== level) return;
        var words = degreeWords(o.textContent);
        var score = 1 + want.filter(function (w) { return words.indexOf(w) !== -1; }).length;
        if (score > bestScore || (score === bestScore && words.length < degreeWords(best.textContent).length)) { best = o; bestScore = score; }
      });
      if (best !== null) return best;
    }
    var close = 0.6;
    opts.forEach(function (o) {
      var l = likeness(String(value), o.textContent);
      if (l > close) { best = o; close = l; }
    });
    return best;
  }

  /** Waits for the page to draw an option for the value, polling for up to ms. Resolves to the option or null. */
  function waitForOption(win, doc, value, ms) {
    var tries = 0;
    var limit = Math.max(1, Math.ceil(ms / 100));
    function look() {
      var hit = findOption(doc, value);
      if (hit) return Promise.resolve(hit);
      if (tries++ >= limit) return Promise.resolve(null);
      return delay(win, 100).then(look);
    }
    return look();
  }

  /**
   * Types a value into a search select the way a person does (the text goes in through the editor, so the page sees it),
   * waits for the page to draw the match, picks it, and clears the search text. Resolves to true when a match was picked.
   */
  function pickFromSearch(el, value, waitMs, settleMs) {
    var doc = el.ownerDocument;
    var win = doc.defaultView;
    if (typeof el.focus === 'function') el.focus();
    if (String(el.value) !== '') setNative(el, '');
    typeKeys(el, value);
    // Workday's search prompt (school, field, skills) loads its matches when Enter is pressed after the text; Enter does not pick
    // one. The pick is a click on the match's own checkbox/leaf, the way other Workday fillers do it.
    pressEnter(el);
    return waitForOption(win, doc, value, waitMs).then(function (opt) {
      if (opt === null) return delay(win, settleMs === undefined ? 500 : settleMs).then(function () { return false; });
      if (typeof opt.scrollIntoView === 'function') opt.scrollIntoView({ block: 'nearest' });
      pressControl(optionTarget(opt));
      return delay(win, settleMs === undefined ? 500 : settleMs).then(function () {
        if (String(el.value) !== '') setNative(el, '');
        return true;
      });
    });
  }

  /** The part of a search result Workday listens to: its checkbox or leaf node, else the row itself. */
  function optionTarget(opt) {
    return opt.querySelector('[data-automation-id="promptLeafNode"], input[type="checkbox"], [role="checkbox"]') || opt;
  }

  /**
   * Types a value one key at a time, the way a keyboard does: a keydown, the new text and its input event, then a keyup for each
   * character. A search box that only reacts to keystrokes, not to a single text change, then draws its matches.
   */
  function typeKeys(el, value) {
    var win = el.ownerDocument.defaultView;
    var text = '';
    for (var i = 0; i < value.length; i++) {
      var ch = value.charAt(i);
      el.dispatchEvent(new win.KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }));
      text += ch;
      setNative(el, text);
      el.dispatchEvent(new win.InputEvent('input', { data: ch, inputType: 'insertText', bubbles: true }));
      el.dispatchEvent(new win.KeyboardEvent('keyup', { key: ch, bubbles: true, cancelable: true }));
    }
    if (String(el.value) !== value) setNative(el, value);
  }

  /** What the page showed when a pick failed, for the panel: how many options it drew and what the box reads. */
  function pageSeen(doc, near) {
    var opts = Array.prototype.slice.call(doc.querySelectorAll('[role="option"]'));
    var first = opts.slice(0, 20).map(function (o) { return normalizeLabel(o.textContent).slice(0, 40); }).join(' | ');
    var box = near && near.closest ? near.closest('[data-automation-id^="formField-"]') : null;
    var reads = box ? String(box.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    return 'page drew ' + opts.length + ' option(s)' + (first ? ': ' + first : '') + '; box reads "' + reads + '"';
  }

  /** Picks a value in a search multi-select (Workday's Field of Study, School) and checks the box shows it. Resolves to '' or why not. */
  function pickMulti(block, role, value) {
    if (!block || !block.roles[role]) return Promise.resolve('the page redrew the entry');
    var el = block.roles[role].el;
    if (!el.isConnected) return Promise.resolve('the page redrew the entry');
    var want = normalizeLabel(value);
    return pickFromSearch(el, value, 6000).then(function () {
      var box = el.closest('[data-automation-id^="formField-"]');
      var shown = normalizeLabel(box ? box.textContent : '');
      if (shown.indexOf(want) !== -1) return '';
      return 'the page did not select "' + value + '"; pick it yourself (' + pageSeen(el.ownerDocument, box) + ')';
    });
  }

  /** The page's own dropdown box for a field, placed after the entry's school and before the next entry's school. */
  function dropdownBox(doc, anchor, aid) {
    var FOLLOWING = 4;
    var nextSchool = Array.prototype.slice.call(doc.querySelectorAll('[data-automation-id="formField-schoolName"]'))
      .filter(function (el) { return (anchor.compareDocumentPosition(el) & FOLLOWING) !== 0; })[0] || null;
    var boxes = Array.prototype.slice.call(doc.querySelectorAll('[data-automation-id="formField-' + aid + '"]'));
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      if ((anchor.compareDocumentPosition(b) & FOLLOWING) === 0) continue;
      if (nextSchool !== null && (b.compareDocumentPosition(nextSchool) & FOLLOWING) === 0) continue;
      return b;
    }
    return null;
  }

  /** Opens a page dropdown, picks the option with the resume's text, and checks the page took it. Resolves to '' or why not. */
  function pickDropdown(block, aid, value) {
    var find = aid === 'degree' ? findDegreeOption : findOption;
    if (!block || !block.roles.school) return Promise.resolve('the page redrew the entry');
    var anchor = block.roles.school.el;
    var doc = anchor.ownerDocument;
    var win = doc.defaultView;
    var box = dropdownBox(doc, anchor, aid);
    var btn = box === null ? null : box.querySelector('button[aria-haspopup="listbox"]');
    if (btn === null || btn.disabled) return Promise.resolve('no ' + aid + ' dropdown on the page; pick "' + value + '" yourself');
    var want = normalizeLabel(value);
    pressControl(btn);
    var tries = 0;
    function look() {
      var hit = find(doc, value);
      if (hit) {
        var hitText = normalizeLabel(hit.textContent);
        pressControl(hit);
        return delay(win, 250).then(function () {
          var now = dropdownBox(doc, anchor, aid);
          var shown = now === null ? '' : normalizeLabel(now.textContent);
          return shown.indexOf(want) !== -1 || shown.indexOf(hitText) !== -1 ? '' : 'the page did not take "' + value + '"; pick it yourself';
        });
      }
      if (tries++ >= 50) {
        btn.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
        return Promise.resolve('"' + value + '" is not in the ' + aid + ' list; pick it yourself (' + pageSeen(doc, btn) + ')');
      }
      return delay(win, 100).then(look);
    }
    return delay(win, 150).then(look);
  }

  function queueDescription(later, slot, text) {
    later.jobs.push({ role: 'description', run: function () {
      var w = putValue(slot.el, slot.field, text);
      if (w === '') later.kept.push({ role: 'description', el: slot.el, field: slot.field, value: text });
      return Promise.resolve(w);
    } });
  }

  /** A work entry is open when it says so, or when its end date reads "Present" (or "Current"). */
  function isOpenRole(e) {
    return e.current === true || /^(present|current)$/i.test(String(e.end || '').trim());
  }

  /**
   * Ticks "I currently work here" the way a mouse press does: the press events, then the click, sent to the checkbox itself.
   * Returns '' when it is ticked, otherwise why it was not.
   */
  function tickCurrent(slot) {
    var el = slot.el;
    if (!el.isConnected || isCaptcha(el) || isInIgnored(el)) return 'not fillable';
    if (el.disabled) return 'checkbox is disabled';
    if (el.checked === true) return '';
    var win = el.ownerDocument.defaultView;
    var init = { bubbles: true, cancelable: true, composed: true, view: win };
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
      var Ctor = t.indexOf('pointer') === 0 && typeof win.PointerEvent === 'function' ? win.PointerEvent : win.MouseEvent;
      el.dispatchEvent(new Ctor(t, t.indexOf('pointer') === 0 ? { bubbles: true, cancelable: true, composed: true, view: win, button: 0, pointerId: 1, pointerType: 'mouse' } : init));
    });
    return el.checked === true ? '' : 'the page did not tick it; tick "I currently work here" yourself';
  }

  function fillResumeSection(doc, which, entries, later) {
    var sec = section(which);
    var res = { filled: 0, flagged: 0, placed: 0, present: 0, remaining: 0, details: [] };
    if (sec === '' || !Array.isArray(entries)) { res.error = 'unknown section'; return res; }
    extractFields(doc);
    var blocks = resumeBlocks().filter(function (b) { return b.section === sec; });
    var anchor = sec === 'work' ? 'title' : 'school';
    // A pick list's answer is drawn beside its box, and one waiting its turn in the queue already belongs to an entry.
    function anchorValue(b) {
      var r = b.roles[anchor];
      if (!r) return '';
      if (r.field.type !== 'combobox') return normalizeLabel(String(r.el.value || ''));
      return (later && later.taken && later.taken.get(r.el)) || normalizeLabel(pickedText(r.el));
    }
    function note(role, outcome, reason) { addNote(res, role, outcome, reason); }

    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!e || typeof e !== 'object') continue;
      var key = normalizeLabel(String(sec === 'work' ? e.title : e.school || ''));
      if (key === '') continue;
      var already = blocks.some(function (b) { return anchorValue(b) === key; });
      if (already) { res.present += 1; continue; }
      var target = blocks.filter(function (b) { return b.roles[anchor] !== undefined && anchorValue(b) === ''; })[0];
      if (!target) { res.remaining = entries.slice(i).filter(function (x) { return x && typeof x === 'object'; }).length; break; }

      var values = sec === 'work'
        ? { title: e.title, company: e.company, location: e.location }
        : { school: e.school, degree: degreeName(e.degree), field: e.field, location: e.location };
      // A role that is still open ("Present") is ticked before its dates go in, since ticking it removes the To box.
      var open = sec === 'work' && isOpenRole(e);
      if (open && target.roles.current) {
        var tWhy = tickCurrent(target.roles.current);
        note('current', tWhy ? 'flagged' : 'filled', tWhy);
      }
      Object.keys(values).forEach(function (role) {
        var slot = target.roles[role];
        var v = typeof values[role] === 'string' ? values[role].trim() : '';
        if (v === '') return;
        // Dropdown buttons are not form controls the extension can see; custom pickers need a click on an option.
        if (!slot) {
          if (role === 'degree' && later) { queueDropdown(later, blockLocator(doc, sec, anchor, key, target), 'degree', v); return; }
          if (role === 'degree' || role === 'field') note(role, 'flagged', 'pick "' + v + '" from the dropdown yourself');
          return;
        }
        if (isSearchSelect(slot.el, slot.field)) {
          // A multi-select that already shows the value needs nothing; any other value is entered with Enter as a person would.
          if (normalizeLabel(selectBoxText(slot.el)).indexOf(normalizeLabel(v)) !== -1) { note(role, 'filled', ''); return; }
          // Workday's search picks the match once the typed text is entered with Enter, so it is typed and entered after the entry is in place.
          if (later) { queueMultiPick(later, blockLocator(doc, sec, anchor, key, target), role, v); return; }
          note(role, 'flagged', 'pick "' + v + '" from the dropdown yourself');
          return;
        }
        if (slot.field.type === 'combobox') {
          if (!later) { note(role, 'flagged', 'pick "' + v + '" from the list yourself'); return; }
          if (role === anchor) { later.taken = later.taken || new Map(); later.taken.set(slot.el, key); }
          queueListPick(later, slot.el, role, v);
          return;
        }
        var why = putValue(slot.el, slot.field, v);
        note(role, why ? 'flagged' : 'filled', why);
        if (why === '' && later) later.kept.push({ role: role, el: slot.el, field: slot.field, value: v });
      });
      var dates = [['from', e.start]];
      if (!open) dates.push(['to', e.end]);
      dates.forEach(function (pair) {
        if (later) {
          if (target.segs[pair[0]] !== undefined || target.roles[pair[0]] !== undefined) queueDate(later, blockLocator(doc, sec, anchor, key, target), pair[0], pair[1]);
          return;
        }
        var dWhy = fillDate(target, pair[0], pair[1]);
        if (dWhy !== null) note(pair[0], dWhy ? 'flagged' : 'filled', dWhy);
      });
      var desc = target.roles.description;
      if (sec === 'work' && desc && Array.isArray(e.bullets) && e.bullets.length > 0) {
        var limit = desc.el.maxLength > 0 ? desc.el.maxLength : MAX_DESCRIPTION;
        var text = descriptionText(e.bullets.filter(function (b) { return typeof b === 'string' && b.trim() !== ''; }), limit);
        if (later && text !== '') {
          // Typing a date can make the page redraw the entry, so the description goes in after the dates.
          queueDescription(later, desc, text);
        } else {
          var why3 = text === '' ? 'no bullet fits the field' : putValue(desc.el, desc.field, text);
          note('description', why3 ? 'flagged' : 'filled', why3);
        }
      }
      res.placed += 1;
      // The next entry must see this block as taken.
      blocks = resumeBlocks().filter(function (b) { return b.section === sec; });
    }
    extractFields(doc);
    return res;
  }

  function blockEls(b) {
    var out = [];
    Object.keys(b.roles).forEach(function (r) { out.push(b.roles[r].el); });
    Object.keys(b.segs).forEach(function (w) { Object.keys(b.segs[w]).forEach(function (s) { out.push(b.segs[w][s].el); }); });
    return out;
  }

  function sectionBlockCount(doc, sec) {
    // The page may have drawn new fields since the last read, so read it again first.
    extractFields(doc);
    return resumeBlocks().filter(function (b) { return b.section === sec; }).length;
  }

  /**
   * The page's own "Add Another" (work) or "Add Another" / "Add Education" (education) control for a section: it must sit after that
   * section's last entry and before the next section starts. Only a button of type button is taken, so no form is ever submitted.
   */
  function addControl(doc, sec) {
    var FOLLOWING = 4;
    var blocks = resumeBlocks();
    var mine = blocks.filter(function (b) { return b.section === sec; });
    var headingRe = sec === 'work' ? /^work experience$/i : /^education$/i;
    var headings = Array.prototype.slice.call(doc.querySelectorAll('h1, h2, h3, h4, h5, legend, [role="heading"]'));
    var last = null;
    mine.forEach(function (b) {
      blockEls(b).forEach(function (el) {
        if (last === null || (last.compareDocumentPosition(el) & FOLLOWING) !== 0) last = el;
      });
    });
    if (last === null) {
      // No entry yet: the section's own heading is where its Add control starts.
      last = headings.filter(function (h) { return headingRe.test(String(h.textContent || '').replace(/\s+/g, ' ').trim()); })[0] || null;
      if (last === null) return null;
    }
    // The control must come before the next section's first entry or the next heading, whichever is first.
    var nextStop = null;
    function consider(el) {
      if ((last.compareDocumentPosition(el) & FOLLOWING) === 0 || el === last) return;
      if (nextStop === null || (nextStop.compareDocumentPosition(el) & FOLLOWING) !== 0) nextStop = el;
    }
    blocks.filter(function (b) { return b.section !== sec; }).forEach(function (b) { blockEls(b).forEach(consider); });
    headings.forEach(consider);
    // Only the control itself is taken, never a heading in between.
    var words = /^add( another| education)?$/i;
    var cands = Array.prototype.slice.call(doc.querySelectorAll('button, [role="button"]'));
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      if (!words.test(String(c.textContent || '').replace(/\s+/g, ' ').trim())) continue;
      if (c.disabled || c.getAttribute('aria-disabled') === 'true' || isCaptcha(c) || isInIgnored(c)) continue;
      // A button with no type submits a form it sits in, so it is taken only when it has type="button" or is outside any form.
      if (c.tagName === 'BUTTON' && c.getAttribute('type') !== 'button' && c.closest('form') !== null) continue;
      if ((last.compareDocumentPosition(c) & FOLLOWING) === 0) continue;
      if (nextStop !== null && (c.compareDocumentPosition(nextStop) & FOLLOWING) === 0) continue;
      return c;
    }
    return null;
  }

  /** Presses a control with the same mouse events a click makes. */
  function pressControl(el) {
    var win = el.ownerDocument.defaultView;
    var init = { bubbles: true, cancelable: true, composed: true, view: win };
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
      var Ctor = t.indexOf('pointer') === 0 && typeof win.PointerEvent === 'function' ? win.PointerEvent : win.MouseEvent;
      el.dispatchEvent(new Ctor(t, t.indexOf('pointer') === 0 ? { bubbles: true, cancelable: true, composed: true, view: win, button: 0, pointerId: 1, pointerType: 'mouse' } : init));
    });
  }

  /** Waits for the page to draw one more entry in the section. */
  function waitForBlock(win, doc, sec, before) {
    var tries = 0;
    function look() {
      if (sectionBlockCount(doc, sec) > before) return Promise.resolve(true);
      if (tries++ >= 40) return Promise.resolve(false);
      return delay(win, 100).then(look);
    }
    return delay(win, 150).then(look);
  }

  /** Fills a resume section, typing the dates slowly so a masked date box can keep up, then checks nothing was wiped. */
  function fillResumeSectionSlowly(doc, which, entries) {
    var later = { jobs: [], kept: [] };
    var res = fillResumeSection(doc, which, entries, later);
    if (res.error) return Promise.resolve(res);
    var win = doc.defaultView;
    var sec = section(which);
    // While entries are left and the page has its own "Add" control for this section, press it and fill the new entry, until all are in.
    function addMore() {
      if (res.remaining === 0) return Promise.resolve();
      var before = sectionBlockCount(doc, sec);
      var control = addControl(doc, sec);
      if (control === null) return Promise.resolve();
      pressControl(control);
      return waitForBlock(win, doc, sec, before).then(function (grew) {
        if (!grew) return;
        var again = fillResumeSection(doc, which, entries, later);
        if (again.error) return;
        res.filled += again.filled;
        res.flagged += again.flagged;
        res.placed += again.placed;
        res.details = res.details.concat(again.details);
        res.remaining = again.remaining;
        if (again.placed === 0) return;
        return addMore();
      });
    }
    // The queued dates and descriptions are read only after every entry has been added, so later entries' jobs are included.
    var chain = addMore().then(function () {
      var jobsChain = Promise.resolve();
      later.jobs.forEach(function (job) {
        jobsChain = jobsChain.then(function () { return job.run(); }).then(function (why) {
          if (why !== null) {
            addNote(res, job.role, why ? 'flagged' : 'filled', why);
            job.detail = res.details[res.details.length - 1];
          }
          return delay(win, DIGIT_PAUSE);
        });
      });
      return jobsChain;
    });
    return chain.then(function () {
      // Pages redraw an entry as it is edited; put back anything they cleared.
      later.kept.forEach(function (k) {
        if (!k.el.isConnected || String(k.el.value) === k.value) return;
        var why = putValue(k.el, k.field, k.value);
        if (why !== '' || String(k.el.value) !== k.value) {
          res.filled -= 1;
          addNote(res, k.role, 'flagged', 'the page cleared it');
        }
      });
      return auditDates(res, later, win);
    }).then(function () {
      extractFields(doc);
      return res;
    });
  }

  /**
   * Looks at every date again once everything else is in, since a page can drop a date a moment after taking it.
   * A date that went is typed once more, and reported as not done if it goes again.
   */
  function auditDates(res, later, win) {
    var chain = delay(win, 700);
    later.jobs.forEach(function (job) {
      if (!job.hold) return;
      chain = chain.then(function () {
        var d = job.detail;
        if (!d) return undefined;
        var dropped = d.outcome === 'flagged' && /cleared/.test(String(d.reason));
        if (d.outcome !== 'filled' && !dropped) return undefined;
        if (d.outcome === 'filled' && job.hold() === '') return undefined;
        return job.run().then(function (why) {
          return delay(win, 700).then(function () {
            var seen = why === '' ? job.hold() : why;
            if (seen === '') {
              if (d.outcome === 'flagged') { res.flagged -= 1; res.filled += 1; d.outcome = 'filled'; delete d.reason; }
              return;
            }
            if (d.outcome === 'filled') { res.filled -= 1; res.flagged += 1; }
            d.outcome = 'flagged';
            d.reason = 'the page cleared the date (' + seen + '); type it yourself';
          });
        });
      });
    });
    return chain;
  }

  function pressEnter(el) {
    var win = el.ownerDocument.defaultView;
    ['keydown', 'keypress', 'keyup'].forEach(function (type) {
      el.dispatchEvent(new win.KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    });
  }

  /** Types each skill into the page's skills box and presses Enter, as the page itself asks. */
  function addSkills(doc, skills) {
    var res = { typed: 0, rejected: 0 };
    if (!Array.isArray(skills)) return Promise.resolve(res);
    extractFields(doc);
    var target = null;
    registry.forEach(function (entry) {
      var f = entry.field;
      if (target === null && f.type === 'text' && !f.filled && /\bskills?\b/i.test(f.label)) target = entry;
    });
    if (target === null) { res.error = 'no skills box found'; return Promise.resolve(res); }
    var el = target.els[0];
    if (!el.isConnected || el.disabled || el.readOnly || isCaptcha(el) || isInIgnored(el)) { res.error = 'skills box not fillable'; return Promise.resolve(res); }
    var win = doc.defaultView;
    var list = skills.filter(function (s) { return typeof s === 'string' && s.trim() !== '' && s.length <= 100; }).slice(0, 40);
    var box = el.closest('[data-automation-id^="formField-"]');
    // A search select (Workday's skills prompt) draws a match list after typing, so each skill waits for its match.
    // A plain tag box takes each skill on Enter straight away, as it always has; waiting there only slows the fill.
    var search = isSearchSelect(el, target.field) || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') !== null;
    var chain = Promise.resolve();
    list.forEach(function (skill) {
      chain = chain.then(function () {
        var text = skill.trim();
        // A plain box gets a short look for a drawn list: if one appears, its highlight is moved to the match first, as for a search select.
        if (!search) {
          return pickFromSearch(el, text, 100, 60).then(function () { res.typed += 1; });
        }
        var taken = function () { return box ? normalizeLabel(box.textContent).indexOf(normalizeLabel(text)) !== -1 : true; };
        // Workday loads the matches from its server after Enter, which can take a few seconds; a skill the page did not take is tried once more.
        return pickFromSearch(el, text, 4000).then(function () {
          if (taken()) return undefined;
          return delay(win, 300).then(function () { return pickFromSearch(el, text, 4000); });
        }).then(function () {
          if (taken()) res.typed += 1; else { res.rejected += 1; (res.missed = res.missed || []).push(text); }
          return delay(win, 150);
        });
      });
    });
    return chain.then(function () { return res; });
  }

  /** The empty website/URL boxes on the page (the LinkedIn and GitHub ones are filled from the profile, not here). */
  function websiteBoxes(doc) {
    extractFields(doc);
    var boxes = [];
    registry.forEach(function (entry) {
      var f = entry.field;
      if (f.filled || (f.type !== 'text' && f.type !== 'url')) return;
      if (f.kind === 'linkedin' || f.kind === 'github') return;
      if (/^\s*(website|web site|url|link|site)s?\b/i.test(String(f.label).replace(/[*:]/g, ' '))) boxes.push(entry);
    });
    return boxes;
  }

  /** The page's own "Add" / "Add Another" control under its Websites heading, before the next heading. Never a submit button. */
  function websitesAddControl(doc) {
    var FOLLOWING = 4;
    var headings = Array.prototype.slice.call(doc.querySelectorAll('h1, h2, h3, h4, h5, legend, [role="heading"]'));
    var mine = headings.filter(function (h) { return /^(web ?sites?|websites? links?)$/i.test(String(h.textContent || '').replace(/\s+/g, ' ').trim()); })[0];
    if (!mine) return null;
    var next = headings.filter(function (h) { return (mine.compareDocumentPosition(h) & FOLLOWING) !== 0 && h !== mine; })[0] || null;
    var cands = Array.prototype.slice.call(doc.querySelectorAll('button, [role="button"]'));
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      if (!/^add( another)?$/i.test(String(c.textContent || '').replace(/\s+/g, ' ').trim())) continue;
      if (c.disabled || c.getAttribute('aria-disabled') === 'true' || isCaptcha(c) || isInIgnored(c)) continue;
      if (c.tagName === 'BUTTON' && c.getAttribute('type') !== 'button' && c.closest('form') !== null) continue;
      if ((mine.compareDocumentPosition(c) & FOLLOWING) === 0) continue;
      if (next !== null && (c.compareDocumentPosition(next) & FOLLOWING) === 0) continue;
      return c;
    }
    return null;
  }

  /**
   * Fills the page's website/URL boxes with the resume's links. When the boxes run out, presses the page's own Add button
   * under Websites for another box, so each link has one. Resolves to the counts.
   */
  function fillWebsites(doc, websites) {
    var res = { filled: 0, flagged: 0, present: 0, added: 0 };
    if (!Array.isArray(websites)) return Promise.resolve(res);
    var win = doc.defaultView;
    var urls = websites.map(function (w) { return w && typeof w.url === 'string' ? w.url : ''; }).filter(Boolean);
    var onPage = [];
    extractFields(doc);
    registry.forEach(function (entry) { var v = String(entry.els[0].value || '').trim().toLowerCase(); if (v !== '') onPage.push(v.replace(/\/+$/, '')); });
    var todo = [];
    urls.forEach(function (url) {
      var norm = url.toLowerCase().replace(/\/+$/, '');
      if (/linkedin\.com\/in\//.test(norm)) return;
      if (onPage.indexOf(norm) !== -1) { res.present += 1; return; }
      todo.push(url);
    });
    var chain = Promise.resolve();
    todo.forEach(function (url) {
      chain = chain.then(function () {
        var box = websiteBoxes(doc)[0];
        if (box) return box;
        var add = websitesAddControl(doc);
        if (add === null || res.added >= 10) return null;
        pressControl(add);
        res.added += 1;
        var tries = 0;
        function look() {
          var found = websiteBoxes(doc)[0];
          if (found) return Promise.resolve(found);
          if (tries++ >= 30) return Promise.resolve(null);
          return delay(win, 100).then(look);
        }
        return delay(win, 150).then(look);
      }).then(function (box) {
        if (!box) return;
        var why = putValue(box.els[0], box.field, url);
        if (why) res.flagged += 1; else res.filled += 1;
      });
    });
    return chain.then(function () { return res; });
  }

  window.__jobhuntApply = {
    classify: classify,
    normalizeLabel: normalizeLabel,
    isNarrative: isNarrative,
    extractFields: extractFields,
    fillDeterministic: fillDeterministic,
    attachFile: attachFile,
    findUpload: findUpload,
    setNarrativeText: setNarrativeText,
    fillResumeSection: fillResumeSection,
    fillResumeSectionSlowly: fillResumeSectionSlowly,
    addSkills: addSkills,
    fillWebsites: fillWebsites,
    knockoutWarnings: knockoutWarnings,
    namesOtherCountry: namesOtherCountry,
    countFields: countFields,
    fillPicklists: fillPicklists,
    setLabelHint: function (fn) { labelHint = typeof fn === 'function' ? fn : null; },
    setScope: function (fn) { scopeOf = typeof fn === 'function' ? fn : null; },
    setFieldFacts: function (fn) { factsOf = typeof fn === 'function' ? fn : null; },
  };
})();
