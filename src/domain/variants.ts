import { AppError } from '../errors.js';
import type { Variant, VariantStage } from '../types.js';

/** M for first messages, F for follow-ups, N for connection notes. */
export function codePrefix(stage: VariantStage): 'N' | 'M' | 'F' {
  switch (stage) {
    case 'connection_note': return 'N';
    case 'first_message': return 'M';
    case 'follow_up': return 'F';
  }
}

/**
 * The next free code for a stage: the highest numeric suffix already used with
 * that prefix, plus one. Counted over every variant so a code is never reused,
 * including one whose variant later moved to another stage.
 */
export function nextVariantCode(variants: readonly { code?: string }[], stage: VariantStage): string {
  const prefix = codePrefix(stage);
  let max = 0;
  for (const variant of variants) {
    const match = /^([NMF])(\d+)$/.exec(variant.code ?? '');
    if (match?.[1] === prefix) max = Math.max(max, Number(match[2]));
  }
  return `${prefix}${max + 1}`;
}

/** Give each variant that has no code one, in array order per stage. Variants that have a code keep it. */
export function withVariantCodes<T extends Omit<Variant, 'code'> & { code?: string }>(variants: readonly T[]): (T & { code: string })[] {
  const out: (T & { code: string })[] = [];
  const taken: { code?: string }[] = variants.filter((variant) => variant.code).map((variant) => ({ code: variant.code }));
  for (const variant of variants) {
    if (variant.code) { out.push({ ...variant, code: variant.code }); continue; }
    const code = nextVariantCode(taken, variant.stage);
    taken.push({ code });
    out.push({ ...variant, code });
  }
  return out;
}

/** Turn a variant id or a case-insensitive code (M2, f1) into the variant's id. */
export function resolveVariantId(store: { listVariants(): Variant[] }, ref: string): string {
  const wanted = ref.trim();
  const variants = store.listVariants();
  const match = variants.find((variant) => variant.id === wanted)
    ?? variants.find((variant) => variant.code.toLowerCase() === wanted.toLowerCase());
  if (!match) throw new AppError('NOT_FOUND', `No variant with id or code ${ref}`, 'Call list_variants for valid codes.');
  return match.id;
}
