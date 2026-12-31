import { useRef, useState } from 'react';
import { postJson } from './api.js';
import { summarizeAccepted, summarizeReplies, summarizeSync } from './checks.js';
import { describeActionError } from './compose.js';
import { backLabel } from './outreach.js';
import { useActionsAvailable } from './actions-available.js';
import type { CheckAcceptedResult, CheckRepliesResult } from '../../shared/api-contract.js';

export interface PersonActions {
  readonly: boolean;
  busy: 'replies' | 'accepted' | 'sync' | 'note' | null;
  onCheckReplies: () => void;
  onCheckAccepted: () => void;
  onSyncConversation: () => void;
  onSnooze: (days: number) => void;
  onSaveNote: (note: string) => Promise<void>;
}

export interface PersonActionsHost {
  reload: () => void;
  changed?: () => void;
  toast: (text: string, kind?: 'error') => void;
}

type Busy = NonNullable<PersonActions['busy']>;

export function usePersonActions(personId: string, host: PersonActionsHost): PersonActions {
  const [refusedReadonly, setReadonly] = useState(false);
  const actionsAvailable = useActionsAvailable();
  const readonly = refusedReadonly || !actionsAvailable;
  const [busy, setBusy] = useState<Busy | null>(null);
  const running = useRef(false);
  const hostRef = useRef(host);
  hostRef.current = host;
  const path = (suffix: string): string => `/api/person/${encodeURIComponent(personId)}/${suffix}`;

  const run = async (kind: Busy | null, work: () => Promise<void>, needsBrowser = false): Promise<void> => {
    if (running.current) throw new Error('Another action is running');
    if (needsBrowser && readonly) throw new Error('This dashboard is view-only');
    running.current = true;
    setBusy(kind);
    try {
      await work();
    } catch (err) {
      const described = describeActionError(err);
      if (described.kind === 'readonly' && needsBrowser) setReadonly(true);
      hostRef.current.toast(described.text, 'error');
      throw err;
    } finally {
      running.current = false;
      setBusy(null);
    }
  };
  const fire = (kind: Busy | null, work: () => Promise<void>, needsBrowser = false): void => { run(kind, work, needsBrowser).catch(() => {}); };

  return {
    readonly,
    busy,
    onCheckReplies: () => fire('replies', async () => {
      const result = await postJson<CheckRepliesResult>(path('check-replies'), {});
      hostRef.current.toast(summarizeReplies(result));
      hostRef.current.reload();
      hostRef.current.changed?.();
    }, true),
    onSyncConversation: () => fire('sync', async () => {
      const result = await postJson<CheckRepliesResult>(path('check-replies'), {});
      hostRef.current.toast(summarizeSync(result));
      hostRef.current.reload();
      hostRef.current.changed?.();
    }, true),
    onCheckAccepted: () => fire('accepted', async () => {
      const result = await postJson<CheckAcceptedResult>(path('check-accepted'), {});
      hostRef.current.toast(summarizeAccepted(result));
      hostRef.current.reload();
      hostRef.current.changed?.();
    }, true),
    // Snooze has no busy label of its own: the guard alone stops a double click.
    onSnooze: (days) => fire(null, async () => {
      const result = await postJson<{ until?: string }>('/api/today/snooze', { personId, days });
      const until = result.until ?? new Date(Date.now() + days * 86_400_000).toISOString();
      hostRef.current.toast(`Snoozed, ${backLabel(until, new Date())}`);
      hostRef.current.reload();
      hostRef.current.changed?.();
    }),
    onSaveNote: (note) => run('note', async () => {
      await postJson(path('note'), { note });
      hostRef.current.reload();
    }),
  };
}
