// In-page apply panel. Reads the form, fills only deterministic exact-match
// fields from the local Apply Profile and attaches the per-job PDFs.
// It also keeps the application record, queues written answers for Claude Code and shows drafts for review.
// It never submits, never marks an application submitted, never clicks anything on the page, never calls a
// model, never inserts a draft on its own and never solves captchas.
// ATS page text is untrusted: everything is built with createElement + textContent, inside a closed shadow
// root, and every handler ignores events that a page script dispatched (isTrusted false).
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
  var POLL_MS = 5000;
  var MAX_POLLS = 120; // 120 x 5 s = 10 minutes per page load
  var MAX_CARDS = 40;
  var MAX_ENQUEUE = 20;
  var STATUS_TEXT = { queued: 'queued', drafting: 'drafting', needs_review: 'needs review', failed: 'failed', accepted: 'accepted' };

  var isTop = true;
  try { isTop = window.top === window; } catch (e) { isTop = false; }
  var info = { ats: 'generic', stage: 'unknown', notes: [] };
  var blocked = true;

  // Held in this closure only, never on window.
  var profile = null;
  var artifacts = null;
  var scanned = [];
  var outcomes = new Map();
  var ctxJob = null;
  var applicationId = null;
  var applicationLocked = false; // an existing record already past drafting keeps its status
  var applicationSaving = false;
  var applicationSaved = false;
  var chosenDir = '';
  var lastWarnings = [];
  var enqueued = new Set();
  var queuedCount = 0;
  var pasted = new Set();
  var cards = new Map();
  var pollTimer = null;
  var polls = 0;
  var refreshing = false;

  var MAX_ROWS = 60;
  var MAX_QUEUE_LABEL = 300;

  // The panel's own styles, inside its closed shadow root: page CSS cannot restyle or hide it, and no
  // extension stylesheet is injected into the page.
  var PANEL_CSS = [
    ':host {',
    '  all: initial;',
    '  position: fixed;',
    '  top: 16px;',
    '  right: 16px;',
    '  z-index: 2147483647;',
    '  width: 320px;',
    '  max-height: calc(100vh - 32px);',
    '  overflow: auto;',
    '  box-sizing: border-box;',
    '  padding: 12px;',
    '  background: #ffffff;',
    '  color: #1a1a1a;',
    '  border: 1px solid #b8bcc4;',
    '  border-radius: 8px;',
    '  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);',
    '  font: 13px/1.4 system-ui, -apple-system, \'Segoe UI\', Roboto, sans-serif;',
    '  text-align: left;',
    '}',
    '',
    '*,',
    '*::before,',
    '*::after {',
    '  box-sizing: border-box;',
    '  font-family: inherit;',
    '  color: inherit;',
    '}',
    '',
    '[hidden] { display: none !important; }',
    '',
    '.jh-head {',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  gap: 8px;',
    '  margin-bottom: 8px;',
    '}',
    '',
    '.jh-title { font-size: 14px; font-weight: 700; }',
    '',
    'p { margin: 0 0 8px; }',
    '.jh-note { color: #4a4f57; font-size: 12px; }',
    '.jh-status { font-size: 12px; }',
    '.jh-stage { font-size: 12px; font-weight: 600; }',
    '.jh-handoff {',
    '  padding: 6px 8px;',
    '  background: #fff4d6;',
    '  border: 1px solid #d9b24c;',
    '  border-radius: 6px;',
    '  font-size: 12px;',
    '}',
    '.jh-notes { margin: 0 0 8px; padding-left: 16px; font-size: 12px; }',
    '.jh-notes:empty { display: none; }',
    '',
    '.jh-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }',
    '',
    '.jh-btn {',
    '  appearance: none;',
    '  padding: 6px 10px;',
    '  background: #eef0f3;',
    '  color: #1a1a1a;',
    '  border: 1px solid #b8bcc4;',
    '  border-radius: 6px;',
    '  font-size: 12px;',
    '  cursor: pointer;',
    '}',
    '',
    '.jh-btn:hover:not(:disabled) { background: #e2e5ea; }',
    '.jh-btn:disabled { opacity: 0.5; cursor: not-allowed; }',
    '.jh-primary { background: #1f5fbf; border-color: #1f5fbf; color: #ffffff; }',
    '.jh-primary:hover:not(:disabled) { background: #194d9a; }',
    '.jh-small { padding: 2px 8px; }',
    '',
    '.jh-result { font-weight: 600; margin-bottom: 6px; }',
    '',
    'ul { margin: 0; padding: 0; list-style: none; }',
    '',
    '.jh-warning {',
    '  margin-bottom: 6px;',
    '  padding: 6px 8px;',
    '  background: #fff4d6;',
    '  color: #3d2e00;',
    '  border: 1px solid #e0b33a;',
    '  border-radius: 6px;',
    '  font-size: 12px;',
    '}',
    '',
    '.jh-fields { border-top: 1px solid #d5d8dd; margin-top: 8px; }',
    '',
    '.jh-row {',
    '  display: flex;',
    '  flex-direction: column;',
    '  padding: 4px 0;',
    '  border-bottom: 1px solid #e6e8ec;',
    '}',
    '',
    '.jh-label { font-weight: 600; font-size: 12px; overflow-wrap: anywhere; }',
    '.jh-meta { color: #4a4f57; font-size: 11px; }',
    '',
    '.jh-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 8px 0 4px; }',
    '.jh-subtitle { font-size: 12px; font-weight: 700; }',
    '.jh-select { max-width: 100%; padding: 4px; font-size: 12px; border: 1px solid #b8bcc4; border-radius: 6px; background: #ffffff; color: #1a1a1a; }',
    '.jh-cards { margin-bottom: 8px; }',
    '.jh-card { padding: 6px 8px; margin-bottom: 6px; border: 1px solid #d5d8dd; border-radius: 6px; background: #f8f9fb; }',
    '.jh-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 4px; }',
    '.jh-chip { padding: 1px 6px; border-radius: 10px; background: #e6e8ec; font-size: 11px; }',
    '.jh-chip-accepted { background: #e1f1e3; color: #1d4d27; }',
    '.jh-chip-failed { background: #fbe3e0; color: #7a1d12; }',
    '.jh-badge { padding: 1px 6px; border-radius: 4px; background: #b3261e; color: #ffffff; font-size: 11px; font-weight: 700; letter-spacing: 0.03em; }',
    '.jh-draft { width: 100%; min-height: 96px; box-sizing: border-box; padding: 6px; font-size: 12px; border: 1px solid #b8bcc4; border-radius: 6px; background: #ffffff; color: #1a1a1a; resize: vertical; }',
    '.jh-count { color: #4a4f57; font-size: 11px; margin: 2px 0 4px; }',
    '.jh-error { color: #7a1d12; font-size: 12px; }',
  ].join('\n');

  // ---------------------------------------------------------------- user events only

  // Set only by the test harness before this script is evaluated; never defined in the extension.
  var TEST_HOOK = typeof __JOBHUNT_TEST__ !== 'undefined' && __JOBHUNT_TEST__ === true;
  var testListeners = TEST_HOOK ? new Map() : null;

  /** Only a real user action counts: events a page script dispatches have isTrusted false. */
  function trusted(e) {
    return !!e && e.isTrusted === true;
  }

  /** Every panel listener goes through here, so a synthetic event never reaches a handler. */
  function on(node, type, fn) {
    function guarded(e) {
      if (!trusted(e)) return;
      fn(e);
    }
    node.addEventListener(type, guarded);
    if (testListeners) {
      var byType = testListeners.get(node) || {};
      byType[type] = guarded;
      testListeners.set(node, byType);
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // The host is the only node on the page; everything else lives in a CLOSED shadow root, so page scripts
  // cannot read the panel, change it or reach its buttons.
  var host = el('div');
  host.id = 'jobhunt-apply-panel';
  host.setAttribute('data-jobhunt-ignore', '');
  var shadow = host.attachShadow({ mode: 'closed' });
  var styleNode = document.createElement('style');
  styleNode.textContent = PANEL_CSS;
  shadow.appendChild(styleNode);
  var panel = el('div', 'jh-panel');
  shadow.appendChild(panel);

  if (TEST_HOOK) {
    window.__jobhuntApplyTest = {
      root: shadow,
      trusted: trusted,
      // Delivers a trusted-like event to the guarded listener, the way a real user action arrives.
      fire: function (node, type) {
        if (!node || node.disabled) return false;
        var byType = testListeners.get(node);
        var h = byType && byType[type];
        if (!h) return false;
        h({ isTrusted: true, type: type, target: node });
        return true;
      },
    };
  }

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
  // Shown when the matched job has no saved posting text: tailoring and written answers are blind without it.
  var descLine = el('p', 'jh-handoff', '');
  descLine.hidden = true;
  body.appendChild(descLine);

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
  var pickRow = el('div', 'jh-actions');
  var pickSelect = el('select', 'jh-select');
  pickSelect.setAttribute('aria-label', 'Matching job folders');
  var pickBtn = el('button', 'jh-btn', 'Use this folder');
  pickBtn.type = 'button';
  pickRow.appendChild(pickSelect);
  pickRow.appendChild(pickBtn);
  pickRow.hidden = true;
  artifactBox.appendChild(pickRow);
  var confidenceNote = el('p', 'jh-note');
  confidenceNote.hidden = true;
  artifactBox.appendChild(confidenceNote);
  body.appendChild(artifactBox);

  var writtenBox = el('div', 'jh-written');
  var queueLine = el('p', 'jh-status');
  queueLine.hidden = true;
  writtenBox.appendChild(queueLine);
  var pasteRow = el('div', 'jh-actions');
  var pasteBtn = el('button', 'jh-btn', 'Paste existing cover letter');
  pasteBtn.type = 'button';
  pasteRow.appendChild(pasteBtn);
  pasteRow.hidden = true;
  writtenBox.appendChild(pasteRow);
  var pasteResult = el('p', 'jh-status');
  writtenBox.appendChild(pasteResult);
  var draftHead = el('div', 'jh-section-head');
  draftHead.appendChild(el('span', 'jh-subtitle', 'Written answers'));
  var refreshBtn = el('button', 'jh-btn jh-small', 'Refresh drafts');
  refreshBtn.type = 'button';
  draftHead.appendChild(refreshBtn);
  writtenBox.appendChild(draftHead);
  var draftStatus = el('p', 'jh-status');
  writtenBox.appendChild(draftStatus);
  var cardList = el('ul', 'jh-cards');
  writtenBox.appendChild(cardList);
  body.appendChild(writtenBox);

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
    var inserted = reviewFieldIds();
    for (var i = 0; i < shown.length; i++) {
      var f = shown[i];
      var row = el('li', 'jh-row');
      row.appendChild(el('span', 'jh-label', f.label || '(no label)'));
      var meta = f.kind + ' / ' + f.confidence;
      if (f.required) meta += ' / required';
      if (f.filled) meta += ' / already filled';
      if (f.narrative) meta += ' / written answer';
      if (pasted.has(f.fieldId)) meta += ' / existing cover letter, review it';
      if (inserted.has(f.fieldId)) meta += ' / REVIEW REQUIRED';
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

  var DESC_MISSING_TEXT = 'No job description saved for this job, so written answers are not queued and the resume and cover letter could not be tailored. '
    + 'In Claude Code, save the posting (save_job_description), then press Rescan.';
  function renderDescHint(forceMissing) {
    var missing = forceMissing === true || (blocked === false && (ctxJob === null || ctxJob.hasDescription !== true));
    descLine.hidden = !missing;
    descLine.textContent = missing ? DESC_MISSING_TEXT : '';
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

  /** Field ids whose page text came from a draft that is still awaiting review. */
  function reviewFieldIds() {
    var ids = new Set();
    cards.forEach(function (card) {
      if (card.inserted && card.view.status === 'needs_review') ids.add(card.view.fieldId);
    });
    return ids;
  }

  function hasCoverText() {
    return !!artifacts && artifacts.status === 'matched' && typeof artifacts.coverLetterText === 'string' && artifacts.coverLetterText.trim() !== '';
  }

  function coverTextField() {
    return scanned.filter(function (f) {
      return f.kind === 'cover_letter_text' && (f.type === 'textarea' || f.type === 'text') && (!f.filled || pasted.has(f.fieldId));
    })[0];
  }

  function renderPaste() {
    pasteRow.hidden = blocked || !hasCoverText() || !coverTextField();
    pasteBtn.disabled = blocked;
  }

  function renderArtifacts() {
    attachResumeBtn.hidden = true;
    attachCoverBtn.hidden = true;
    attachResult.textContent = '';
    pickRow.hidden = true;
    clear(pickSelect);
    confidenceNote.hidden = true;
    confidenceNote.textContent = '';
    if (!artifacts) { artifactText.textContent = ''; renderPaste(); return; }
    if (artifacts.status === 'matched') {
      var names = [artifacts.resumeFile, artifacts.coverLetterFile].filter(Boolean).join(', ');
      var how = artifacts.confidence === 'company' ? 'company' : 'exact';
      artifactText.textContent = 'Matched folder ' + artifacts.dir + ' (' + how + ')' + (names ? ': ' + names : '');
      if (artifacts.confidence === 'company') {
        confidenceNote.textContent = 'Matched by company name only, check it is the right role.';
        confidenceNote.hidden = false;
      }
      attachResumeBtn.hidden = !artifacts.resumeFile;
      attachCoverBtn.hidden = !artifacts.coverLetterFile;
    } else {
      artifactText.textContent = 'No resume attached: ' + (artifacts.reason || 'no matching folder') + '.';
      if (artifacts.status === 'ambiguous' && Array.isArray(artifacts.candidates)) {
        for (var i = 0; i < artifacts.candidates.length; i++) {
          var c = artifacts.candidates[i];
          if (!c || typeof c.dir !== 'string' || c.dir === '') continue;
          var opt = el('option', '', c.dir);
          opt.value = c.dir;
          pickSelect.appendChild(opt);
        }
        pickRow.hidden = pickSelect.options.length === 0;
      }
    }
    renderPaste();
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
    renderPaste();
  }

  function pageUrl() {
    return location.origin + location.pathname;
  }

  function companyName() {
    return (ctxJob && typeof ctxJob.company === 'string' && ctxJob.company) || companyGuess();
  }

  function roleTitle() {
    return (ctxJob && typeof ctxJob.title === 'string' && ctxJob.title) || String(document.title || '').trim().slice(0, 200) || 'Unknown role';
  }

  function applicationRecord() {
    var rec = { company: companyName(), roleTitle: roleTitle(), url: pageUrl() };
    if (ctxJob && typeof ctxJob.id === 'string' && ctxJob.id) rec.jobId = ctxJob.id;
    if (applicationId !== null) rec.id = applicationId;
    return rec;
  }

  function loadContext(dirOverride, keepOnFailure) {
    fillBtn.disabled = true;
    var dir = typeof dirOverride === 'string' && dirOverride !== '' ? dirOverride : chosenDir;
    var query = { url: pageUrl(), company: companyGuess() };
    if (dir !== '') query.dir = dir;
    return relay({ type: 'jobhunt:apply', op: 'context', query: query }).then(function (res) {
      var ctx = okBody(res);
      if (!ctx) {
        fillBtn.disabled = blocked || profile === null || scanned.length === 0;
        if (keepOnFailure) {
          attachResult.textContent = 'Could not use that folder.';
          return false;
        }
        profile = null;
        artifacts = null;
        renderStatus('Jobhunt service not reachable.');
        renderArtifacts();
        return false;
      }
      if (dir !== '') chosenDir = dir;
      profile = ctx.profile && typeof ctx.profile === 'object' ? ctx.profile : null;
      artifacts = ctx.artifacts && typeof ctx.artifacts === 'object' ? ctx.artifacts : null;
      ctxJob = ctx.job && typeof ctx.job === 'object' ? ctx.job : null;
      var known = ctx.application && typeof ctx.application === 'object' ? ctx.application : null;
      if (known && typeof known.id === 'string' && known.id !== '' && applicationId === null) {
        applicationId = known.id;
        applicationLocked = known.status === 'submitted_manual' || known.status === 'skipped';
      }
      fillBtn.disabled = blocked || profile === null || scanned.length === 0;
      renderStatus(profile === null ? 'No Apply Profile saved yet.' : '');
      renderDescHint(false);
      renderArtifacts();
      renderFields();
      return true;
    });
  }

  // ---------------------------------------------------------------- application record and queue

  var savePromise = null;

  /** Creates or updates the application record. Status is only ever 'drafting' or 'ready_to_review'. */
  function saveApplication(force) {
    if (applicationSaving || (applicationSaved && !force)) return savePromise || Promise.resolve();
    applicationSaving = true;
    var rec = applicationRecord();
    if (applicationId === null) rec.status = 'drafting';
    if (artifacts && artifacts.status === 'matched' && typeof artifacts.dir === 'string' && artifacts.dir !== '') {
      if (artifacts.resumeFile) rec.resumePath = artifacts.dir + '/' + artifacts.resumeFile;
      if (artifacts.coverLetterFile) rec.coverLetterPath = artifacts.dir + '/' + artifacts.coverLetterFile;
    }
    savePromise = relay({ type: 'jobhunt:apply', op: 'application', body: rec }).then(function (res) {
      applicationSaving = false;
      var saved = okBody(res);
      if (saved && typeof saved.id === 'string' && saved.id !== '') {
        applicationId = saved.id;
        applicationSaved = true;
      }
    });
    return savePromise;
  }

  function saveAfterFill(warnings) {
    return (savePromise || Promise.resolve()).then(function () {
      if (applicationId === null) return;
      var rec = applicationRecord();
      rec.knockoutWarnings = warnings;
      if (!applicationLocked) rec.status = 'ready_to_review';
      return relay({ type: 'jobhunt:apply', op: 'application', body: rec });
    });
  }

  function renderQueueLine() {
    queueLine.hidden = queuedCount === 0;
    queueLine.textContent = queuedCount === 0 ? '' : 'Queued ' + queuedCount + ' written ' + (queuedCount === 1 ? 'answer' : 'answers')
      + ' for Claude Code. Ask Claude Code to draft the apply queue.';
  }

  function queueField(f) {
    var out = { id: f.fieldId, label: String(f.label || '').slice(0, MAX_QUEUE_LABEL), type: String(f.type || 'text'), required: f.required === true };
    if (typeof f.maxLength === 'number' && f.maxLength >= 1 && f.maxLength <= 100000) out.maxLength = f.maxLength;
    return out;
  }

  /** Queues empty written-answer fields once each. The panel never writes or requests a draft itself. */
  function enqueueNarrative() {
    var wanted = scanned.filter(function (f) {
      if (f.narrative !== true || f.filled || enqueued.has(f.fieldId)) return false;
      // An existing cover letter is pasted, not re-drafted.
      return f.kind !== 'cover_letter_text' || !hasCoverText();
    });
    var batch = wanted.slice(0, MAX_ENQUEUE);
    if (batch.length === 0) return Promise.resolve();
    var req = { url: pageUrl(), company: companyName(), roleTitle: roleTitle(), fields: batch.map(queueField) };
    if (applicationId !== null) req.applicationId = applicationId;
    if (ctxJob && typeof ctxJob.id === 'string' && ctxJob.id) req.jobId = ctxJob.id;
    // A folder the user confirmed is the only non-exact match whose resume may feed a draft.
    if (chosenDir !== '') req.dir = chosenDir;
    return relay({ type: 'jobhunt:apply', op: 'enqueue', body: req }).then(function (res) {
      if (res && res.ok === true && res.status === 409 && res.body && res.body.code === 'JOB_DESCRIPTION_MISSING') {
        renderDescHint(true);
        return;
      }
      var out = okBody(res);
      if (!out) return;
      batch.forEach(function (f) { enqueued.add(f.fieldId); });
      queuedCount += Array.isArray(out.queued) ? out.queued.length : 0;
      renderQueueLine();
      if (wanted.length > batch.length) return enqueueNarrative();
    });
  }

  function afterContext(force) {
    renderPaste();
    if (info.stage !== 'form' || scanned.length < 1) return Promise.resolve();
    return saveApplication(force === true).then(enqueueNarrative).then(refreshDrafts).then(null, function () { /* the panel keeps working */ });
  }

  // ---------------------------------------------------------------- drafts

  function stopPolling() {
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = null;
  }

  function schedulePoll(rows) {
    stopPolling();
    var waiting = rows.filter(function (r) { return r.status === 'queued' || r.status === 'drafting'; }).length;
    if (waiting === 0) {
      draftStatus.textContent = rows.length === 0 ? 'No written answers queued.' : '';
      return;
    }
    if (polls >= MAX_POLLS) {
      draftStatus.textContent = 'Stopped checking after 10 minutes. Use Refresh drafts to look again.';
      return;
    }
    draftStatus.textContent = 'Waiting for Claude Code to draft ' + waiting + ' ' + (waiting === 1 ? 'answer' : 'answers') + '.';
    pollTimer = setTimeout(function () {
      pollTimer = null;
      polls += 1;
      refreshDrafts();
    }, POLL_MS);
  }

  function refreshDrafts() {
    if (refreshing) return Promise.resolve();
    if (applicationId === null) {
      draftStatus.textContent = 'No application saved yet, so there are no drafts to show.';
      return Promise.resolve();
    }
    refreshing = true;
    return relay({ type: 'jobhunt:apply', op: 'drafts', query: { applicationId: applicationId } }).then(function (res) {
      refreshing = false;
      var rows = okBody(res);
      if (!Array.isArray(rows)) {
        stopPolling();
        draftStatus.textContent = 'Could not refresh drafts.';
        return;
      }
      renderDrafts(rows);
      schedulePoll(rows);
    });
  }

  function makeCard(id) {
    var card = { id: id, view: null, edited: false, inserted: false, busy: false };
    card.root = el('li', 'jh-card');
    var head = el('div', 'jh-card-head');
    card.label = el('span', 'jh-label');
    card.chip = el('span', 'jh-chip');
    card.badge = el('span', 'jh-badge', 'REVIEW REQUIRED');
    head.appendChild(card.label);
    head.appendChild(card.chip);
    head.appendChild(card.badge);
    card.root.appendChild(head);
    card.area = el('textarea', 'jh-draft');
    card.area.rows = 6;
    card.root.appendChild(card.area);
    card.count = el('p', 'jh-count');
    card.root.appendChild(card.count);
    card.error = el('p', 'jh-error');
    card.root.appendChild(card.error);
    var row = el('div', 'jh-actions');
    card.insertBtn = el('button', 'jh-btn', 'Insert into form');
    card.acceptBtn = el('button', 'jh-btn jh-primary', 'Accept');
    card.rejectBtn = el('button', 'jh-btn', 'Reject');
    [card.insertBtn, card.acceptBtn, card.rejectBtn].forEach(function (b) { b.type = 'button'; row.appendChild(b); });
    card.root.appendChild(row);
    card.note = el('p', 'jh-status');
    card.root.appendChild(card.note);

    on(card.area, 'input', function () { card.edited = true; updateCount(card); });
    on(card.insertBtn, 'click', function () { insertDraft(card); });
    on(card.acceptBtn, 'click', function () { acceptDraft(card); });
    on(card.rejectBtn, 'click', function () { rejectDraft(card); });
    return card;
  }

  function updateCount(card) {
    var n = card.area.value.length;
    var max = card.view && typeof card.view.maxLength === 'number' ? card.view.maxLength : 0;
    card.count.textContent = n + (max > 0 ? ' / ' + max : '') + ' characters';
  }

  function updateCard(card, view) {
    card.view = view;
    var status = String(view.status);
    var review = status === 'needs_review';
    var text = (review || status === 'accepted') && typeof view.draft === 'string';
    card.label.textContent = view.fieldLabel || '(no label)';
    card.chip.textContent = STATUS_TEXT[status] || status;
    card.chip.className = 'jh-chip jh-chip-' + status;
    card.badge.hidden = !review;
    card.area.hidden = !text;
    card.count.hidden = !text;
    if (typeof view.maxLength === 'number' && view.maxLength > 0) card.area.maxLength = view.maxLength;
    card.area.readOnly = status === 'accepted';
    if (text && (!card.edited || status === 'accepted') && card.area.value !== view.draft) card.area.value = view.draft;
    if (status === 'accepted') card.edited = false;
    updateCount(card);
    card.error.hidden = status !== 'failed';
    card.error.textContent = status === 'failed' ? (view.error || 'The draft failed.') : '';
    card.insertBtn.hidden = !text;
    card.acceptBtn.hidden = !review;
    card.rejectBtn.hidden = !review;
  }

  function renderDrafts(rows) {
    var visible = rows.filter(function (r) { return r && typeof r.id === 'string' && r.status !== 'cancelled'; }).slice(0, MAX_CARDS);
    var keep = new Set(visible.map(function (r) { return r.id; }));
    cards.forEach(function (card, id) {
      if (keep.has(id)) return;
      cardList.removeChild(card.root);
      cards.delete(id);
    });
    visible.forEach(function (view) {
      var card = cards.get(view.id);
      if (!card) {
        card = makeCard(view.id);
        cards.set(view.id, card);
        cardList.appendChild(card.root);
      }
      updateCard(card, view);
    });
    renderFields();
  }

  function setBusy(card, busy) {
    card.busy = busy;
    card.insertBtn.disabled = busy;
    card.acceptBtn.disabled = busy;
    card.rejectBtn.disabled = busy;
  }

  /** User click only: writes the textarea text into the page field. */
  function insertDraft(card) {
    if (blocked) { card.note.textContent = 'Not inserted: this is not an application form.'; return; }
    scanned = engine.extractFields(document);
    var target = scanned.filter(function (f) { return f.fieldId === card.view.fieldId; })[0];
    if (!target || String(target.label || '').trim() !== String(card.view.fieldLabel || '').trim()) {
      card.note.textContent = 'Not inserted: the form changed. Rescan and try again.';
      renderFields();
      return;
    }
    var done = engine.setNarrativeText(document, target.fieldId, card.area.value);
    card.inserted = done.ok === true;
    card.note.textContent = done.ok ? 'Inserted. Review it on the form before you submit.' : 'Not inserted: ' + done.reason + '.';
    scanned = engine.extractFields(document);
    renderFields();
  }

  function errorText(res, fallback) {
    var b = res && res.ok === true && res.body && typeof res.body === 'object' ? res.body : null;
    return b && typeof b.error === 'string' && b.error ? b.error : fallback;
  }

  function acceptDraft(card) {
    var text = card.area.value;
    if (text.trim() === '') { card.note.textContent = 'There is no text to accept.'; return; }
    setBusy(card, true);
    relay({ type: 'jobhunt:apply', op: 'accept', body: { id: card.id, text: text } }).then(function (res) {
      var view = okBody(res);
      if (view && view.status === 'accepted') {
        updateCard(card, view);
        card.note.textContent = 'Accepted. Nothing was submitted.';
        renderFields();
      } else {
        card.note.textContent = errorText(res, 'Could not accept the draft.');
      }
      setBusy(card, false);
    });
  }

  function rejectDraft(card) {
    setBusy(card, true);
    relay({ type: 'jobhunt:apply', op: 'reject', body: { id: card.id } }).then(function (res) {
      var view = okBody(res);
      if (view) {
        cardList.removeChild(card.root);
        cards.delete(card.id);
        renderFields();
      } else {
        card.note.textContent = errorText(res, 'Could not reject the draft.');
        setBusy(card, false);
      }
    });
  }

  function pasteCover() {
    if (blocked || !hasCoverText()) return;
    scanned = engine.extractFields(document);
    var target = coverTextField();
    if (!target) {
      pasteResult.textContent = 'No empty cover letter text box found on this page.';
      renderFields();
      renderPaste();
      return;
    }
    var done = engine.setNarrativeText(document, target.fieldId, artifacts.coverLetterText);
    if (done.ok) pasted.add(target.fieldId);
    pasteResult.textContent = done.ok ? 'Pasted your existing cover letter. Review it before you submit.' : 'Not pasted: ' + done.reason + '.';
    scanned = engine.extractFields(document);
    renderFields();
    renderPaste();
  }

  /** Only a folder the service offered as a candidate for this page can be chosen. */
  function isCandidate(dir) {
    if (typeof dir !== 'string' || dir === '' || !artifacts || artifacts.status !== 'ambiguous' || !Array.isArray(artifacts.candidates)) return false;
    return artifacts.candidates.some(function (c) { return !!c && c.dir === dir; });
  }

  function useFolder() {
    var dir = pickSelect.value;
    if (!isCandidate(dir)) return;
    pickBtn.disabled = true;
    loadContext(dir, true).then(function (ok) {
      pickBtn.disabled = false;
      return ok ? afterContext(true) : undefined;
    });
  }

  function rescan() {
    scan();
    return loadContext().then(function (ok) { return ok ? afterContext(false) : undefined; });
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
    lastWarnings = warnings.slice(0, 50);
    saveAfterFill(lastWarnings);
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

  on(toggle, 'click', function () {
    body.hidden = !body.hidden;
    toggle.textContent = body.hidden ? 'Show' : 'Hide';
  });
  on(rescanBtn, 'click', function () { rescan(); });
  on(fillBtn, 'click', function () { fill(); });
  on(attachResumeBtn, 'click', function () { attach('resume_file', artifacts && artifacts.resumeFile, attachResumeBtn); });
  on(attachCoverBtn, 'click', function () { attach('cover_letter_file', artifacts && artifacts.coverLetterFile, attachCoverBtn); });
  on(pasteBtn, 'click', function () { pasteCover(); });
  on(pickBtn, 'click', function () { useFolder(); });
  on(refreshBtn, 'click', function () { refreshDrafts(); });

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
      (document.body || document.documentElement).appendChild(host);
      rescan();
      return;
    }
    // Single-page apps render late and nothing here watches the DOM, so look again a few times.
    if (n < RETRY_DELAYS.length) setTimeout(function () { attempt(n + 1); }, RETRY_DELAYS[n]);
  }
  attempt(0);
})();
