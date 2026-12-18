// The app's own soft/ink token pairs. They follow the theme by themselves, so no dark: variants.
const MINT = 'bg-mint-soft text-mint-ink';
const SKY = 'bg-sky-soft text-sky-ink';
const ACCENT = 'bg-accent text-accent-foreground';
const SUN = 'bg-sun-soft text-sun-ink';
const CORAL = 'bg-coral-soft text-coral-ink';
const MUTED = 'bg-muted text-muted-foreground';

/**
 * A status word mapped to a tone, not a literal status string: an
 * unrecognized campaign or target status falls back to neutral instead of
 * looking broken. Shared by the status Chip and the filter chips, so a
 * "connected" badge and a "connected" filter read as the same color.
 */
export const STATUS_TONES: Record<string, string> = {
  'status-connected': MINT,
  'status-accepted': MINT,
  'status-replied': MINT,
  'status-active': MINT,
  'status-applied': MINT,
  'status-offer': MINT,
  'status-requested': SKY,
  'status-messaged': ACCENT,
  'status-phone_screen': ACCENT,
  'status-onsite': ACCENT,
  'status-pending': SUN,
  'status-paused': SUN,
  'status-skipped': MUTED,
  'status-not_reached_out': MUTED,
  'status-closed': MUTED,
  'status-unknown': MUTED,
  'status-email_required': SUN,
  'status-rejected': CORAL,
  'status-campaign_started': SKY,
  'status-new': SKY,
  'status-none': MUTED,
  // The four task-row states (scheduled routines).
  'status-running': ACCENT,
  'status-done': MINT,
  'status-failed': CORAL,
  'status-waiting': SUN,
};

export function toneFor(kind: string): string | undefined {
  for (const token of kind.split(' ')) {
    const tone = STATUS_TONES[token];
    if (tone) return tone;
  }
  return undefined;
}

/**
 * The colour of the ring around a person's avatar: the same hue as their status pill, so a row
 * reads as one thing. Brand new people (and statuses we do not know) get no ring at all, so the
 * ring itself says "something has happened here". "Not reached out" gets a quiet neutral one.
 */
const RING_BY_TONE = new Map<string, string>([
  [MINT, 'var(--jh-mint)'],
  [SKY, 'var(--jh-sky)'],
  [ACCENT, 'var(--jh-accent)'],
  [SUN, 'var(--jh-sun)'],
  [CORAL, 'var(--jh-coral)'],
  [MUTED, 'color-mix(in srgb, var(--jh-ink-muted) 45%, transparent)'],
]);
const NO_RING = new Set(['new', 'none', 'unknown', 'email_required']);

export function ringColorFor(status: string | null): string | null {
  if (status === null || NO_RING.has(status)) return null;
  const tone = toneFor(`status-${status}`);
  return tone === undefined ? null : RING_BY_TONE.get(tone) ?? null;
}
