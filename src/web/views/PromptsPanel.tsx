import { useState } from 'react';
import { AsyncPanel } from '@/components/AsyncPanel';
import { FIELD_INPUT } from '@/components/Field';
import { Toast, type ToastMessage } from '@/components/Toast';
import { sendJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { PromptInfo, PromptsPayload } from '../../shared/api-contract';

/**
 * The stored purpose lines for the three draft prompts all open with "Scheduled routines and your assistant's draft_outreach,
 * for", which names tools and repeats three times. The list shows what each one is for in plain words, and nothing when
 * that is just the title again.
 */
const PURPOSE: Readonly<Record<string, string>> = {
  first_message: 'First message after someone accepts',
  connection_note: 'Connection note',
  follow_up: 'Follow-up',
};
const purposeOf = (prompt: PromptInfo): string => {
  const line = PURPOSE[prompt.id] ?? prompt.usedFor;
  return line.trim().toLowerCase() === prompt.title.trim().toLowerCase() ? '' : line;
};

/** Disabled reads as a flat, outlined button with muted text, not as a faded one: a faded violet is about 2:1 in dark and looks missing. */
const SAVE_BUTTON = 'inline-flex h-9 items-center rounded-xl border border-transparent bg-violet px-4 text-sm font-bold text-on-violet hover:bg-violet-ink disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-muted disabled:hover:bg-surface-2';

type Status = { id: string; kind: 'ok' | 'error'; text: string } | null;

function PromptsEditor({ initial }: { initial: PromptsPayload }) {
  const { maxChars } = initial;
  const [prompts, setPrompts] = useState<PromptInfo[]>(initial.prompts);
  const [selected, setSelected] = useState<string>(initial.prompts[0]?.id ?? '');
  // Text typed but not saved, per prompt, so switching prompts loses nothing.
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [status, setStatus] = useState<Status>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [busy, setBusy] = useState(false);

  const current = prompts.find((prompt) => prompt.id === selected);
  if (current === undefined) return <p className="empty text-sm text-ink-muted">No prompts to edit.</p>;

  const text = drafts[current.id] ?? current.text;
  const trimmed = text.trim();
  const dirty = trimmed !== current.text;
  const tooLong = trimmed.length > maxChars;
  const canSave = dirty && trimmed !== '' && !tooLong && !busy;
  // Offered whenever the text is not the default: a saved edit, or one typed and not saved yet.
  const canReset = (current.customized || trimmed !== current.defaultText) && !busy;

  const settle = (prompt: PromptInfo): void => {
    setPrompts((all) => all.map((item) => (item.id === prompt.id ? prompt : item)));
    setDrafts((all) => { const { [prompt.id]: _gone, ...rest } = all; return rest; });
  };
  const setDraft = (id: string, value: string): void => setDrafts((all) => ({ ...all, [id]: value }));
  const put = async (id: string, value: string): Promise<PromptInfo> => (await sendJson<{ prompt: PromptInfo }>('PUT', `/api/prompts/${id}`, { text: value })).prompt;

  const save = async (): Promise<void> => {
    setBusy(true);
    setStatus(null);
    // A reset's Undo would now overwrite this save with older text.
    setToast(null);
    try {
      settle(await put(current.id, trimmed));
      setStatus({ id: current.id, kind: 'ok', text: 'Saved' });
    } catch (err) {
      setStatus({ id: current.id, kind: 'error', text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  const reset = async (): Promise<void> => {
    setStatus(null);
    const { id, title } = current;
    // What is in the box and not saved: Undo gives it back too, so a reset never costs typing.
    const typed = drafts[id];
    if (!current.customized) {
      // Only typed, never saved: nothing on the server to undo.
      setDrafts((all) => { const { [id]: _gone, ...rest } = all; return rest; });
      if (typed !== undefined) setToast({ id: Date.now(), text: `Reset ${title} to default`, undo: () => setDraft(id, typed) });
      return;
    }
    const previous = current.text;
    setBusy(true);
    try {
      const prompt = (await sendJson<{ prompt: PromptInfo }>('DELETE', `/api/prompts/${id}`)).prompt;
      settle(prompt);
      setToast({
        id: Date.now(), text: `Reset ${title} to default`,
        undo: () => {
          void put(id, previous)
            .then((restored) => { settle(restored); if (typed !== undefined) setDraft(id, typed); })
            .catch(() => setToast({ id: Date.now(), text: 'Could not restore your edit.', kind: 'error' }));
        },
      });
    } catch (err) {
      setStatus({ id, kind: 'error', text: err instanceof Error ? err.message : 'Could not reset.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="surface-card rounded-2xl bg-surface p-5 sm:p-6">
      <div className="grid gap-6 md:grid-cols-[17rem_minmax(0,1fr)]">
        <nav aria-label="Prompts" className="flex flex-col gap-1.5">
          {prompts.map((prompt) => (
            <button
              key={prompt.id}
              type="button"
              aria-current={prompt.id === current.id ? 'true' : undefined}
              onClick={() => { setSelected(prompt.id); setStatus(null); }}
              className={cn(
                'rounded-xl border px-3 py-2.5 text-left',
                prompt.id === current.id ? 'border-violet-ink bg-violet-soft' : 'border-line bg-surface hover:bg-surface-2',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <b className="text-sm text-ink">{prompt.title}</b>
                {prompt.customized ? <span className="rounded-full bg-sun-soft px-2 py-0.5 text-[11px] font-bold text-sun-ink">Customized</span> : null}
              </span>
              {purposeOf(prompt) === '' ? null : <span className="mt-0.5 line-clamp-2 hidden text-xs leading-snug text-ink-muted md:block">{purposeOf(prompt)}</span>}
            </button>
          ))}
        </nav>

        <div key={current.id} className="swap-in min-w-0 space-y-3">
          <h3 className="text-base font-extrabold text-ink">{current.title}</h3>
          <textarea
            aria-label={current.title}
            value={text}
            onChange={(event) => { setStatus(null); setToast(null); setDraft(current.id, event.target.value); }}
            spellCheck
            className={cn(FIELD_INPUT, 'h-56 resize-y py-2.5 text-[13px] leading-relaxed')}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className={cn('text-xs tabular-nums', tooLong ? 'font-bold text-coral-ink' : 'text-ink-muted')}>{text.length} / {maxChars}</span>
            <div className="flex flex-wrap items-center gap-2">
              {canReset ? (
                <button type="button" onClick={() => void reset()} className="inline-flex h-9 items-center rounded-xl px-3 text-sm font-bold text-violet-ink hover:bg-violet-soft">
                  Reset to default
                </button>
              ) : null}
              <button
                type="button"
                disabled={!canSave}
                onClick={() => void save()}
                className={SAVE_BUTTON}
              >
                Save
              </button>
            </div>
          </div>
          {status === null || status.id !== current.id ? null : status.kind === 'ok'
            ? <p role="status" className="swap-in text-[13px] font-semibold text-mint-ink">{status.text}</p>
            : <p role="alert" className="swap-in rounded-lg bg-coral-soft px-3 py-1.5 text-[13px] font-semibold text-coral-ink">{status.text}</p>}
          <details className="rounded-xl border border-line bg-surface-2 px-3 py-2">
            <summary className="cursor-pointer text-[13px] font-bold text-ink">What the code adds</summary>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{current.locked}</p>
          </details>
        </div>
      </div>
      <Toast toast={toast} onDone={() => setToast(null)} />
    </div>
  );
}

/** The editable prompts: pick one, change its wording, save, or put the default back. */
export default function PromptsPanel() {
  return (
    <AsyncPanel<PromptsPayload> path="/api/prompts" label="Prompts">
      {(payload) => <PromptsEditor initial={payload} />}
    </AsyncPanel>
  );
}
