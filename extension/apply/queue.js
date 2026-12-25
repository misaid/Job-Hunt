// Pure helpers for the Apply Queue: no network, no clicks, no storage.
(function () {
  'use strict';

  var SUBMITTED_RE = /\b(thank you for (applying|your application)|your application (has been|was|is) (submitted|received|sent|complete)|application (submitted|received|sent|complete)|we(?:'ve| have) (successfully )?received your application|successfully (submitted|applied)|you(?:'ve| have) successfully applied)\b/i;

  /** A form that still asks for input (`fieldCount` > 2) is not a confirmation. */
  function looksSubmitted(text, fieldCount) {
    var sample = String(text || '').slice(0, 6000);
    if (!SUBMITTED_RE.test(sample)) return false;
    return !(typeof fieldCount === 'number' && fieldCount > 2);
  }

  function hostOf(url) {
    try { return new URL(String(url)).host; } catch (e) { return ''; }
  }

  function firstSegment(url) {
    try { return new URL(String(url)).pathname.split('/').filter(Boolean)[0] || ''; } catch (e) { return ''; }
  }

  // A confirmation page often has a different address than the form, so a recent job remembered on the same host and company path stands in.
  function pickCurrent(serverCurrent, remembered, pageUrl, nowMs) {
    if (serverCurrent && typeof serverCurrent.jobId === 'string') return serverCurrent;
    if (!remembered || typeof remembered.jobId !== 'string' || typeof remembered.ts !== 'number') return null;
    if (nowMs - remembered.ts > 2 * 60 * 60 * 1000) return null;
    if (hostOf(remembered.url) === '' || hostOf(remembered.url) !== hostOf(pageUrl)) return null;
    if (firstSegment(remembered.url) !== firstSegment(pageUrl)) return null;
    return { jobId: remembered.jobId, company: String(remembered.company || ''), title: String(remembered.title || '') };
  }

  window.__jobhuntQueue = { looksSubmitted: looksSubmitted, pickCurrent: pickCurrent, SUBMITTED_RE: SUBMITTED_RE };
})();
