import { useState } from 'react';
import { useEndpoint, postJson } from '@/lib/api';
import { Chip } from '@/components/Chip';
import { formatAge } from '@/lib/format';
import type { NotificationRow, NotificationsPayload } from '../../shared/api-contract';

/** Only unread, undismissed rows are "review needed"; the payload also carries recent read ones. */
export const unreadRows = (payload: NotificationsPayload | null): NotificationRow[] =>
  (payload?.notifications ?? []).filter((n) => !n.readAt && !n.dismissedAt);

export interface NotificationsStripViewProps {
  rows: NotificationRow[];
  onDismiss: (id: string) => void;
  busyId?: string | null;
  error?: string | null;
  now?: Date;
}

/** Presentational: hidden when there is nothing to review. */
export function NotificationsStripView({ rows, onDismiss, busyId = null, error = null, now = new Date() }: NotificationsStripViewProps) {
  if (rows.length === 0) return null;
  return (
    <section aria-label="Review needed" className="space-y-1.5 rounded-2xl bg-sun-soft px-4 py-2.5 text-sm text-sun-ink">
      <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide">
        <span>Review needed</span>
        <Chip label={String(rows.length)} kind="stat" />
      </div>
      <ul className="space-y-1">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate" title={row.message}>{row.message}</span>
            <small className="shrink-0 text-xs opacity-70">{formatAge(row.createdAt, now)}</small>
            <button type="button" disabled={busyId === row.id} onClick={() => onDismiss(row.id)} className="shrink-0 rounded-lg bg-surface px-2.5 py-1 text-xs font-bold text-ink disabled:opacity-50">
              Dismiss
            </button>
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="text-xs">{error}</p> : null}
    </section>
  );
}

/** Loads /api/notifications and dismisses through the same-origin, token-protected endpoint. */
export default function NotificationsStrip() {
  const { data, reload } = useEndpoint<NotificationsPayload>('/api/notifications');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dismiss = (id: string): void => {
    setBusyId(id);
    setError(null);
    postJson(`/api/notifications/${encodeURIComponent(id)}/dismiss`, {})
      .then(() => reload())
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not dismiss'))
      .finally(() => setBusyId(null));
  };
  return <NotificationsStripView rows={unreadRows(data)} onDismiss={dismiss} busyId={busyId} error={error} />;
}
