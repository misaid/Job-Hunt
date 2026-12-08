// In-page apply panel. Reads the form, fills only deterministic exact-match
// fields from the local Apply Profile and attaches the per-job PDFs.
// It never submits, never clicks anything on the page and never solves captchas.
// ATS page text is untrusted: everything is built with createElement + textContent.
(function () {
  'use strict';

  // Only the top frame mounts the panel; subframes (Workday, iCIMS, Indeed) do nothing in v1.
  if (window.top !== window) return;
  if (window.__jobhuntApplyPanel === true || document.getElementById('jobhunt-apply-panel')) return;
  var engine = window.__jobhuntApply;
  if (!engine) return;
  window.__jobhuntApplyPanel = true;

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

  function scan() {
    outcomes = new Map();
    warnBox.textContent = '';
    resultBox.textContent = '';
    scanned = engine.extractFields(document);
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
      fillBtn.disabled = profile === null || scanned.length === 0;
      renderStatus(profile === null ? 'No Apply Profile saved yet.' : '');
      renderArtifacts();
    });
  }

  function rescan() {
    scan();
    return loadContext();
  }

  function fill() {
    if (!profile) return;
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
    if (!artifacts || artifacts.status !== 'matched' || !artifacts.dir || !fileName) return;
    button.disabled = true;
    attachResult.textContent = 'Attaching...';
    scanned = engine.extractFields(document);
    var target = scanned.filter(function (f) { return f.type === 'file' && f.kind === kind && !f.filled; })[0];
    if (!target) {
      attachResult.textContent = 'No empty ' + (kind === 'resume_file' ? 'resume' : 'cover letter') + ' upload field found on this page.';
      button.disabled = false;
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
    }).then(function () { button.disabled = false; }, function () { button.disabled = false; });
  }

  toggle.addEventListener('click', function () {
    body.hidden = !body.hidden;
    toggle.textContent = body.hidden ? 'Show' : 'Hide';
  });
  rescanBtn.addEventListener('click', function () { rescan(); });
  fillBtn.addEventListener('click', fill);
  attachResumeBtn.addEventListener('click', function () { attach('resume_file', artifacts && artifacts.resumeFile, attachResumeBtn); });
  attachCoverBtn.addEventListener('click', function () { attach('cover_letter_file', artifacts && artifacts.coverLetterFile, attachCoverBtn); });

  (document.body || document.documentElement).appendChild(panel);
  rescan();
})();
