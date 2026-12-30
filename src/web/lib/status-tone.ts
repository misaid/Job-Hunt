// The app's own soft/ink token pairs. They follow the theme by themselves, so no dark: variants.
const MINT = 'bg-mint-soft text-mint-ink';
const SKY = 'bg-sky-soft text-sky-ink';
const ACCENT = 'bg-accent text-accent-foreground';
const SUN = 'bg-sun-soft text-sun-ink';
const CORAL = 'bg-coral-soft text-coral-ink';
const MUTED = 'bg-muted text-muted-foreground';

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
  'status-new': MUTED,
  'status-none': MUTED,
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
