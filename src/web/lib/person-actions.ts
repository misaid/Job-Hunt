import { useRef, useState } from 'react';
import { postJson } from './api.js';
import { summarizeAccepted, summarizeReplies, summarizeSync } from './checks.js';
import { describeActionError } from './compose.js';
import { backLabel } from './outreach.js';
import { useActionsAvailable } from './actions-available.js';
import type { CheckAcceptedResult, CheckRepliesResult } from '../../shared/api-contract.js';

/** What the person page can do. Given only by a host that wires the callbacks; without it the page is read-only display. */
export interface PersonActions {
  /** The checks are unavailable: the dashboard has no browser behind it. Snooze and notes are local writes and stay usable. */
  readonly: boolean;
  /** The action in flight, if any. Every action button is disabled while one runs. */
  busy: 'replies' | 'accepted' | 'sync' | 'note' | null;
  onCheckReplies: () => void;
  onCheckAccepted: () => void;
  /** Reads the conversation from LinkedIn into the saved one: the same server action as Check replies, worded by what changed. */
  onSyncConversation: () => void;
  onSnooze: (days: number) => void;
  /** Rejects when the save fails, which keeps the editor open. */
  onSaveNote: (note: string) => Promise<void>;
}

/** What the person page's owner gives the hook: how to show a message, and what to refetch. */
export interface PersonActionsHost {
  /** The person payload changed: fetch it again. */
  reload: () => void;
  /** The summary behind Outreach and the snooze list changed: fetch it again. */
  changed?: () => void;
  toast: (text: string, kind?: 'error') => void;
}

type Busy = NonNullable<PersonActions['busy']>;

/**
 * The actions of one person's page. One action runs at a time: while it does, a second call is ignored
 * (the guard is a ref so two clicks in the same tick cannot both start). A refusal because the dashboard
 * has no browser behind it flips the page to read-only; any other failure is toasted.
 */
export function usePersonActions(personId: string, host: PersonActionsHost): PersonActions {
  const [refusedReadonly, setReadonly] = useState(false);
  // View-only up front when the server says it has no actions; a 503 answer still flips it as a fallback.
  const readonly = refusedReadonly || !useActionsAvailable();
  const [busy, setBusy] = useState<Busy | null>(null);
  const running = useRef(false);
  const hostRef = useRef(host);
  hostRef.current = host;
  const path = (suffix: string): string => `/api/person/${encodeURIComponent(personId)}/${suffix}`;

  /** Runs `work` as the one action in flight. Rejects with whatever failed, after saying so, so a caller can react. `needsBrowser` marks the checks, the only actions a read-only answer turns off. */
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
  /** The check and snooze buttons have nothing to keep open on failure: the toast is the whole answer. */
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
