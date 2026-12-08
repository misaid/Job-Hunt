// In-page apply panel. Reads the form, fills only deterministic exact-match
// fields from the local Apply Profile and attaches the per-job PDFs.
// It never submits, never clicks anything on the page and never solves captchas.
// ATS page text is untrusted: everything is built with createElement + textContent.
(function () {
  'use strict';

  if (window.__jobhuntApplyPanel === true || document.getElementById('jobhunt-apply-panel')) return;
  var engine = window.__jobhuntApply;
  if (!engine) return;
  window.__jobhuntApplyPanel = true;

  // adapters.js is optional: without it every page is "generic" and the stage is just form or unknown.
  var adapters = window.__jobhuntApplyAdapters || null;
  if (adapters && typeof engine.setLabelHint === 'function') engine.setLabelHint(adapters.labelHint);

  var ATS_NAMES = {
    greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', workday: 'Workday',
    icims: 'iCIMS', smartrecruiters: 'SmartRecruiters', indeed: 'Indeed', generic: 'Unrecognised site',
  };
  var STAGE_NAMES = {
    form: 'application form', login: 'sign-in page', account: 'account creation', captcha: 'verification page',
    posting: 'job posting', unknown: 'no form found',
  };
  var HANDOFF_STAGES = ['login', 'account', 'captcha', 'posting'];
  var HANDOFF_TEXT = {
    login: 'Sign in / create the account yourself. Jobhunt never types passwords.',
    account: 'Sign in / create the account yourself. Jobhunt never types passwords.',
    captcha: 'Complete the captcha yourself. Jobhunt never solves captchas.',
    posting: 'Open the application form yourself, then rescan. Jobhunt never clicks Apply for you.',
    unknown: 'Open the application form, then rescan.',
  };
  var NOTE_TEXT = { 'captcha-present': 'A captcha is on this page. Complete it yourself.' };
  var HIDDEN_NOTES = ['apply-link-present'];
  var RETRY_DELAYS = [1500, 4000, 9000];

  var isTop = true;
  try { isTop = window.top === window; } catch (e) { isTop = false; }
  var info = { ats: 'generic', stage: 'unknown', notes: [] };
  var blocked = true;

  // Held in this closure only, never on window.
  var profile = null;
  var artifacts = null;
  var scanned = [];
  var outcomes = new Map();

  var MAX_ROWS = 60;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  var panel = el('div');
  panel.id = 'jobhunt-apply-panel';
  panel.setAttribute('data-jobhunt-ignore', '');

  var head = el('div', 'jh-head');
  head.appendChild(el('strong', 'jh-title', 'Jobhunt apply'));
  var toggle = el('button', 'jh-btn jh-small', 'Hide');
  toggle.type = 'button';
  head.appendChild(toggle);
  panel.appendChild(head);

  var body = el('div', 'jh-body');
  panel.appendChild(body);

  body.appendChild(el('p', 'jh-note', 'Never auto-submits. Fills exact matches only, leaves everything else for you.'));
  var stageLine = el('p', 'jh-stage', '');
  body.appendChild(stageLine);
  var handoffLine = el('p', 'jh-handoff', '');
  handoffLine.hidden = true;
  body.appendChild(handoffLine);
  var notesBox = el('ul', 'jh-notes');
  body.appendChild(notesBox);
  var statusLine = el('p', 'jh-status', 'Scanning...');
  body.appendChild(statusLine);

  var actions = el('div', 'jh-actions');
  var rescanBtn = el('button', 'jh-btn', 'Rescan');
  var fillBtn = el('button', 'jh-btn jh-primary', 'Fill mapped fields');
  rescanBtn.type = 'button';
  fillBtn.type = 'button';
  fillBtn.disabled = true;
  actions.appendChild(rescanBtn);
  actions.appendChild(fillBtn);
  body.appendChild(actions);

  var resultBox = el('div', 'jh-result');
  body.appendChild(resultBox);
  var warnBox = el('ul', 'jh-warnings');
  body.appendChild(warnBox);

  var artifactBox = el('div', 'jh-artifacts');
  var artifactText = el('p', 'jh-status');
  artifactBox.appendChild(artifactText);
  var attachActions = el('div', 'jh-actions');
  var attachResumeBtn = el('button', 'jh-btn', 'Attach resume');
  var attachCoverBtn = el('button', 'jh-btn', 'Attach cover letter');
  attachResumeBtn.type = 'button';
  attachCoverBtn.type = 'button';
  attachResumeBtn.hidden = true;
  attachCoverBtn.hidden = true;
  attachActions.appendChild(attachResumeBtn);
  attachActions.appendChild(attachCoverBtn);
  artifactBox.appendChild(attachActions);
  var attachResult = el('p', 'jh-status');
  artifactBox.appendChild(attachResult);
  body.appendChild(artifactBox);

  var list = el('ul', 'jh-fields');
  body.appendChild(list);

  // ---------------------------------------------------------------- messaging

  function failure(message) {
    return { ok: false, error: { message: message } };
  }

  /** Never throws: a missing or invalidated extension context becomes a failure reply. */
  function relay(msg) {
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id || typeof chrome.runtime.sendMessage !== 'function') {
        return Promise.resolve(failure('extension unavailable'));
      }
      return Promise.resolve(chrome.runtime.sendMessage(msg)).then(
        function (res) { return res && typeof res === 'object' ? res : failure('no reply'); },
        function () { return failure('extension unavailable'); },
      );
    } catch (e) {
      return Promise.resolve(failure('extension unavailable'));
    }
  }

  function okBody(res) {
    return res && res.ok === true && res.status === 200 && res.body && typeof res.body === 'object' ? res.body : null;
  }

  function companyGuess() {
    var meta = document.querySelector('meta[property="og:site_name"]');
    var site = meta ? String(meta.getAttribute('content') || '').trim() : '';
    if (site) return site.slice(0, 100);
    var host = location.hostname;
    var seg = location.pathname.split('/').filter(Boolean)[0] || '';
    if (/(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com)$/.test(host) && seg) return seg.slice(0, 100);
    if (/(myworkdayjobs\.com|icims\.com)$/.test(host)) return host.split('.')[0].slice(0, 100);
    return String(document.title || '').split(/\s[-|]\s/)[0].trim().slice(0, 100);
  }

  // ---------------------------------------------------------------- rendering

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function renderFields() {
    clear(list);
    var shown = scanned.slice(0, MAX_ROWS);
    for (var i = 0; i < shown.length; i++) {
      var f = shown[i];
      var row = el('li', 'jh-row');
      row.appendChild(el('span', 'jh-label', f.label || '(no label)'));
      var meta = f.kind + ' / ' + f.confidence;
      if (f.required) meta += ' / required';
      if (f.filled) meta += ' / already filled';
      if (f.narrative) meta += ' / written answer';
      var out = outcomes.get(f.fieldId);
      if (out) meta += ' / ' + out.outcome + (out.reason ? ': ' + out.reason : '');
      row.appendChild(el('span', 'jh-meta', meta));
      list.appendChild(row);
    }
    if (scanned.length > MAX_ROWS) list.appendChild(el('li', 'jh-row', '+' + (scanned.length - MAX_ROWS) + ' more'));
  }

  function renderStatus(extra) {
    var mapped = scanned.filter(function (f) { return f.confidence === 'exact' && f.kind !== 'unknown' && f.kind !== 'eeo' && f.kind !== 'status_screen'; }).length;
    var text = scanned.length + ' fields, ' + mapped + ' mapped';
    statusLine.textContent = extra ? text + '. ' + extra : text;
  }

  function renderStage() {
    stageLine.textContent = 'Detected: ' + (ATS_NAMES[info.ats] || ATS_NAMES.generic) + ', ' + (STAGE_NAMES[info.stage] || STAGE_NAMES.unknown) + '.';
    handoffLine.hidden = !blocked;
    handoffLine.textContent = blocked ? (HANDOFF_TEXT[info.stage] || HANDOFF_TEXT.unknown) : '';
    clear(notesBox);
    for (var i = 0; i < info.notes.length; i++) {
      if (HIDDEN_NOTES.indexOf(info.notes[i]) !== -1) continue;
      notesBox.appendChild(el('li', 'jh-note', NOTE_TEXT[info.notes[i]] || info.notes[i]));
    }
    attachResumeBtn.disabled = blocked;
    attachCoverBtn.disabled = blocked;
  }

  function renderArtifacts() {
    attachResumeBtn.hidden = true;
    attachCoverBtn.hidden = true;
    attachResult.textContent = '';
    if (!artifacts) { artifactText.textContent = ''; return; }
    if (artifacts.status === 'matched') {
      var names = [artifacts.resumeFile, artifacts.coverLetterFile].filter(Boolean).join(', ');
      artifactText.textContent = 'Matched folder ' + artifacts.dir + (names ? ': ' + names : '');
      attachResumeBtn.hidden = !artifacts.resumeFile;
      attachCoverBtn.hidden = !artifacts.coverLetterFile;
    } else {
      artifactText.textContent = 'No resume attached: ' + (artifacts.reason || 'no matching folder') + '.';
    }
  }

  // ---------------------------------------------------------------- actions

  function currentInfo() {
    if (adapters) {
      try { return adapters.detect(location, document); } catch (e) { /* fall through to the plain count */ }
    }
    return { ats: 'generic', stage: engine.countFields(document) >= 3 ? 'form' : 'unknown', notes: [] };
  }

  function isBlocked(next, fieldCount) {
    return HANDOFF_STAGES.indexOf(next.stage) !== -1 || (next.stage === 'unknown' && fieldCount === 0);
  }

  function scan() {
    outcomes = new Map();
    warnBox.textContent = '';
    resultBox.textContent = '';
    scanned = engine.extractFields(document);
    info = currentInfo();
    blocked = isBlocked(info, scanned.length);
    renderStage();
    renderFields();
    renderStatus('');
  }

  function loadContext() {
    fillBtn.disabled = true;
    return relay({
      type: 'jobhunt:apply',
      op: 'context',
      query: { url: location.origin + location.pathname, company: companyGuess() },
    }).then(function (res) {
      var ctx = okBody(res);
      if (!ctx) {
        profile = null;
        artifacts = null;
        renderStatus('Jobhunt service not reachable.');
        renderArtifacts();
        return;
      }
      profile = ctx.profile && typeof ctx.profile === 'object' ? ctx.profile : null;
      artifacts = ctx.artifacts && typeof ctx.artifacts === 'object' ? ctx.artifacts : null;
      fillBtn.disabled = blocked || profile === null || scanned.length === 0;
      renderStatus(profile === null ? 'No Apply Profile saved yet.' : '');
      renderArtifacts();
    });
  }

  function rescan() {
    scan();
    return loadContext();
  }

  function fill() {
    if (!profile || blocked) return;
    // Re-read the page so ids and "already filled" are current.
    scanned = engine.extractFields(document);
    var res = engine.fillDeterministic(document, scanned, profile);
    outcomes = new Map();
    var blanked = 0;
    for (var i = 0; i < res.details.length; i++) {
      var d = res.details[i];
      outcomes.set(d.fieldId, d);
      if (d.kind === 'eeo' || d.kind === 'status_screen') blanked += 1;
    }
    resultBox.textContent = 'Filled ' + res.filled + ', flagged ' + res.flagged + ', skipped ' + res.skipped + '.'
      + (blanked > 0 ? ' ' + blanked + ' EEO or status-screen question(s) left blank for you.' : '');
    clear(warnBox);
    var warnings = engine.knockoutWarnings(profile, scanned.map(function (f) { return { label: f.label, type: f.type, kind: f.kind }; }));
    for (var w = 0; w < warnings.length; w++) warnBox.appendChild(el('li', 'jh-warning', warnings[w]));
    renderFields();
    renderStatus('');
  }

  function attach(kind, fileName, button) {
    if (blocked || !artifacts || artifacts.status !== 'matched' || !artifacts.dir || !fileName) return;
    button.disabled = true;
    attachResult.textContent = 'Attaching...';
    scanned = engine.extractFields(document);
    var target = scanned.filter(function (f) { return f.type === 'file' && f.kind === kind && !f.filled; })[0];
    if (!target) {
      attachResult.textContent = 'No empty ' + (kind === 'resume_file' ? 'resume' : 'cover letter') + ' upload field found on this page.';
      button.disabled = blocked;
      renderFields();
      return;
    }
    relay({ type: 'jobhunt:apply', op: 'artifact', query: { dir: artifacts.dir, file: fileName } }).then(function (res) {
      var file = okBody(res);
      if (!file) {
        attachResult.textContent = 'Could not read the file from the Jobhunt service.';
        return;
      }
      var done = engine.attachFile(document, target.fieldId, { fileName: file.fileName, mime: file.mime, base64: file.base64 });
      attachResult.textContent = done.ok ? 'Attached ' + file.fileName + '.' : 'Not attached: ' + done.reason + '.';
      scanned = engine.extractFields(document);
      renderFields();
    }).then(function () { button.disabled = blocked; }, function () { button.disabled = blocked; });
  }

  toggle.addEventListener('click', function () {
    body.hidden = !body.hidden;
    toggle.textContent = body.hidden ? 'Show' : 'Hide';
  });
  rescanBtn.addEventListener('click', function () { rescan(); });
  fillBtn.addEventListener('click', fill);
  attachResumeBtn.addEventListener('click', function () { attach('resume_file', artifacts && artifacts.resumeFile, attachResumeBtn); });
  attachCoverBtn.addEventListener('click', function () { attach('cover_letter_file', artifacts && artifacts.coverLetterFile, attachCoverBtn); });

  // ---------------------------------------------------------------- mounting

  /** A same-origin top frame is readable; a cross-origin one is treated as having no form. */
  function topHasForm() {
    try {
      var topDoc = window.top.document;
      return topDoc.getElementById('jobhunt-apply-panel') !== null || engine.countFields(topDoc) > 0;
    } catch (e) {
      return false;
    }
  }

  function shouldMount() {
    var count = engine.countFields(document);
    if (isTop) return count > 0 || HANDOFF_STAGES.indexOf(currentInfo().stage) !== -1;
    // A subframe holds the real form (iCIMS, some Workday and Indeed embeds): mount only for that.
    return count >= 3 && !topHasForm();
  }

  var mounted = false;
  function attempt(n) {
    if (mounted) return;
    if (shouldMount()) {
      mounted = true;
      (document.body || document.documentElement).appendChild(panel);
      rescan();
      return;
    }
    // Single-page apps render late and nothing here watches the DOM, so look again a few times.
    if (n < RETRY_DELAYS.length) setTimeout(function () { attempt(n + 1); }, RETRY_DELAYS[n]);
  }
  attempt(0);
})();
