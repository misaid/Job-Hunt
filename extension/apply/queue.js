/**
 * Apply Queue helpers for the content script. Pure functions only: no network, no clicks, no storage.
 * The job search pushes jobs into the Jobhunt service's Apply Queue; content.js reads it through the
 * background relay and opens the next job once a submission is seen. Nothing here submits anything.
 */
(function () {
  'use strict';

  // Confirmation wording the ATSs and job boards show after the user's own submit.
  var SUBMITTED_RE = /\b(thank you for (applying|your (application|interest in))|your application (has been|was|is) (submitted|received|sent|complete)|application (submitted|received|sent|complete)|we(?:'ve| have) (successfully )?received your application|successfully (submitted|applied)|you(?:'ve| have) (successfully )?applied)\b/i;

  /**
   * True when the page text reads like a confirmation and no real form is left on it. `fieldCount` is the
   * number of fillable fields on the page; a form that still asks for input is not a confirmation.
   */
  function looksSubmitted(text, fieldCount) {
    var sample = String(text || '').slice(0, 6000);
    if (!SUBMITTED_RE.test(sample)) return false;
    return !(typeof fieldCount === 'number' && fieldCount > 2);
  }

  function hostOf(url) {
    try { return new URL(String(url)).host; } catch (e) { return ''; }
  }

  /**
   * The queued job a page belongs to, given the service's answer and what an earlier page of the same site
   * remembered. A confirmation page often has a different address than the form, so the remembered job is
   * used when it is recent and on the same host.
   */
  function pickCurrent(serverCurrent, remembered, pageUrl, nowMs) {
    if (serverCurrent && typeof serverCurrent.jobId === 'string') return serverCurrent;
    if (!remembered || typeof remembered.jobId !== 'string' || typeof remembered.ts !== 'number') return null;
    if (nowMs - remembered.ts > 2 * 60 * 60 * 1000) return null;
    if (hostOf(remembered.url) === '' || hostOf(remembered.url) !== hostOf(pageUrl)) return null;
    return { jobId: remembered.jobId, company: String(remembered.company || ''), title: String(remembered.title || '') };
  }

  window.__jobhuntQueue = { looksSubmitted: looksSubmitted, pickCurrent: pickCurrent, SUBMITTED_RE: SUBMITTED_RE };
})();
