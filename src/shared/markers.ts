/**
 * The note a scheduled draft_generation run leaves when it skips a person (code only, never text).
 * It is bookkeeping, not contact: it never counts as last contact and is not shown in the timeline.
 */
export const SCHEDULER_SKIP_MARKER = 'scheduler: draft skipped';

export function isSchedulerSkipNote(row: { type: string; text?: string | null }): boolean {
  return row.type === 'note' && typeof row.text === 'string' && row.text.startsWith(SCHEDULER_SKIP_MARKER);
}
