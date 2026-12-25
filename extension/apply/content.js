// In-page apply panel. Reads the form, fills only deterministic exact-match
// fields from the local Apply Profile and attaches the per-job PDFs.
// It also keeps the application record, queues written answers for Claude Code and shows drafts for review.
// It never submits, never marks an application submitted, never calls a model, never inserts a draft on its own and
// never solves captchas. It clicks the page's own Apply / Next controls only in Autopilot mode (opt-in, see
// autopilot.js), and never a control that could submit.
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
    icims: 'iCIMS', smartrecruiters: 'SmartRecruiters', indeed: 'Indeed', linkedin: 'LinkedIn Easy Apply', generic: 'Unrecognised site',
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
    posting: 'Open the application form yourself and rescan, or turn on Autopilot to have Jobhunt open it.',
    unknown: 'Open the application form, then rescan.',
  };
  var NOTE_TEXT = { 'captcha-present': 'A captcha is on this page. Complete it yourself.' };
  var HIDDEN_NOTES = ['apply-link-present'];
  var RETRY_DELAYS = [1500, 4000, 9000];
  var POLL_MS = 5000;
  var FOLLOW_MS = 1500;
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
  var resumeData = null;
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
    '  --jh-surface: #ffffff;',
    '  --jh-surface-2: #f2f2ef;',
    '  --jh-line: #e8e8e4;',
    '  --jh-ink: #18181a;',
    '  --jh-muted: #555551;',
    '  --jh-accent: #3f3f43;',
    '  --jh-accent-ink: #2b2b2e;',
    '  --jh-accent-soft: #efefed;',
    '  --jh-on-accent: #ffffff;',
    '  --jh-coral: #ff5470;',
    '  --jh-coral-soft: #ffe3e8;',
    '  --jh-coral-ink: #b3173a;',
    '  --jh-sun: #ffb300;',
    '  --jh-sun-soft: #fff1cc;',
    '  --jh-sun-ink: #8a5a00;',
    '  --jh-mint: #10c29a;',
    '  --jh-mint-soft: #d9f7ee;',
    '  --jh-mint-ink: #08694f;',
    '  --jh-shadow: 0 1px 2px rgba(24, 24, 26, 0.06), 0 14px 34px -10px rgba(24, 24, 26, 0.28);',
    '  --jh-ease: cubic-bezier(0.23, 1, 0.32, 1);',
    '  color-scheme: light;',
    '  display: block;',
    '  position: fixed;',
    '  top: 16px;',
    '  right: 16px;',
    '  z-index: 2147483647;',
    '  width: min(344px, calc(100vw - 32px));',
    '}',
    '',
    // The painted box is an element inside the shadow root: a page stylesheet aimed at div can restyle the host, not this.
    '.jh-panel {',
    '  max-height: calc(100vh - 32px);',
    '  overflow: auto;',
    '  overscroll-behavior: contain;',
    '  box-sizing: border-box;',
    '  background-color: var(--jh-surface);',
    '  color: var(--jh-ink);',
    '  border: 1px solid var(--jh-line);',
    '  border-radius: 18px;',
    '  box-shadow: var(--jh-shadow);',
    '  font: 13px/1.45 -apple-system, BlinkMacSystemFont, \'Segoe UI\', system-ui, Roboto, sans-serif;',
    '  letter-spacing: normal;',
    '  text-align: left;',
    '  -webkit-font-smoothing: antialiased;',
    '  scrollbar-width: none;',
    '  -ms-overflow-style: none;',
    '  transform-origin: top right;',
    '  animation: jh-in 260ms var(--jh-ease) both;',
    '}',
    '',
    '.jh-panel::-webkit-scrollbar { display: none; width: 0; height: 0; }',
    // Sticky fade at the bottom edge: the only hint that the panel scrolls, in place of a scrollbar.
    '.jh-panel::after { content: \'\'; position: sticky; bottom: 0; display: block; height: 28px; margin-top: -28px; background: linear-gradient(to bottom, transparent, var(--jh-surface)); pointer-events: none; }',
    '',
    '@media (prefers-color-scheme: dark) {',
    '  :host {',
    '    --jh-surface: #1a1a1c;',
    '    --jh-surface-2: #202023;',
    '    --jh-line: #2c2c31;',
    '    --jh-ink: #ededeb;',
    '    --jh-muted: #a8a8a3;',
    '    --jh-accent: #d4d4d0;',
    '    --jh-accent-ink: #e4e4e0;',
    '    --jh-accent-soft: #242428;',
    '    --jh-on-accent: #111112;',
    '    --jh-coral: #ff6f87;',
    '    --jh-coral-soft: #3d2026;',
    '    --jh-coral-ink: #ff8aa0;',
    '    --jh-sun: #ffc233;',
    '    --jh-sun-soft: #3a2f17;',
    '    --jh-sun-ink: #ffc233;',
    '    --jh-mint: #2fd9b1;',
    '    --jh-mint-soft: #15352f;',
    '    --jh-mint-ink: #2fd9b1;',
    '    --jh-shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 16px 38px -10px rgba(0, 0, 0, 0.7);',
    '    color-scheme: dark;',
    '  }',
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
    '::selection { background: var(--jh-accent-soft); color: var(--jh-ink); }',
    '[hidden] { display: none !important; }',
    'p { margin: 0; }',
    'ul { margin: 0; padding: 0; list-style: none; }',
    '.jh-status:empty, .jh-note:empty, .jh-count:empty, .jh-error:empty, .jh-result:empty, .jh-warnings:empty,',
    '.jh-notes:empty, .jh-cards:empty, .jh-fields:empty, .jh-handoff:empty { display: none; }',
    '',
    // header
    '.jh-head {',
    '  position: sticky;',
    '  top: 0;',
    '  z-index: 1;',
    '  display: flex;',
    '  align-items: center;',
    '  gap: 10px;',
    '  padding: 12px 12px 12px 14px;',
    '  background: var(--jh-surface);',
    '  border-bottom: 1px solid var(--jh-line);',
    '}',
    '.jh-collapsed .jh-head { border-bottom-color: transparent; }',
    '.jh-title { white-space: nowrap; }',
    '.jh-auto { display: flex; align-items: center; gap: 10px; }',
    '.jh-auto-label { flex: 1; font-size: 12.5px; font-weight: 600; }',
    '.jh-switch { position: relative; flex: none; width: 34px; height: 20px; padding: 0; border: 0; border-radius: 999px; background: var(--jh-line); cursor: pointer; transition: background-color 160ms var(--jh-ease); }',
    '.jh-switch[aria-checked=\'true\'] { background: var(--jh-mint); }',
    '.jh-switch:focus-visible { outline: 2px solid var(--jh-accent); outline-offset: 2px; }',
    '.jh-knob { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,0.3); transition: transform 160ms var(--jh-ease); }',
    '.jh-switch[aria-checked=\'true\'] .jh-knob { transform: translateX(14px); }',
    '.jh-auto-status { font-size: 12px; color: var(--jh-muted); overflow-wrap: anywhere; }',
    '.jh-auto-status[data-state=\'busy\'] { color: var(--jh-ink); }',
    '.jh-auto-status[data-state=\'pause\'] { color: var(--jh-sun-ink); }',
    '.jh-auto-status[data-state=\'done\'] { color: var(--jh-mint-ink); }',
    '.jh-auto-status[data-state=\'error\'] { color: var(--jh-coral-ink); }',
    '.jh-auto-status:empty { display: none; }',
    '.jh-queue { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 10px; background: var(--jh-surface-2); }',
    '.jh-queue-line { font-size: 12.5px; line-height: 1.4; overflow-wrap: anywhere; }',
    '.jh-queue-line b { font-weight: 600; }',
    '.jh-queue-actions { display: flex; gap: 8px; }',
    '.jh-chip { display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 9px; border-radius: 999px; background: var(--jh-surface-2); color: var(--jh-muted); font-size: 11.5px; font-weight: 500; white-space: nowrap; }',
    '.jh-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--jh-muted); }',
    '.jh-chip[data-state=\'ok\'] .jh-dot, .jh-dot[data-state=\'ok\'] { background: var(--jh-mint); }',
    '.jh-chip[data-state=\'warn\'] .jh-dot, .jh-dot[data-state=\'warn\'] { background: var(--jh-sun); }',
    '.jh-chip[data-state=\'error\'] .jh-dot, .jh-dot[data-state=\'error\'] { background: var(--jh-coral); }',
    // Minimized: the panel becomes a small pill; the whole pill restores it.
    '.jh-min { width: fit-content; margin-left: auto; border-radius: 999px; overflow: hidden; max-height: none; cursor: pointer; }',
    '.jh-min::after { display: none; }',
    '.jh-min .jh-head { border-bottom: 0; padding: 7px 8px 7px 8px; gap: 8px; }',
    '.jh-min .jh-mark { width: 22px; height: 22px; }',
    '.jh-min .jh-title { flex: none; font-size: 13px; }',
    '.jh-min .jh-title span, .jh-min .jh-chip-text { display: none; }',
    '.jh-min .jh-chip { padding: 0 7px; background: transparent; }',
    '.jh-mark { flex: none; width: 26px; height: 26px; display: block; }',
    '.jh-title { flex: 1; min-width: 0; font-size: 14px; font-weight: 650; letter-spacing: -0.01em; }',
    '.jh-title span { color: var(--jh-muted); font-weight: 500; }',
    '',
    '.jh-body { display: flex; flex-direction: column; gap: 12px; padding: 14px 14px 30px; animation: jh-fade 180ms var(--jh-ease) both; }',
    '',
    // copy
    '.jh-note { color: var(--jh-muted); font-size: 12px; line-height: 1.5; text-wrap: pretty; }',
    '.jh-status { color: var(--jh-muted); font-size: 12px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }',
    '.jh-body > .jh-status { color: var(--jh-ink); font-size: 12.5px; font-weight: 500; }',
    '.jh-stage {',
    '  display: flex;',
    '  align-items: center;',
    '  gap: 8px;',
    '  width: fit-content;',
    '  max-width: 100%;',
    '  padding: 5px 11px 5px 9px;',
    '  background: var(--jh-mint-soft);',
    '  color: var(--jh-mint-ink);',
    '  border-radius: 14px;',
    '  font-size: 12px;',
    '  font-weight: 650;',
    '  transition: background-color 140ms ease, color 140ms ease;',
    '}',
    '.jh-stage::before { content: \'\'; flex: none; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }',
    '.jh-stage.jh-blocked { background: var(--jh-sun-soft); color: var(--jh-sun-ink); }',
    '',
    // callouts
    '.jh-handoff, .jh-warning {',
    '  padding: 9px 12px;',
    '  background: var(--jh-sun-soft);',
    '  color: var(--jh-sun-ink);',
    '  border: 1px solid color-mix(in srgb, var(--jh-sun) 38%, transparent);',
    '  border-radius: 10px;',
    '  font-size: 12px;',
    '  line-height: 1.5;',
    '  text-wrap: pretty;',
    '}',
    '.jh-gate { background: var(--jh-coral-soft); color: var(--jh-coral-ink); border-color: color-mix(in srgb, var(--jh-coral) 38%, transparent); }',
    '.jh-notes { display: flex; flex-direction: column; gap: 6px; }',
    // Review list: the knock-out and screening questions, one quiet row each.
    '.jh-flags { display: flex; flex-direction: column; gap: 4px; padding: 10px 0 0; border-top: 1px solid var(--jh-line); }',
    '.jh-flags:not(:has(.jh-flag)) { display: none; }',
    '.jh-flags-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 0 2px 4px; }',
    '.jh-flags-title { font-size: 13px; font-weight: 650; letter-spacing: -0.005em; }',
    '.jh-flags-count { font-size: 11.5px; color: var(--jh-muted); font-variant-numeric: tabular-nums; }',
    '.jh-warnings { display: flex; flex-direction: column; gap: 2px; }',
    '.jh-flag { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 10px; row-gap: 2px; align-items: baseline; padding: 8px 10px; border-radius: 10px; background: var(--jh-surface-2); cursor: pointer; transition: background-color 140ms ease; }',
    '.jh-flag:focus-visible { outline: 2px solid var(--jh-accent); outline-offset: 2px; }',
    '.jh-flag-kind { grid-column: 1; font-size: 11px; font-weight: 600; color: var(--jh-muted); }',
    '.jh-flag-tag { grid-column: 2; grid-row: 1; justify-self: end; max-width: 150px; padding: 1px 8px; border-radius: 999px; background: var(--jh-surface); border: 1px solid var(--jh-line); font-size: 11px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    '.jh-flag-tag[data-tone=\'blank\'] { background: var(--jh-sun-soft); border-color: transparent; color: var(--jh-sun-ink); }',
    '.jh-flag-tag[data-tone=\'hand\'] { background: var(--jh-coral-soft); border-color: transparent; color: var(--jh-coral-ink); }',
    '.jh-flag-q { grid-column: 1 / -1; font-size: 12.5px; line-height: 1.4; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; text-wrap: pretty; }',
    '.jh-flag-why { grid-column: 1 / -1; font-size: 12px; line-height: 1.5; color: var(--jh-muted); text-wrap: pretty; }',
    '.jh-flag-why[hidden] { display: none; }',
    '.jh-flag.jh-open .jh-flag-q { -webkit-line-clamp: unset; display: block; }',
    '@media (hover: hover) and (pointer: fine) {',
    '  .jh-flag:hover { background: var(--jh-accent-soft); }',
    '}',
    '.jh-gate { font-size: 11.5px; }',
    '',
    // actions + buttons
    '.jh-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
    '.jh-actions > .jh-btn:not(.jh-small) { flex: 1 1 auto; }',
    '.jh-actions > .jh-primary { flex-grow: 2; }',
    '.jh-btn {',
    '  appearance: none;',
    '  display: inline-flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  height: 32px;',
    '  padding: 0 13px;',
    '  background: var(--jh-surface-2);',
    '  color: var(--jh-ink);',
    '  border: 1px solid var(--jh-line);',
    '  border-radius: 9px;',
    '  font-size: 12.5px;',
    '  font-weight: 600;',
    '  line-height: 1;',
    '  white-space: nowrap;',
    '  cursor: pointer;',
    '  -webkit-tap-highlight-color: transparent;',
    '  transition: transform 140ms var(--jh-ease), background-color 140ms ease, border-color 140ms ease, color 140ms ease;',
    '}',
    '.jh-btn:active:not(:disabled) { transform: scale(0.97); }',
    '.jh-btn:focus-visible, .jh-select:focus-visible { outline: 2px solid var(--jh-accent); outline-offset: 2px; }',
    '.jh-btn:disabled { opacity: 0.45; cursor: not-allowed; }',
    '.jh-primary { background: var(--jh-accent); color: var(--jh-on-accent); border-color: var(--jh-accent); }',
    '.jh-small { height: 26px; padding: 0 10px; border-radius: 8px; font-size: 12px; }',
    '.jh-ghost { background: transparent; border-color: transparent; color: var(--jh-muted); }',
    '@media (hover: hover) and (pointer: fine) {',
    '  .jh-btn:hover:not(:disabled) { background: var(--jh-accent-soft); border-color: color-mix(in srgb, var(--jh-ink) 16%, var(--jh-line)); }',
    '  .jh-primary:hover:not(:disabled) { background: var(--jh-accent-ink); border-color: var(--jh-accent-ink); }',
    '  .jh-ghost:hover:not(:disabled) { background: var(--jh-accent-soft); border-color: transparent; color: var(--jh-ink); }',
    '}',
    '',
    '.jh-result { padding: 9px 12px; background: var(--jh-surface-2); border: 1px solid var(--jh-line); border-radius: 10px; font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; }',
    '',
    // artifact + written groups
    '.jh-artifacts, .jh-written { display: flex; flex-direction: column; gap: 8px; padding-top: 12px; border-top: 1px solid var(--jh-line); }',
    '.jh-select {',
    '  flex: 1 1 140px;',
    '  min-width: 0;',
    '  height: 32px;',
    '  padding: 0 8px;',
    '  background: var(--jh-surface);',
    '  color: var(--jh-ink);',
    '  border: 1px solid var(--jh-line);',
    '  border-radius: 9px;',
    '  font-size: 12.5px;',
    '}',
    '.jh-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }',
    '.jh-subtitle { font-size: 13px; font-weight: 650; letter-spacing: -0.005em; }',
    '',
    // draft cards
    '.jh-cards { display: flex; flex-direction: column; gap: 8px; }',
    '.jh-card { padding: 11px; background: var(--jh-surface-2); border: 1px solid var(--jh-line); border-radius: 12px; animation: jh-rise 220ms var(--jh-ease) both; }',
    '.jh-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px; }',
    '.jh-card-head .jh-label { flex: 1 1 100%; }',
    '.jh-chip {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 6px;',
    '  padding: 2px 9px 2px 7px;',
    '  background: var(--jh-surface);',
    '  color: var(--jh-muted);',
    '  border: 1px solid var(--jh-line);',
    '  border-radius: 999px;',
    '  font-size: 11px;',
    '  font-weight: 650;',
    '}',
    '.jh-chip::before { content: \'\'; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }',
    '.jh-chip-queued::before, .jh-chip-drafting::before { animation: jh-pulse 1.4s ease-in-out infinite; }',
    '.jh-chip-accepted { background: var(--jh-mint-soft); color: var(--jh-mint-ink); border-color: transparent; }',
    '.jh-chip-failed { background: var(--jh-coral-soft); color: var(--jh-coral-ink); border-color: transparent; }',
    '.jh-badge { padding: 2px 8px; background: var(--jh-sun-soft); color: var(--jh-sun-ink); border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; }',
    '.jh-draft {',
    '  display: block;',
    '  width: 100%;',
    '  min-height: 104px;',
    '  padding: 9px 10px;',
    '  background: var(--jh-surface);',
    '  color: var(--jh-ink);',
    '  border: 1px solid var(--jh-line);',
    '  border-radius: 9px;',
    '  caret-color: var(--jh-coral);',
    '  font-size: 12.5px;',
    '  line-height: 1.55;',
    '  resize: vertical;',
    '  transition: border-color 140ms ease;',
    '}',
    '.jh-draft:focus-visible { outline: 2px solid var(--jh-accent); outline-offset: 1px; border-color: transparent; }',
    '.jh-draft[readonly] { min-height: 56px; field-sizing: content; background: transparent; color: var(--jh-muted); resize: none; }',
    '.jh-count { margin: 6px 0 8px; color: var(--jh-muted); font-size: 11px; font-variant-numeric: tabular-nums; text-align: right; }',
    '.jh-error { margin: 0 0 8px; color: var(--jh-coral-ink); font-size: 12px; }',
    '',
    // field list
    '.jh-fieldbox { padding-top: 12px; border-top: 1px solid var(--jh-line); }',
    '.jh-fieldsummary {',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  gap: 8px;',
    '  list-style: none;',
    '  cursor: pointer;',
    '  font-size: 13px;',
    '  font-weight: 650;',
    '  letter-spacing: -0.005em;',
    '  font-variant-numeric: tabular-nums;',
    '}',
    '.jh-fieldsummary::-webkit-details-marker { display: none; }',
    '.jh-fieldsummary::after { content: \'\'; width: 7px; height: 7px; border-right: 1.5px solid var(--jh-muted); border-bottom: 1.5px solid var(--jh-muted); transform: translateY(-2px) rotate(45deg); transition: transform 180ms var(--jh-ease); }',
    '.jh-fieldbox[open] > .jh-fieldsummary::after { transform: translateY(1px) rotate(-135deg); }',
    '.jh-fieldsummary:focus-visible { outline: 2px solid var(--jh-accent); outline-offset: 3px; border-radius: 4px; }',
    '.jh-fields { margin-top: 6px; }',
    '.jh-row { position: relative; display: flex; flex-direction: column; gap: 1px; padding: 9px 0 9px 17px; border-bottom: 1px solid var(--jh-line); }',
    '.jh-row:last-child { border-bottom: 0; }',
    '.jh-row::before { content: \'\'; position: absolute; left: 3px; top: 14px; width: 7px; height: 7px; border-radius: 50%; background: var(--jh-line); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--jh-muted) 45%, transparent); }',
    '.jh-conf-exact::before { background: var(--jh-mint); box-shadow: none; }',
    '.jh-conf-ambiguous::before { background: var(--jh-sun); box-shadow: none; }',
    '.jh-row.jh-review::before { background: var(--jh-coral); box-shadow: none; }',
    '.jh-label { font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere; }',
    '.jh-meta { color: var(--jh-muted); font-size: 11px; overflow-wrap: anywhere; }',
    '',
    '@keyframes jh-in { from { opacity: 0; transform: translateY(-6px) scale(0.985); } }',
    '@keyframes jh-fade { from { opacity: 0; } }',
    '@keyframes jh-rise { from { opacity: 0; transform: translateY(6px); } }',
    '@keyframes jh-pulse { 50% { opacity: 0.3; } }',
    '@media (prefers-reduced-motion: reduce) {',
    '  .jh-panel, .jh-body, .jh-card { animation: jh-fade 160ms ease both; }',
    '  .jh-chip::before { animation: none !important; }',
    '  .jh-btn:active:not(:disabled) { transform: none; }',
    '}',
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
  // Inline and important, so a page rule for div cannot move, hide or resize the panel.
  [['position', 'fixed'], ['top', '16px'], ['right', '16px'], ['z-index', '2147483647'], ['display', 'block'], ['width', 'min(344px, calc(100vw - 32px))']].forEach(function (d) { host.style.setProperty(d[0], d[1], 'important'); });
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

  var SVG_NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, parent) {
    var node = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(node);
    return node;
  }

  /** The Job Hunt mark (src/web/brand/favicon.svg), drawn rather than fetched so no page CSP can block it. */
  function brandMark() {
    var root = svg('svg', { 'class': 'jh-mark', viewBox: '0 0 512 512', 'aria-hidden': 'true', focusable: 'false' });
    var defs = svg('defs', {}, root);
    var grad = svg('linearGradient', { id: 'jh-mark-g', x1: '0', y1: '0', x2: '1', y2: '1' }, defs);
    svg('stop', { offset: '0', 'stop-color': '#3f3f43' }, grad);
    svg('stop', { offset: '1', 'stop-color': '#1a1a1c' }, grad);
    svg('rect', { width: '512', height: '512', rx: '116', fill: 'url(#jh-mark-g)' }, root);
    svg('path', { d: 'M192 196v-24a24 24 0 0 1 24-24h80a24 24 0 0 1 24 24v24', fill: 'none', stroke: '#FFF8EC', 'stroke-width': '28', 'stroke-linecap': 'round' }, root);
    svg('rect', { x: '96', y: '196', width: '320', height: '208', rx: '36', fill: '#FFF8EC' }, root);
    var star = svg('g', { stroke: '#FF5470', 'stroke-width': '22', 'stroke-linecap': 'round' }, root);
    svg('path', { d: 'M256 242v96' }, star);
    svg('path', { d: 'M214 266l84 48' }, star);
    svg('path', { d: 'M298 266l-84 48' }, star);
    svg('path', { d: 'M400 62q4 46 50 50-46 4-50 50-4-46-50-50 46-4 50-50z', fill: '#FFB300' }, root);
    return root;
  }

  var head = el('div', 'jh-head');
  head.appendChild(brandMark());
  var title = el('strong', 'jh-title', 'Jobhunt');
  head.appendChild(title);
  // One status for the whole extension: whether the Jobhunt bridge (LinkedIn tab and service) is reachable.
  var bridgeChip = el('span', 'jh-chip');
  bridgeChip.setAttribute('data-state', 'idle');
  bridgeChip.appendChild(el('i', 'jh-dot'));
  var bridgeText = el('span', 'jh-chip-text', 'Checking');
  bridgeChip.appendChild(bridgeText);
  head.appendChild(bridgeChip);
  var toggle = el('button', 'jh-btn jh-small jh-ghost', 'Minimize');
  toggle.type = 'button';
  toggle.setAttribute('aria-label', 'Minimize the Jobhunt panel');
  head.appendChild(toggle);
  panel.appendChild(head);

  var body = el('div', 'jh-body');
  panel.appendChild(body);

  var apRow = el('div', 'jh-auto');
  var apSwitch = el('button', 'jh-switch');
  apSwitch.type = 'button';
  apSwitch.setAttribute('role', 'switch');
  apSwitch.setAttribute('aria-checked', 'false');
  apSwitch.setAttribute('aria-label', 'Autopilot');
  apSwitch.appendChild(el('i', 'jh-knob'));
  var apLabel = el('span', 'jh-auto-label', 'Autopilot');
  var apStopBtn = el('button', 'jh-btn jh-small', 'Stop');
  apStopBtn.type = 'button';
  apStopBtn.hidden = true;
  apRow.appendChild(apLabel);
  apRow.appendChild(apStopBtn);
  apRow.appendChild(apSwitch);
  body.appendChild(apRow);
  var apStatus = el('p', 'jh-auto-status', '');
  body.appendChild(apStatus);

  // The Apply Queue: jobs the job search pushed for the user to apply to, opened one after another.
  var qBox = el('div', 'jh-queue');
  qBox.hidden = true;
  var qLine = el('p', 'jh-queue-line', '');
  var qActions = el('div', 'jh-queue-actions');
  var qOpenBtn = el('button', 'jh-btn jh-small', 'Open next');
  var qStayBtn = el('button', 'jh-btn jh-small jh-ghost', 'Stay here');
  qOpenBtn.type = 'button';
  qStayBtn.type = 'button';
  qStayBtn.hidden = true;
  qActions.appendChild(qOpenBtn);
  qActions.appendChild(qStayBtn);
  qBox.appendChild(qLine);
  qBox.appendChild(qActions);
  body.appendChild(qBox);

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
  var descLine = el('p', 'jh-handoff jh-gate', '');
  descLine.hidden = true;
  body.appendChild(descLine);

  var actions = el('div', 'jh-actions');
  var rescanBtn = el('button', 'jh-btn', 'Rescan');
  var fillBtn = el('button', 'jh-btn', 'Fill mapped fields');
  rescanBtn.type = 'button';
  fillBtn.type = 'button';
  fillBtn.disabled = true;
  actions.appendChild(rescanBtn);
  actions.appendChild(fillBtn);
  var fillAllBtn = el('button', 'jh-btn jh-primary', 'Fill all');
  fillAllBtn.type = 'button';
  fillAllBtn.disabled = true;
  actions.appendChild(fillAllBtn);
  body.appendChild(actions);

  var resultBox = el('div', 'jh-result');
  body.appendChild(resultBox);
  var flagsBox = el('section', 'jh-flags');
  var flagsHead = el('div', 'jh-flags-head');
  flagsHead.appendChild(el('span', 'jh-flags-title', 'Check these answers'));
  var flagsCount = el('span', 'jh-flags-count');
  flagsHead.appendChild(flagsCount);
  flagsBox.appendChild(flagsHead);
  var warnBox = el('ul', 'jh-warnings');
  flagsBox.appendChild(warnBox);
  body.appendChild(flagsBox);

  var FLAG_KINDS = [
    [/sponsorship/i, 'Sponsorship'], [/work authorization/i, 'Work authorization'], [/years of experience/i, 'Experience'],
    [/\(degree\)/i, 'Degree'], [/salary/i, 'Salary'], [/work mode|relocation/i, 'Work mode'], [/different country/i, 'Country'],
  ];

  /** Turns an engine warning sentence into a quiet review row: kind, question, one status tag, and the detail on click. */
  function renderFlag(text) {
    var raw = String(text || '').replace(/^[^A-Za-z"]+/, '');
    var m = /^(KNOCK-OUT WARNING|KNOCK-OUT CHECK|STATUS-SCREEN WARNING): The form asks "(.*?)"(?=[ ,.(]|$)(.*)$/.exec(raw);
    var question = m ? m[2] : raw;
    var rest = m ? m[3] : '';
    var kind = 'Screening question';
    if (m && m[1] === 'STATUS-SCREEN WARNING') kind = 'Status screen';
    else {
      for (var k = 0; k < FLAG_KINDS.length; k++) {
        if (FLAG_KINDS[k][0].test(raw)) { kind = FLAG_KINDS[k][1]; break; }
      }
    }
    var tag = 'Check it fits';
    var tone = 'ok';
    var answer = /(?:Profile[^"]*?|answer): "([^"]*)"/.exec(rest);
    if (m && m[1] === 'STATUS-SCREEN WARNING' && !(answer && answer[1] !== '')) { tag = 'Answer by hand'; tone = 'hand'; }
    else if (/Left blank/i.test(rest)) { tag = 'Left blank'; tone = 'blank'; }
    else if (answer && answer[1] !== '') { tag = 'Profile: ' + answer[1]; }
    var why = rest.replace(/^[ ,.]+/, '').replace(/^\(.*?\)\.? ?/, '').replace(/^which names a different country than your profile( \([^)]*\))?\.? ?/, 'Names a different country than your profile. ')
      .replace(/^(?:Profile[^"]*|answer)[^"]*"[^"]*"\.? ?/i, '').replace(/^and the profile has no [a-z ]+ answer\.? ?/, '').replace(/^and /, '');
    why = why.charAt(0).toUpperCase() + why.slice(1);
    var row = el('li', 'jh-flag');
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-expanded', 'false');
    row.appendChild(el('span', 'jh-flag-kind', kind));
    var pill = el('span', 'jh-flag-tag', tag);
    pill.dataset.tone = tone;
    pill.title = tag;
    row.appendChild(pill);
    row.appendChild(el('span', 'jh-flag-q', question));
    var detail = el('span', 'jh-flag-why', why === '' ? 'Review this answer before you continue.' : why);
    detail.hidden = true;
    row.appendChild(detail);
    function toggle() {
      var open = row.classList.toggle('jh-open');
      detail.hidden = !open;
      row.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    on(row, 'click', toggle);
    on(row, 'keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } });
    return row;
  }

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

  // Work, education, skills and websites come from the matched tailored resume, one click per section.
  var resumeBox = el('div', 'jh-artifacts');
  resumeBox.hidden = true;
  var resumeHead = el('div', 'jh-section-head');
  resumeHead.appendChild(el('span', 'jh-subtitle', 'From your resume'));
  resumeBox.appendChild(resumeHead);
  var resumeActions = el('div', 'jh-actions');
  var resumeBtns = {};
  [['work', 'Work experience'], ['education', 'Education'], ['skills', 'Skills'], ['websites', 'Websites']].forEach(function (pair) {
    var b = el('button', 'jh-btn', pair[1]);
    b.type = 'button';
    b.hidden = true;
    resumeBtns[pair[0]] = b;
    resumeActions.appendChild(b);
  });
  resumeBox.appendChild(resumeActions);
  var resumeResult = el('p', 'jh-status');
  resumeBox.appendChild(resumeResult);
  body.appendChild(resumeBox);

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
  var refreshBtn = el('button', 'jh-btn jh-small jh-ghost', 'Refresh drafts');
  refreshBtn.type = 'button';
  draftHead.appendChild(refreshBtn);
  writtenBox.appendChild(draftHead);
  var draftStatus = el('p', 'jh-status');
  writtenBox.appendChild(draftStatus);
  var cardList = el('ul', 'jh-cards');
  writtenBox.appendChild(cardList);
  body.appendChild(writtenBox);

  var fieldBox = el('details', 'jh-fieldbox');
  var fieldSummary = el('summary', 'jh-fieldsummary', 'Detected fields');
  fieldBox.appendChild(fieldSummary);
  var list = el('ul', 'jh-fields');
  fieldBox.appendChild(list);
  body.appendChild(fieldBox);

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
    var named = adapters && adapters.companyOf ? adapters.companyOf(document) : '';
    if (named) return named.slice(0, 100);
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
      var row = el('li', 'jh-row jh-conf-' + (f.confidence === 'exact' || f.confidence === 'ambiguous' ? f.confidence : 'none') + (inserted.has(f.fieldId) ? ' jh-review' : ''));
      row.appendChild(el('span', 'jh-label', f.label || '(no label)'));
      var meta = f.kind + ' \u00b7 ' + f.confidence;
      if (f.required) meta += ' \u00b7 required';
      if (f.filled) meta += ' \u00b7 already filled';
      if (f.narrative) meta += ' \u00b7 written answer';
      if (pasted.has(f.fieldId)) meta += ' \u00b7 existing cover letter, review it';
      if (inserted.has(f.fieldId)) meta += ' \u00b7 REVIEW REQUIRED';
      var out = outcomes.get(f.fieldId);
      if (out) meta += ' \u00b7 ' + out.outcome + (out.reason ? ': ' + out.reason : '');
      row.appendChild(el('span', 'jh-meta', meta));
      list.appendChild(row);
    }
    fieldSummary.textContent = 'Detected fields \u00b7 ' + scanned.length;
    if (scanned.length > MAX_ROWS) list.appendChild(el('li', 'jh-row', '+' + (scanned.length - MAX_ROWS) + ' more'));
  }

  function renderStatus(extra) {
    var mapped = scanned.filter(function (f) { return f.confidence === 'exact' && f.kind !== 'unknown' && f.kind !== 'eeo' && f.kind !== 'status_screen'; }).length;
    var text = scanned.length + ' fields, ' + mapped + ' mapped';
    statusLine.textContent = extra ? text + '. ' + extra : text;
  }

  var DESC_MISSING_TEXT = 'No job description saved for this job, so written answers are not queued and the resume and cover letter could not be tailored. '
    + 'In Claude Code, save the posting (save_job_description), then press Rescan.';
  var NO_JOB_TEXT = 'No saved job matches this page, so written answers are not queued and the resume and cover letter could not be tailored. '
    + 'In Claude Code, save this posting (save_discovered_job, then save_job_description), then press Rescan.';
  var notFoundForced = false;
  function renderDescHint(forceMissing, forceNotFound) {
    if (forceNotFound === true) notFoundForced = true;
    var noJob = notFoundForced || (blocked === false && ctxJob === null);
    var noDesc = forceMissing === true || (blocked === false && ctxJob !== null && ctxJob.hasDescription !== true);
    descLine.hidden = !(noJob || noDesc);
    descLine.textContent = noJob ? NO_JOB_TEXT : noDesc ? DESC_MISSING_TEXT : '';
  }

  function renderStage() {
    stageLine.className = blocked ? 'jh-stage jh-blocked' : 'jh-stage';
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

  function resumeList(key) {
    if (!resumeData || typeof resumeData !== 'object') return [];
    var v = key === 'work' ? resumeData.experience : key === 'education' ? resumeData.education : key === 'skills' ? resumeData.skills : resumeData.websites;
    return Array.isArray(v) ? v : [];
  }

  var RESUME_LABEL = { work: 'Work experience', education: 'Education', skills: 'Skills', websites: 'Websites' };

  function renderResume() {
    var any = false;
    Object.keys(resumeBtns).forEach(function (key) {
      var n = resumeList(key).length;
      resumeBtns[key].hidden = n === 0;
      resumeBtns[key].disabled = blocked;
      resumeBtns[key].textContent = RESUME_LABEL[key] + ' (' + n + ')';
      if (n > 0) any = true;
    });
    resumeBox.hidden = !any;
  }

  function resumeSummary(key, res) {
    var label = RESUME_LABEL[key].toLowerCase();
    if (key === 'work' || key === 'education') {
      if (res.error) return 'Not filled: ' + res.error + '.';
      var total = resumeList(key).length;
      var parts = [];
      if (res.placed > 0) parts.push('Filled ' + res.placed + ' ' + label + ' entr' + (res.placed === 1 ? 'y' : 'ies'));
      if (res.present > 0) parts.push(res.present + ' already on the page');
      if (res.flagged > 0) parts.push(res.flagged + ' field(s) need you');
      var flagged = (res.details || []).filter(function (d) { return d.outcome === 'flagged' && d.reason; });
      var text = parts.length > 0 ? parts.join(', ') + '.' : 'Nothing to fill: no empty ' + label + ' block on this page.';
      if (res.remaining > 0) text += ' ' + res.remaining + ' more of ' + total + ': press the page\u2019s Add button, then press this again.';
      else if (res.placed === 0 && res.present === 0) text += ' Press the page\u2019s Add button first.';
      if (flagged.length > 0) text += ' ' + flagged.slice(0, 6).map(function (d) { return d.role + ': ' + d.reason; }).join('; ') + '.';
      return text;
    }
    if (key === 'skills') {
      if (res.error) return 'Not filled: ' + res.error + '.';
      return 'Typed ' + res.typed + ' skill(s) and pressed Enter after each' + (res.rejected > 0 ? ', ' + res.rejected + ' rejected' : '') + '. Check they were added.';
    }
    return 'Filled ' + res.filled + ' website(s)' + (res.present > 0 ? ', ' + res.present + ' already there' : '') + (res.added > 0 ? ', pressed Add ' + res.added + ' time(s)' : '') + (res.flagged > 0 ? ', ' + res.flagged + ' flagged' : '') + '.';
  }

  function fillResume(key) {
    if (blocked || resumeList(key).length === 0) return Promise.resolve();
    var btn = resumeBtns[key];
    btn.disabled = true;
    var list = resumeList(key);
    var work;
    if (key === 'skills') work = engine.addSkills(document, list);
    else work = Promise.resolve(key === 'websites' ? engine.fillWebsites(document, list) : engine.fillResumeSectionSlowly(document, key, list));
    return work.then(function (res) {
      resumeResult.textContent = resumeSummary(key, res || {});
      scanned = engine.extractFields(document);
      renderFields();
      renderStatus('');
    }).then(function () { btn.disabled = blocked; }, function () { btn.disabled = blocked; resumeResult.textContent = 'Not filled: the page rejected it.'; });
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
    flagsCount.textContent = '';
    resultBox.textContent = '';
    scanned = engine.extractFields(document);
    info = currentInfo();
    blocked = isBlocked(info, scanned.length);
    renderStage();
    renderResume();
    renderFields();
    renderStatus('');
    renderPaste();
  }

  function pageUrl() {
    var posting = adapters && adapters.postingUrl ? adapters.postingUrl(location) : '';
    return posting || location.origin + location.pathname;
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
    fillAllBtn.disabled = true;
    var dir = typeof dirOverride === 'string' && dirOverride !== '' ? dirOverride : chosenDir;
    var query = { url: pageUrl(), company: companyGuess() };
    if (dir !== '') query.dir = dir;
    return relay({ type: 'jobhunt:apply', op: 'context', query: query }).then(function (res) {
      var ctx = okBody(res);
      if (!ctx) {
        fillBtn.disabled = blocked || profile === null || scanned.length === 0;
    fillAllBtn.disabled = fillBtn.disabled;
        if (keepOnFailure) {
          attachResult.textContent = 'Could not use that folder.';
          return false;
        }
        profile = null;
        artifacts = null;
        resumeData = null;
        renderStatus('Jobhunt service not reachable.');
        renderArtifacts();
        renderResume();
        return false;
      }
      if (dir !== '') chosenDir = dir;
      profile = ctx.profile && typeof ctx.profile === 'object' ? ctx.profile : null;
      artifacts = ctx.artifacts && typeof ctx.artifacts === 'object' ? ctx.artifacts : null;
      ctxJob = ctx.job && typeof ctx.job === 'object' ? ctx.job : null;
      resumeData = ctx.resumeData && typeof ctx.resumeData === 'object' ? ctx.resumeData : null;
      var known = ctx.application && typeof ctx.application === 'object' ? ctx.application : null;
      if (known && typeof known.id === 'string' && known.id !== '' && applicationId === null) {
        applicationId = known.id;
        applicationLocked = known.status === 'submitted_manual' || known.status === 'skipped';
      }
      fillBtn.disabled = blocked || profile === null || scanned.length === 0;
    fillAllBtn.disabled = fillBtn.disabled;
      renderStatus(profile === null ? 'No Apply Profile saved yet.' : '');
      notFoundForced = false;
      renderDescHint(false);
      renderArtifacts();
      renderResume();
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
      if (res && res.ok === true && res.status === 409 && res.body && res.body.code === 'JOB_NOT_FOUND') {
        renderDescHint(false, true);
        return;
      }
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
      return ok ? afterContext(true).then(autoAttachResume) : undefined;
    });
  }

  function rescan() {
    refreshBridge();
    if (typeof refreshQueue === 'function') refreshQueue();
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
      if ((d.kind === 'eeo' || d.kind === 'status_screen') && d.outcome !== 'filled') blanked += 1;
    }
    resultBox.textContent = 'Filled ' + res.filled + ', flagged ' + res.flagged + ', skipped ' + res.skipped + '.'
      + (blanked > 0 ? ' ' + blanked + ' EEO or status question(s) not in your profile, left for you.' : '');
    clear(warnBox);
    var warnings = engine.knockoutWarnings(profile, scanned.map(function (f) { return { label: f.label, type: f.type, kind: f.kind }; }), document);
    for (var w = 0; w < warnings.length; w++) warnBox.appendChild(renderFlag(warnings[w]));
    flagsCount.textContent = warnings.length === 0 ? '' : warnings.length + (warnings.length === 1 ? ' question' : ' questions');
    lastWarnings = warnings.slice(0, 50);
    saveAfterFill(lastWarnings);
    renderFields();
    renderStatus('');
    return fillLists(res).then(autoAttachResume);
  }

  /** The page's pick lists, one after another: they answer only once the page has drawn their options. */
  function fillLists(res) {
    if (!scanned.some(function (f) { return f.type === 'combobox'; })) return Promise.resolve();
    return engine.fillPicklists(document, profile).then(function (lists) {
      lists.details.forEach(function (d) { outcomes.set(d.fieldId, d); });
      var flagged = res.flagged + lists.details.filter(function (d) { return d.outcome === 'flagged' && !res.details.some(function (r) { return r.fieldId === d.fieldId && r.outcome === 'flagged'; }); }).length;
      resultBox.textContent = 'Filled ' + (res.filled + lists.filled) + ', left ' + flagged + ' for you.';
      scanned = engine.extractFields(document);
      renderFields();
      renderStatus('');
    });
  }

  /** Where a resume section starts on the page, so Fill all can work top to bottom. */
  function sectionTop(key) {
    var re = { work: /^work experience$/i, education: /^education$/i, skills: /^skills$/i, websites: /^web ?sites?$/i }[key];
    var hs = document.querySelectorAll('h1, h2, h3, h4, h5, legend, [role="heading"]');
    for (var i = 0; i < hs.length; i++) {
      if (re.test(String(hs[i].textContent || '').replace(/\s+/g, ' ').trim())) return hs[i].getBoundingClientRect().top + window.scrollY;
    }
    return Infinity;
  }

  /** Fills every applicable box top to bottom: the mapped fields, the resume upload, then each resume section in page order. */
  function fillAll() {
    if (!profile || blocked) return Promise.resolve();
    fillAllBtn.disabled = true;
    var chain = fill();
    var keys = ['work', 'education', 'skills', 'websites'].filter(function (k) { return resumeList(k).length > 0; });
    var order = keys.map(function (k, i) { return { k: k, top: sectionTop(k), i: i }; })
      .sort(function (a, b) { return a.top === b.top ? a.i - b.i : a.top - b.top; });
    order.forEach(function (o) { chain = chain.then(function () { return fillResume(o.k); }); });
    return chain.then(function () { fillAllBtn.disabled = blocked || profile === null; }, function () { fillAllBtn.disabled = blocked || profile === null; });
  }

  /** Puts the matched folder's resume in the page's empty resume box without a separate click. Says nothing when there is no such box. */
  function autoAttachResume() {
    return attachArtifact('resume_file', artifacts && artifacts.resumeFile, true).then(function (msg) {
      if (msg) attachResult.textContent = msg;
    }, function () { /* the panel keeps working */ });
  }

  /**
   * Attaches the matched folder's file to the page's empty upload box of that kind. Resolves to the message for the panel.
   * With quiet set, a page with no such empty box says nothing, so filling a form never reports a missing box it did not ask for.
   */
  function attachArtifact(kind, fileName, quiet) {
    if (blocked || !artifacts || artifacts.status !== 'matched' || !artifacts.dir || !fileName) return Promise.resolve('');
    scanned = engine.extractFields(document);
    var fieldId = engine.findUpload(kind);
    if (fieldId === null) {
      return Promise.resolve(quiet ? '' : 'No empty ' + (kind === 'resume_file' ? 'resume' : 'cover letter') + ' upload field found on this page.');
    }
    return relay({ type: 'jobhunt:apply', op: 'artifact', query: { dir: artifacts.dir, file: fileName } }).then(function (res) {
      var file = okBody(res);
      if (!file) return 'Could not read the file from the Jobhunt service.';
      var done = engine.attachFile(document, fieldId, { fileName: file.fileName, mime: file.mime, base64: file.base64 });
      scanned = engine.extractFields(document);
      renderFields();
      return done.ok ? 'Attached ' + file.fileName + '.' : 'Not attached: ' + done.reason + '.';
    });
  }

  function attach(kind, fileName, button) {
    if (blocked || !artifacts || artifacts.status !== 'matched' || !artifacts.dir || !fileName) return;
    button.disabled = true;
    attachResult.textContent = 'Attaching...';
    attachArtifact(kind, fileName, false).then(function (msg) {
      attachResult.textContent = msg;
    }, function () {
      attachResult.textContent = 'Could not attach the file.';
    }).then(function () { button.disabled = blocked; });
  }

  // ---------------------------------------------------------------- autopilot

  var autopilot = window.__jobhuntAutopilot || null;
  var apOn = false;
  var apRunning = false;
  var apStopped = false;
  var AP_PAGE_STEPS = 12;
  var AP_RUN_STEPS = 30;
  var AP_RUN_WINDOW_MS = 20 * 60 * 1000;

  function apSay(text, state) {
    apStatus.textContent = text;
    apStatus.setAttribute('data-state', state || 'idle');
  }
  function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  /** Counts clicks across page loads, so a loop that keeps navigating still ends. */
  function apBudget() {
    return new Promise(function (resolve) {
      try {
        chrome.storage.local.get('jobhuntAutopilotRun', function (got) {
          var run = got && got.jobhuntAutopilotRun;
          var now = Date.now();
          if (!run || typeof run.ts !== 'number' || now - run.ts > AP_RUN_WINDOW_MS) run = { n: 0, ts: now };
          run.n += 1;
          try { chrome.storage.local.set({ jobhuntAutopilotRun: run }); } catch (e) { /* ignore */ }
          resolve(run.n <= AP_RUN_STEPS);
        });
      } catch (e) { resolve(true); }
    });
  }

  function pageSignature() {
    return location.href + '|' + engine.extractFields(document).map(function (f) { return f.fieldId + ':' + f.label; }).join(',');
  }

  function waitForChange(sig, tries) {
    if (tries <= 0) return Promise.resolve(false);
    return wait(700).then(function () {
      return pageSignature() !== sig ? true : waitForChange(sig, tries - 1);
    });
  }

  function apPause(text) { apSay(text, 'pause'); return undefined; }

  function apStep(n) {
    if (apStopped || !apOn) return apSay('Autopilot stopped.', 'idle');
    if (n >= AP_PAGE_STEPS) return apPause('Autopilot stopped after ' + AP_PAGE_STEPS + ' steps on this page. Take it from here.');

    if (info.stage === 'posting') {
      var apply = autopilot.findApply(document);
      if (!apply) return apPause('Could not find the Apply button. Open the form yourself.');
      var postingUrl = location.href;
      return apBudget().then(function (ok) {
        if (!ok) return apPause('Autopilot hit its step limit. Take it from here.');
        apSay('Opening the application...', 'busy');
        if (autopilot.press(apply.el) === false) return apPause('The Apply button changed. Open the form yourself.');
        return wait(2500).then(function () { return rescan(); }).then(function () {
          if (info.stage === 'posting' && location.href === postingUrl) return apPause('The Apply button did not open a form. Open it yourself.');
          return apStep(n + 1);
        });
      });
    }

    if (blocked) return apPause(HANDOFF_TEXT[info.stage] || HANDOFF_TEXT.unknown);
    if (!profile) return apPause('Could not reach the Jobhunt service, so nothing was filled. Check the bridge.');

    apSay('Filling this page...', 'busy');
    return fillAll().then(function () { return wait(900); }).then(function () {
      if (apStopped || !apOn) return apSay('Autopilot stopped.', 'idle');
      scanned = engine.extractFields(document);
      renderFields();
      renderStatus('');
      var todo = autopilot.needsYou(scanned);
      if (todo.text !== '') return apPause('Filled what it could. ' + todo.text + ' Finish these, then switch Autopilot off and on.');
      var next = autopilot.findAdvance(document);
      if (!next) {
        apSay(autopilot.hasSubmit(document)
          ? 'Everything it can fill is filled. Review the page and press Submit yourself.'
          : 'Everything it can fill is filled. Review the page.', 'done');
        return undefined;
      }
      var sig = pageSignature();
      return apBudget().then(function (ok) {
        if (!ok) return apPause('Autopilot hit its step limit. Take it from here.');
        apSay('Continuing: ' + next.label + '...', 'busy');
        if (autopilot.press(next.el) === false) return apPause('The "' + next.label + '" button changed. Take it from here.');
        return waitForChange(sig, 12).then(function (changed) {
          if (!changed) return apPause('The page did not move on after "' + next.label + '". It may be showing an error for you to fix.');
          return rescan().then(function () { return apStep(n + 1); });
        });
      });
    });
  }

  function apStart(skipRescan) {
    if (!apOn || apRunning || !autopilot) return;
    apRunning = true;
    apStopped = false;
    apStopBtn.hidden = false;
    var first = skipRescan === true ? Promise.resolve() : rescan();
    first.then(function () { return apStep(0); }).then(null, function () {
      apSay('Autopilot stopped on an error.', 'error');
    }).then(function () {
      apRunning = false;
      apStopBtn.hidden = true;
    });
  }

  function apSet(on, persist, skipRescan) {
    apOn = on === true;
    apSwitch.setAttribute('aria-checked', apOn ? 'true' : 'false');
    if (persist !== false) {
      try { chrome.storage.local.set({ jobhuntAutopilot: apOn }); } catch (e) { /* storage unavailable */ }
    }
    if (apOn) {
      apSay('', 'idle');
      apStart(skipRescan);
    } else {
      apStopped = true;
      apSay('', 'idle');
    }
  }

  on(apSwitch, 'click', function () { apSet(!apOn); });
  on(apStopBtn, 'click', function () { apStopped = true; apSay('Autopilot stopped.', 'idle'); });

  // ---- apply queue
  var queueLib = window.__jobhuntQueue || null;
  var Q_KEY = 'jobhuntQueueCurrent';
  var Q_AUTO_KEY = 'jobhuntQueueAutoOpen';
  var Q_COUNTDOWN_S = 8;
  var qState = { count: 0, current: null, next: null };
  var qDoneSent = false;
  var qTimer = null;

  function qLabel(item) {
    return item ? (item.company || 'a job') + (item.title ? ', ' + item.title : '') : '';
  }

  function qRender() {
    clear(qLine);
    qStayBtn.hidden = true;
    qOpenBtn.hidden = true;
    var n = qState.count;
    if (qState.current) {
      qLine.appendChild(document.createTextNode('In your queue: '));
      qLine.appendChild(el('b', '', qLabel(qState.current)));
      qLine.appendChild(document.createTextNode(n > 1 ? '. ' + (n - 1) + ' more after it.' : '. Nothing after it.'));
      qBox.hidden = false;
      return;
    }
    if (n > 0 && qState.next) {
      qLine.appendChild(document.createTextNode(n + ' waiting. Next: '));
      qLine.appendChild(el('b', '', qLabel(qState.next)));
      qOpenBtn.hidden = false;
      qBox.hidden = false;
      return;
    }
    qBox.hidden = true;
  }

  function qOpenNext() {
    if (qTimer) { clearTimeout(qTimer); qTimer = null; }
    qOpenBtn.disabled = true;
    relay({ type: 'jobhunt:queue-open', url: location.href }).then(function (res) {
      qOpenBtn.disabled = false;
      if (res && res.ok === true && res.opened === true) return;
      qLine.textContent = res && res.ok === true ? 'The queue is empty.' : 'Could not open the next job. Is the Jobhunt service running?';
      qStayBtn.hidden = true;
    });
  }

  function qCountdown(left) {
    if (left <= 0) { qTimer = null; qOpenNext(); return; }
    clear(qLine);
    qLine.appendChild(document.createTextNode('Opening '));
    qLine.appendChild(el('b', '', qLabel(qState.next)));
    qLine.appendChild(document.createTextNode(' in ' + left + 's.'));
    qOpenBtn.hidden = false;
    qOpenBtn.textContent = 'Open now';
    qStayBtn.hidden = false;
    qTimer = setTimeout(function () { qCountdown(left - 1); }, 1000);
  }

  function qAfterDone() {
    qRender();
    if (minimized) setMinimized(false, false);
    var done = qState.justDone;
    if (!qState.next) {
      qLine.textContent = (done ? qLabel(done) + ' is off the queue. ' : '') + 'Nothing else is queued.';
      qBox.hidden = false;
      return;
    }
    try {
      chrome.storage.local.get(Q_AUTO_KEY, function (got) {
        if (got && got[Q_AUTO_KEY] === false) {
          qLine.textContent = (done ? qLabel(done) + ' is off the queue. ' : '') + 'Next: ' + qLabel(qState.next) + '.';
          qOpenBtn.hidden = false;
          qBox.hidden = false;
          return;
        }
        qBox.hidden = false;
        qCountdown(Q_COUNTDOWN_S);
      });
    } catch (e) { qCountdown(Q_COUNTDOWN_S); }
  }

  /** On a confirmation page: the queued job it belongs to is done. The user pressed Submit; this only advances the queue. */
  function qCheckSubmitted(remembered) {
    if (!queueLib || !isTop || qDoneSent) return;
    var text = document.body ? (document.body.innerText || document.body.textContent || '') : '';
    if (!queueLib.looksSubmitted(text, engine.countFields(document))) return;
    var job = queueLib.pickCurrent(qState.current, remembered, location.href, Date.now());
    if (!job) return;
    qDoneSent = true;
    relay({ type: 'jobhunt:apply', op: 'queueDone', body: { jobId: job.jobId } }).then(function (res) {
      var body = okBody(res);
      if (!body) { qDoneSent = false; return; }
      try { chrome.storage.local.remove(Q_KEY); } catch (e) { /* storage unavailable */ }
      qState = { count: body.count | 0, current: null, next: body.next || null, justDone: body.job || job };
      qAfterDone();
    });
  }

  function refreshQueue() {
    return relay({ type: 'jobhunt:apply', op: 'queue', query: { url: location.href } }).then(function (res) {
      var body = okBody(res);
      if (!body) return;
      qState = { count: body.count | 0, current: body.current || null, next: body.next || null };
      if (qState.current) {
        try { chrome.storage.local.set({ jobhuntQueueCurrent: { jobId: qState.current.jobId, company: qState.current.company, title: qState.current.title, url: location.href, ts: Date.now() } }); } catch (e) { /* storage unavailable */ }
      }
      var remembered = null;
      try {
        chrome.storage.local.get(Q_KEY, function (got) {
          remembered = got && got[Q_KEY] ? got[Q_KEY] : null;
          qCheckSubmitted(remembered);
          if (!qDoneSent) qRender();
        });
      } catch (e) { qRender(); }
    });
  }

  on(qOpenBtn, 'click', function () { qOpenNext(); });
  on(qStayBtn, 'click', function () {
    if (qTimer) { clearTimeout(qTimer); qTimer = null; }
    qStayBtn.hidden = true;
    qOpenBtn.textContent = 'Open next';
    qLine.textContent = 'Staying here. Next in the queue: ' + qLabel(qState.next) + '.';
  });

  var minimized = false;
  function setMinimized(next, persist) {
    minimized = next === true;
    body.hidden = minimized;
    panel.className = minimized ? 'jh-panel jh-min' : 'jh-panel';
    toggle.hidden = minimized;
    toggle.textContent = 'Minimize';
    if (minimized) {
      panel.setAttribute('role', 'button');
      panel.setAttribute('tabindex', '0');
      panel.setAttribute('aria-label', 'Restore the Jobhunt panel');
      host.style.setProperty('width', 'auto', 'important');
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('tabindex');
      panel.removeAttribute('aria-label');
      host.style.setProperty('width', 'min(344px, calc(100vw - 32px))', 'important');
      refreshBridge();
    }
    if (persist !== false) {
      try { chrome.storage.local.set({ jobhuntPanelMinimized: minimized }); } catch (e) { /* storage unavailable */ }
    }
  }
  on(toggle, 'click', function (e) { setMinimized(true); });
  on(panel, 'click', function () { if (minimized) setMinimized(false); });
  on(panel, 'keydown', function (e) {
    if (minimized && (e.key === 'Enter' || e.key === ' ')) setMinimized(false);
  });

  function renderBridge(state, text) {
    bridgeChip.setAttribute('data-state', state);
    bridgeText.textContent = text;
    bridgeChip.title = 'Jobhunt bridge: ' + text;
  }
  function refreshBridge() {
    return relay({ type: 'jobhunt:status' }).then(function (res) {
      var s = res && res.ok === true && res.status && typeof res.status === 'object' ? res.status : null;
      if (!s) { renderBridge('error', 'Bridge offline'); return; }
      if (s.nativeBridge === 'connected') renderBridge('ok', 'Bridge connected');
      else renderBridge('warn', 'Bridge connecting');
    });
  }
  on(rescanBtn, 'click', function () { rescan(); });
  on(fillBtn, 'click', function () { fill(); });
  on(fillAllBtn, 'click', function () { fillAll(); });
  on(attachResumeBtn, 'click', function () { attach('resume_file', artifacts && artifacts.resumeFile, attachResumeBtn); });
  on(attachCoverBtn, 'click', function () { attach('cover_letter_file', artifacts && artifacts.coverLetterFile, attachCoverBtn); });
  on(pasteBtn, 'click', function () { pasteCover(); });
  on(pickBtn, 'click', function () { useFolder(); });
  Object.keys(resumeBtns).forEach(function (key) { on(resumeBtns[key], 'click', function () { fillResume(key); }); });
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
    if (isTop) {
      if (count > 0 || HANDOFF_STAGES.indexOf(currentInfo().stage) !== -1) return true;
      // A confirmation page has no form, but the Apply Queue still needs to see it.
      var lib = window.__jobhuntQueue;
      return !!lib && lib.looksSubmitted(document.body ? (document.body.innerText || document.body.textContent || '') : '', count);
    }
    // A subframe holds the real form (iCIMS, some Workday and Indeed embeds): mount only for that.
    return count >= 3 && !topHasForm();
  }

  var mounted = false;
  function attempt(n) {
    if (mounted) return;
    if (shouldMount()) {
      mounted = true;
      (adapters && adapters.mountPoint ? adapters.mountPoint(document) : document.body || document.documentElement).appendChild(host);
      if (adapters && adapters.opensLater && adapters.opensLater(document)) follow(true);
      var ready = rescan();
      refreshBridge();
      try {
        chrome.storage.local.get(['jobhuntPanelMinimized', 'jobhuntAutopilot'], function (got) {
          if (got && got.jobhuntPanelMinimized === true) setMinimized(true, false);
          if (got && got.jobhuntAutopilot === true) ready.then(function () { apSet(true, false, true); });
        });
        // The Settings page flips the same switch.
        chrome.storage.onChanged.addListener(function (changes, area) {
          if (area !== 'local' || !changes.jobhuntAutopilot) return;
          var next = changes.jobhuntAutopilot.newValue === true;
          if (next !== apOn) apSet(next, false);
        });
      } catch (e) { /* storage unavailable */ }
      return;
    }
    // Single-page apps render late and nothing here watches the DOM, so look again a few times.
    // Easy Apply opens whenever the person presses it, so there it keeps looking.
    var later = isTop && adapters && adapters.opensLater && adapters.opensLater(document);
    if (n < RETRY_DELAYS.length || later) setTimeout(function () { attempt(n + 1); }, later ? FOLLOW_MS : RETRY_DELAYS[n]);
  }

  /** While mounted on such a site: hides the panel when the application closes, and starts over when another one opens. */
  function follow(wasOpen) {
    setTimeout(function () {
      var open = adapters.isOpen(document);
      if (open && !wasOpen) {
        adapters.mountPoint(document).appendChild(host);
        host.style.setProperty('display', 'block', 'important');
        startOver();
        var ready = rescan();
        if (apOn) ready.then(function () { apStart(true); });
      } else if (!open && wasOpen) {
        apStopped = true;
        host.style.setProperty('display', 'none', 'important');
      } else if (open && !host.isConnected) {
        // The site redrew the dialog and took the panel with it.
        adapters.mountPoint(document).appendChild(host);
      }
      follow(open);
    }, FOLLOW_MS);
  }

  /** Forgets the last application, so the next one gets its own record, folder and drafts. */
  function startOver() {
    applicationId = null;
    applicationLocked = false;
    applicationSaved = false;
    savePromise = null;
    chosenDir = '';
    enqueued = new Set();
    queuedCount = 0;
    pasted = new Set();
    renderQueueLine();
    renderDrafts([]);
  }
  attempt(0);

  // The toolbar popup asks the active tab how the apply panel is doing, so the popup shows one status
  // for the bridge and for this page. Only a frame that actually mounted the panel answers.
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!mounted || !msg || sender.id !== chrome.runtime.id) return false;
      if (msg.type === 'jobhunt:panel-state') {
        var mapped = scanned.filter(function (f) { return f.confidence === 'exact' && f.kind !== 'unknown' && f.kind !== 'eeo' && f.kind !== 'status_screen'; }).length;
        sendResponse({
          ok: true,
          panel: {
            ats: ATS_NAMES[info.ats] || ATS_NAMES.generic,
            stage: STAGE_NAMES[info.stage] || STAGE_NAMES.unknown,
            blocked: blocked,
            fields: scanned.length,
            mapped: mapped,
            minimized: minimized,
          },
        });
        return false;
      }
      return false;
    });
  } catch (e) { /* no extension context */ }
})();
