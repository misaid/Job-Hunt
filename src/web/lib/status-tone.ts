/**
 * A status word mapped to a tone, not a literal status string: an
 * unrecognized campaign or target status falls back to neutral instead of
 * looking broken. Shared by the status Chip and the filter chips, so a
 * "connected" badge and a "connected" filter read as the same color.
 */
export const STATUS_TONES: Record<string, string> = {
  'status-connected': 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  'status-accepted': 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  'status-replied': 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  'status-active': 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  'status-applied': 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  'status-offer': 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  'status-requested': 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  'status-messaged': 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  'status-phone_screen': 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  'status-onsite': 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  'status-pending': 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  'status-paused': 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  'status-skipped': 'bg-muted text-muted-foreground',
  'status-not_reached_out': 'bg-muted text-muted-foreground',
  'status-closed': 'bg-muted text-muted-foreground',
  'status-unknown': 'bg-muted text-muted-foreground',
  'status-rejected': 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
  'status-campaign_started': 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  'status-new': 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  'status-none': 'bg-muted text-muted-foreground',
};

export function toneFor(kind: string): string | undefined {
  for (const token of kind.split(' ')) {
    const tone = STATUS_TONES[token];
    if (tone) return tone;
  }
  return undefined;
}
