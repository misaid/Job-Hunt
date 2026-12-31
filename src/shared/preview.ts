/** Collapse whitespace runs, trim, and straighten curly quotes; case is kept. */
export const normaliseText = (value: string): string =>
  value.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, ' ').trim();

const MIN_TRUNCATED_PREFIX = 40;

/** True when the preview is the whole text, or an ellipsis-cut start of it that is long enough to be telling. */
export function previewShowsText(snippet: string, text: string): boolean {
  const shown = normaliseText(snippet);
  const wanted = normaliseText(text);
  if (wanted === '') return false;
  if (shown === wanted) return true;
  const cut = shown.endsWith('\u2026') ? shown.slice(0, -1) : shown.endsWith('...') ? shown.slice(0, -3) : null;
  if (cut === null) return false;
  const prefix = cut.trimEnd();
  return prefix.length >= MIN_TRUNCATED_PREFIX && wanted.startsWith(prefix);
}
