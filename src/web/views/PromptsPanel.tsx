import { useState } from 'react';
import { AsyncPanel } from '@/components/AsyncPanel';
import { FIELD_INPUT } from '@/components/Field';
import { Toast, type ToastMessage } from '@/components/Toast';
import { sendJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { PromptInfo, PromptsPayload } from '../../shared/api-contract';

const PURPOSE: Readonly<Record<string, string>> = {
  first_message: 'First message after someone accepts',
  connection_note: 'Connection note',
  follow_up: 'Follow-up',
};
const purposeOf = (prompt: PromptInfo): string => {
  const line = PURPOSE[prompt.id] ?? prompt.usedFor;
  return line.trim().toLowerCase() === prompt.title.trim().toLowerCase() ? '' : line;
};

/** Disabled reads as a flat, outlined button with muted text, not as a faded one: a faded accent is about 2:1 in dark and looks missing. */
const SAVE_BUTTON = 'inline-flex h-9 items-center rounded-xl border border-transparent bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-accent-ink disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-muted disabled:hover:bg-surface-2';

type Status = { kind: 'ok' | 'error'; text: string } | null;

interface CardProps {
  prompt: PromptInfo;
  maxChars: number;
  onSettled: (prompt: PromptInfo) => void;
  onToast: (toast: ToastMessage | null) => void;
}

/** One prompt, with its own draft, status and busy state, so every prompt sits open on the page at once. */
function PromptCard({ prompt, maxChars, onSettled, onToast }: CardProps) {
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);

  const text = draft ?? prompt.text;
  const trimmed = text.trim();
  const dirty = trimmed !== prompt.text;
  const tooLong = trimmed.length > maxChars;
  const canSave = dirty && trimmed !== '' && !tooLong && !busy;
  const canReset = (prompt.customized || trimmed !== prompt.defaultText) && !busy;
  const purpose = purposeOf(prompt);

  const put = async (value: string): Promise<PromptInfo> => (await sendJson<{ prompt: PromptInfo }>('PUT', `/api/prompts/${prompt.id}`, { text: value })).prompt;

  const save = async (): Promise<void> => {
    setBusy(true);
    setStatus(null);
    // A reset's Undo would now overwrite this save with older text.
    onToast(null);
    try {
      onSettled(await put(trimmed));
      setDraft(undefined);
      setStatus({ kind: 'ok', text: 'Saved' });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  const reset = async (): Promise<void> => {
    setStatus(null);
    const { title } = prompt;
    const typed = draft;
    if (!prompt.customized) {
      setDraft(undefined);
      if (typed !== undefined) onToast({ id: Date.now(), text: `Reset ${title} to default`, undo: () => setDraft(typed) });
      return;
    }
    const previous = prompt.text;
    setBusy(true);
    try {
      const fresh = (await sendJson<{ prompt: PromptInfo }>('DELETE', `/api/prompts/${prompt.id}`)).prompt;
      onSettled(fresh);
      setDraft(undefined);
      onToast({
        id: Date.now(), text: `Reset ${title} to default`,
        undo: () => {
          void put(previous)
            .then((restored) => { onSettled(restored); setDraft(typed); })
            .catch(() => onToast({ id: Date.now(), text: 'Could not restore your edit.', kind: 'error' }));
        },
      });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Could not reset.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={prompt.title} className="min-w-0 space-y-3 border-t border-line pt-(--jh-section) first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="card-h">{prompt.title}</h3>
        {prompt.customized ? <span className="rounded-full bg-sun-soft px-2 py-0.5 text-xs font-medium text-sun-ink">Customized</span> : null}
      </div>
      {purpose === '' ? null : <p className="text-sm text-ink-muted">{purpose.startsWith('Added') ? purpose : `Used for: ${purpose}`}</p>}
      <textarea
        aria-label={prompt.title}
        value={text}
        onChange={(event) => { setStatus(null); onToast(null); setDraft(event.target.value); }}
        spellCheck
        className={cn(FIELD_INPUT, 'h-auto min-h-48 bg-surface py-3 text-sm leading-relaxed pointer-coarse:h-auto')}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className={cn('text-xs tabular-nums', tooLong ? 'font-medium text-coral-ink' : 'text-ink-muted')}>{text.length} / {maxChars}</span>
        <div className="flex flex-wrap items-center gap-2">
          {canReset ? (
            <button type="button" onClick={() => void reset()} className="inline-flex h-9 items-center rounded-xl px-3 text-sm font-medium text-accent-foreground hover:bg-accent">
              Reset to default
            </button>
          ) : null}
          <button type="button" disabled={!canSave} onClick={() => void save()} className={SAVE_BUTTON}>
            Save
          </button>
        </div>
      </div>
      {status === null ? null : status.kind === 'ok'
        ? <p role="status" className="swap-in text-sm font-semibold text-mint-ink">{status.text}</p>
        : <p role="alert" className="swap-in rounded-lg bg-coral-soft px-3 py-1.5 text-sm font-semibold text-coral-ink">{status.text}</p>}
      <details className="py-1">
        <summary className="cursor-pointer text-sm font-medium text-ink">Added automatically</summary>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">{prompt.locked}</p>
      </details>
    </section>
  );
}

function PromptsEditor({ initial }: { initial: PromptsPayload }) {
  const [prompts, setPrompts] = useState<PromptInfo[]>(initial.prompts);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  if (prompts.length === 0) return <p className="empty text-sm text-ink-muted">No prompts to edit.</p>;
  const settle = (prompt: PromptInfo): void => setPrompts((all) => all.map((item) => (item.id === prompt.id ? prompt : item)));
  return (
    <div className="space-y-(--jh-section)">
      {prompts.map((prompt) => (
        <PromptCard key={prompt.id} prompt={prompt} maxChars={initial.maxChars} onSettled={settle} onToast={setToast} />
      ))}
      <Toast toast={toast} onDone={() => setToast(null)} />
    </div>
  );
}

export default function PromptsPanel() {
  return (
    <AsyncPanel<PromptsPayload> path="/api/prompts" label="Prompts">
      {(payload) => <PromptsEditor initial={payload} />}
    </AsyncPanel>
  );
}
