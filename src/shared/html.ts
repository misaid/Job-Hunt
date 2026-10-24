/**
 * Decodes the handful of HTML entities that show up in scraped LinkedIn
 * markup. Used both while parsing (`src/browser/parsers.ts`) and at display
 * time for already-stored text (`src/domain/analytics.ts`,
 * `src/dashboard/api.ts`), so text scraped before an entity was added here
 * still renders cleanly without needing a re-scrape.
 */
export function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"').replace(/&#34;/g, '"')
    .replace(/&nbsp;/g, ' ').replace(/&#160;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
