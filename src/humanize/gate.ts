import { AppError } from '../errors.js';
import { isHumanized } from './ledger.js';

export const HUMANIZER_HINT = 'Run the full humanizer skill on this text, then call record_humanized with the final text.';

/**
 * Throws HUMANIZER_REQUIRED unless `text` is in the humanizer ledger (a full pass, a user skip or a
 * registered source). `requireHumanizer: false` bypasses. Only a bare `false` bypasses: a config
 * missing the field is checked, so a malformed config fails closed.
 */
export function assertHumanized(deps: { config: { jobhuntDir: string; requireHumanizer: boolean } }, text: string): void {
  if (deps.config.requireHumanizer === false) return;
  if (isHumanized(deps.config.jobhuntDir, text)) return;
  throw new AppError(
    'HUMANIZER_REQUIRED',
    'This text has not been through the humanizer, so it was not prepared.',
    HUMANIZER_HINT,
  );
}
