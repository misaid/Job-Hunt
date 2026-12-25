import type { ApplyDraftStatus } from '../../src/apply/types.js';
import type { Store } from '../../src/store/repository.js';

const ANY_STATUS: readonly ApplyDraftStatus[] = ['queued', 'drafting', 'needs_review', 'failed', 'accepted', 'cancelled'];

/** Put an apply draft request into any state, the way the worker or the panel would have left it. */
export function settleDraft(
  store: Store,
  id: string,
  patch: Parameters<Store['resolveApplyDraftRequestIf']>[2],
): ReturnType<Store['resolveApplyDraftRequestIf']> {
  return store.resolveApplyDraftRequestIf(id, ANY_STATUS, patch);
}
