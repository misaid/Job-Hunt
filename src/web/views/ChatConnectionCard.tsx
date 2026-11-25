import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, CircleAlert, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FIELD_INPUT } from '@/components/Field';
import { ApiError, errorMessageFrom, sendJson } from '@/lib/api';
import { useOptionalChat } from '@/lib/chat';
import { authHeaders } from '@/lib/token';
import { cn } from '@/lib/utils';
import type { ChatConnectionPayload, ChatConnectionTestPayload, ChatModelOption, ChatModelsPayload } from '../../shared/api-contract';

/**
 * Settings, Chat connection: the OpenRouter key (write-only: the server answers with the last four characters and
 * nothing more), the model, and the two per-message limits. The typed key lives only in the uncontrolled input until it
 * is saved, then the input is cleared and unmounted, so it never sits in React state or the page afterwards.
 * It has the shape of the other Settings groups: what it is on the left, its fields on the right, the save bar below.
 */

const PILL = 'inline-flex min-h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold leading-4';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const REMOTE_REASON = 'The key can be added or changed only from this computer. Open the dashboard at localhost to change it.';
const SEARCH_LIMIT = 40;

type KeyCheck = 'unknown' | 'checking' | 'ok' | 'failed';
type Notice = { kind: 'ok' | 'error'; text: string } | null;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', headers: authHeaders() });
  const text = await res.text();
  if (!res.ok) throw new Error(errorMessageFrom(text, res.status));
  return JSON.parse(text) as T;
}

/** The server's message, plus its remedy when it sent one. */
function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.remedy ? `${err.message} ${err.remedy}` : err.message;
  return err instanceof Error ? err.message : String(err);
}

/** "Anthropic: Claude Sonnet 5.5" reads as maker and model. */
function splitName(model: ChatModelOption): { maker: string; label: string } {
  const cut = model.name.indexOf(': ');
  if (cut > 0) return { maker: model.name.slice(0, cut), label: model.name.slice(cut + 2) };
  return { maker: model.id.split('/')[0] ?? '', label: model.name };
}

export function formatContext(tokens: number): string {
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}

export function formatPrice(perMillion: number): string {
  if (perMillion === 0) return 'free';
  return perMillion >= 10 ? `$${Math.round(perMillion)}` : `$${perMillion.toFixed(perMillion < 1 ? 2 : perMillion % 1 === 0 ? 0 : 2)}`;
}

function ModelRow({ model, checked, onPick, name }: { model: ChatModelOption; checked: boolean; onPick: (id: string) => void; name: string }) {
  const { maker, label } = splitName(model);
  return (
    <label
      className={cn(
        'flex min-h-12 cursor-pointer items-center gap-3 px-3.5 py-2.5 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-violet-ink',
        checked ? 'bg-violet-soft' : 'chat-row',
      )}
    >
      <input type="radio" name={name} value={model.id} checked={checked} onChange={() => onPick(model.id)} className="peer sr-only" />
      <span aria-hidden="true" className="h-4 w-4 flex-none rounded-full shadow-[inset_0_0_0_2px_var(--jh-line)] peer-checked:shadow-[inset_0_0_0_5px_var(--jh-violet)]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-ink">{label}</span>
        <span className="block truncate text-xs text-ink-muted">{maker} · {formatContext(model.contextLength)} context</span>
      </span>
      <span className="ml-auto shrink-0 text-right text-xs text-ink-muted tabular-nums">
        {formatPrice(model.promptPerMillion)} / {formatPrice(model.completionPerMillion)}<span className="sr-only sm:not-sr-only"> per million</span>
      </span>
    </label>
  );
}

function StatusPill({ check }: { check: KeyCheck }): ReactNode {
  if (check === 'ok') return <span className={cn(PILL, 'bg-mint-soft text-mint-ink')}><Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />Connected</span>;
  if (check === 'failed') return <span className={cn(PILL, 'bg-coral-soft text-coral-ink')}><CircleAlert className="h-3 w-3" aria-hidden="true" />Key not working</span>;
  if (check === 'checking') return <span className={cn(PILL, 'bg-surface text-ink-muted')}>Checking</span>;
  return <span className={cn(PILL, 'bg-sun-soft text-sun-ink')}>Saved, not checked</span>;
}

export default function ChatConnectionCard({ hostname }: { hostname?: string } = {}) {
  const chat = useOptionalChat();
  const local = LOOPBACK.has((hostname ?? window.location.hostname).toLowerCase());
  const ids = useId();
  const keyId = `${ids}-key`;
  const keyHintId = `${ids}-key-hint`;
  const searchId = `${ids}-search`;
  const modelLabelId = `${ids}-model`;

  const [conn, setConn] = useState<ChatConnectionPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [check, setCheck] = useState<KeyCheck>('unknown');
  const [replacing, setReplacing] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);
  const [model, setModel] = useState<string | null>(null);
  const [steps, setSteps] = useState('20');
  const [spend, setSpend] = useState('0.50');
  const [models, setModels] = useState<ChatModelOption[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  /** Whether the key box has text. Only the flag: the key itself stays in the uncontrolled input. */
  const [keyTyped, setKeyTyped] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const loadModels = useCallback(async (): Promise<void> => {
    setModelsError(null);
    try {
      const payload = await getJson<ChatModelsPayload>('/api/chat/models');
      if (mounted.current) setModels(Array.isArray(payload.models) ? payload.models : []);
    } catch (err) {
      if (mounted.current) { setModels(null); setModelsError(messageOf(err)); }
    }
  }, []);

  /** Runs the key check against the saved key. Returns the failure reason, or null when it passed. */
  const runCheck = useCallback(async (): Promise<string | null> => {
    setCheck('checking');
    try {
      const result = await sendJson<ChatConnectionTestPayload>('POST', '/api/chat/connection/test');
      if (!mounted.current) return null;
      setCheck(result.ok ? 'ok' : 'failed');
      return result.ok ? null : result.reason;
    } catch (err) {
      if (!mounted.current) return null;
      setCheck('failed');
      return messageOf(err);
    }
  }, []);

  const adopt = useCallback((payload: ChatConnectionPayload): void => {
    setConn(payload);
    setModel(payload.model);
    setSteps(String(payload.maxSteps));
    setSpend(payload.maxSpendUsd.toFixed(2));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const payload = await getJson<ChatConnectionPayload>('/api/chat/connection');
        if (!mounted.current) return;
        adopt(payload);
        if (payload.connected) {
          void loadModels();
          // A saved key is checked once when the card opens, so "Connected" is never a guess.
          if (local) void runCheck();
        }
      } catch (err) {
        if (mounted.current) setLoadError(messageOf(err));
      }
    })();
  }, [adopt, loadModels, runCheck, local]);

  const showKeyInput = conn !== null && (!conn.connected || replacing);

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (conn === null || busy !== null) return;
    setNotice(null);
    setBusy('save');
    const typed = showKeyInput ? (keyRef.current?.value.trim() ?? '') : '';
    let keySaved = false;
    let latest = conn;
    try {
      // The key goes in its own request first, so a refused key never leaves the other fields half saved.
      if (typed !== '') {
        try {
          latest = await sendJson<ChatConnectionPayload>('PUT', '/api/chat/connection', { key: typed });
        } catch (err) {
          setNotice({ kind: 'error', text: messageOf(err) });
          return;
        }
        if (keyRef.current) keyRef.current.value = '';
        setKeyTyped(false);
        keySaved = true;
        setReplacing(false);
        setConn(latest);
      }
      let configError: string | null = null;
      try {
        latest = await sendJson<ChatConnectionPayload>('PUT', '/api/chat/connection', {
          model,
          maxSteps: steps.trim() === '' ? Number.NaN : Number(steps),
          maxSpendUsd: spend.trim() === '' ? Number.NaN : Number(spend),
        });
        adopt(latest);
      } catch (err) {
        configError = messageOf(err);
      }
      const reason = keySaved ? await runCheck() : null;
      if (keySaved) void loadModels();
      if (!mounted.current) return;
      if (configError !== null) setNotice({ kind: 'error', text: keySaved ? `Key saved. ${configError}` : configError });
      else if (reason !== null) setNotice({ kind: 'error', text: `Key saved, but the check failed: ${reason}` });
      else setNotice({ kind: 'ok', text: keySaved ? 'Saved. The key works.' : 'Saved.' });
      chat?.reload();
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const test = async (): Promise<void> => {
    if (busy !== null) return;
    setNotice(null);
    setBusy('test');
    const reason = await runCheck();
    if (mounted.current) {
      setNotice(reason === null ? { kind: 'ok', text: 'OpenRouter accepted the key.' } : { kind: 'error', text: reason });
      setBusy(null);
    }
  };

  const suggested = useMemo(() => (models ?? []).filter((m) => m.suggested), [models]);
  const savedModel = conn?.model ?? null;
  const listed = useMemo(() => {
    // The saved model stays visible even when it is not one of the suggested three. Only the saved one: a model picked
    // from the search keeps its row in the results until it is saved, so the row (and keyboard focus) never jumps away.
    const current = savedModel !== null && !suggested.some((m) => m.id === savedModel) ? (models ?? []).find((m) => m.id === savedModel) : undefined;
    return current === undefined ? suggested : [...suggested, current];
  }, [models, suggested, savedModel]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!searching || q === '' || models === null) return [];
    return models.filter((m) => !listed.some((l) => l.id === m.id) && (m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))).slice(0, SEARCH_LIMIT);
  }, [models, query, searching, listed]);
  const radioName = `${ids}-model-choice`;

  const title = (
    <div>
      <h2 id={`${ids}-title`} className="text-base font-extrabold text-ink">Chat connection</h2>
      <p className="mt-1 text-[13px] leading-snug text-ink-muted">Chat thinks with your OpenRouter account; the key stays on this computer. It reads your data and writes drafts, and sending stays behind your approval in Outreach.</p>
    </div>
  );
  const GROUP = 'surface-card grid gap-4 rounded-2xl bg-surface p-5 sm:p-6 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8';
  const LABEL = 'text-[13px] font-semibold text-ink';

  if (conn === null) {
    return (
      <section aria-labelledby={`${ids}-title`} className={GROUP}>
        {title}
        <p className="text-sm text-ink-muted">{loadError ?? 'Loading the chat connection.'}</p>
      </section>
    );
  }

  const dirty = keyTyped || model !== conn.model || steps !== String(conn.maxSteps) || spend !== conn.maxSpendUsd.toFixed(2);

  return (
    <form noValidate onSubmit={(e) => void save(e)} aria-labelledby={`${ids}-title`} className={GROUP}>
      {title}
      <div className="min-w-0 space-y-5">
        <div className="flex min-w-0 flex-col gap-1.5">
          {showKeyInput ? (
            <>
              <label htmlFor={keyId} className={LABEL}>OpenRouter key</label>
              <div className="flex items-center gap-2">
                <input
                  ref={keyRef}
                  id={keyId}
                  type="password"
                  name="chat-connection-secret"
                  autoComplete="off"
                  spellCheck={false}
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-bwignore="true"
                  disabled={!local}
                  placeholder="sk-or-..."
                  aria-describedby={keyHintId}
                  onInput={(e) => setKeyTyped(e.currentTarget.value.trim() !== '')}
                  className={FIELD_INPUT}
                />
                {replacing ? <Button type="button" variant="soft" className="h-10 shrink-0" onClick={() => { if (keyRef.current) keyRef.current.value = ''; setKeyTyped(false); setReplacing(false); }}>Cancel</Button> : null}
              </div>
            </>
          ) : (
            <>
              <span className={LABEL}>OpenRouter key</span>
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 text-sm text-ink tabular-nums">
                  <span className="min-w-0 flex-1 truncate">{`••••${conn.last4 ?? ''}`}</span>
                  <StatusPill check={check} />
                </span>
                <Button type="button" variant="soft" className="h-10 shrink-0" disabled={!local} onClick={() => setReplacing(true)}>Replace</Button>
              </div>
            </>
          )}
          <p id={keyHintId} className="text-xs leading-snug text-ink-muted">
            {local ? 'Create one at openrouter.ai/keys. Saving checks it with a free call.' : REMOTE_REASON}
          </p>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <span id={modelLabelId} className={LABEL}>Model</span>
          {listed.length > 0 ? (
            <div role="radiogroup" aria-labelledby={modelLabelId} className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {listed.map((m) => <ModelRow key={m.id} model={m} name={radioName} checked={model === m.id} onPick={setModel} />)}
            </div>
          ) : (
            <p className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-sm text-ink-muted">
              {!conn.connected
                ? 'Save a key to see the models.'
                : modelsError !== null
                  ? `The model list did not load. ${modelsError}`
                  : models === null ? 'Loading models.' : model !== null ? `Using ${model}.` : 'No suggested models are available right now. Search below.'}
            </p>
          )}
          {models !== null && models.length > 0 ? (
            searching ? (
              <div className="space-y-1.5 pt-1">
                <label htmlFor={searchId} className="sr-only">Search models</label>
                <div className="relative">
                  <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                  <input id={searchId} type="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or id" className={cn(FIELD_INPUT, 'pl-9')} />
                </div>
                {query.trim() === '' ? null : results.length > 0 ? (
                  <div role="radiogroup" aria-label="Search results" className="max-h-80 divide-y divide-line overflow-y-auto overscroll-contain rounded-xl border border-line">
                    {results.map((m) => <ModelRow key={m.id} model={m} name={radioName} checked={model === m.id} onPick={setModel} />)}
                  </div>
                ) : (
                  <p className="text-xs leading-snug text-ink-muted">No tool-capable model matches that.</p>
                )}
              </div>
            ) : (
              <button type="button" onClick={() => setSearching(true)} className="w-fit rounded-md text-sm font-bold text-violet-ink outline-none focus-visible:ring-2 focus-visible:ring-violet-ink [@media(hover:hover)_and_(pointer:fine)]:hover:underline pointer-coarse:min-h-11">
                Search all OpenRouter models
              </button>
            )
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Most steps per message" unit="steps">
            <input type="number" inputMode="numeric" min={1} max={50} step={1} value={steps} onChange={(e) => setSteps(e.target.value)} />
          </Field>
          <Field label="Most spend per message" unit="USD">
            <input type="number" inputMode="decimal" min={0.01} max={20} step={0.01} value={spend} onChange={(e) => setSpend(e.target.value)} />
          </Field>
        </div>

        {/* The same bar as the settings form below: what is pending or what just happened on the left, the actions on the right. */}
        {/* Like that bar it only takes its tinted box while it has something to say; clean, the actions sit on their own. */}
        <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-xl border', dirty || notice !== null || busy !== null ? 'border-line bg-surface-2 px-4 py-2.5' : 'border-transparent px-0 py-0')}>
          {/* Always mounted, so a screen reader hears each result once; it is empty, not hidden, between results. */}
          <p role="status" aria-live="polite" className="min-w-0 flex-1 text-[13px]">
            {notice !== null ? (notice.kind === 'ok' ? (
              <span key="ok" className="swap-in inline-flex items-center gap-1.5 font-semibold text-mint-ink"><Check className="h-3.5 w-3.5" aria-hidden="true" />{notice.text}</span>
            ) : (
              <span key={notice.text} className="swap-in block rounded-lg bg-coral-soft px-3 py-1.5 font-semibold text-coral-ink">{notice.text}</span>
            )) : dirty ? (
              <span key="dirty" className="swap-in inline-flex items-center gap-2 font-semibold text-sun-ink"><span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />Unsaved changes</span>
            ) : null}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="soft" className="pointer-coarse:h-11" disabled={busy !== null || !local || !conn.connected} onClick={() => void test()}>
              {busy === 'test' ? 'Testing…' : 'Test connection'}
            </Button>
            <button
              type="submit"
              disabled={busy !== null}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-transparent bg-violet px-4 py-2 text-sm font-bold text-on-violet hover:bg-violet-ink disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-muted disabled:hover:bg-surface-2 pointer-coarse:h-11"
            >
              {busy === 'save' ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
