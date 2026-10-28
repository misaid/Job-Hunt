import type { ReactNode } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import { Monitor, Moon, RefreshCw, Sun } from 'lucide-react';
import { TABS, type Tab, type ThemePref } from '@/lib/tabs';
import { formatAge } from '@/lib/format';
import type { SummaryPayload } from '../../shared/api-contract';

interface ShellProps {
  tab: Tab;
  onTab: (tab: Tab) => void;
  /** Items waiting in Outreach; shown as a badge when above zero. */
  needCount: number;
  generatedAt: string | null;
  onRefresh: () => void;
  theme: ThemePref;
  onTheme: (next: ThemePref) => void;
  /** Today's progress; null until the summary has loaded. */
  goals: SummaryPayload['goals'] | null;
  nextInterview: SummaryPayload['nextInterview'];
  /** A newer MCP session is asking for the browser; null when nobody is. */
  takeOver?: TakeOverBannerState | null;
  children: ReactNode;
}

export interface TakeOverBannerState {
  requestedAt: string;
  /** A hand-over or keep request is posting; both buttons stay disabled. */
  pending: boolean;
  /** The hand-over was accepted: this session is shutting down; both buttons stay disabled for good. */
  handingOver?: boolean;
  error: string | null;
  onHandOver: () => void;
  onKeep: () => void;
}

function TakeOverBanner({ state }: { state: TakeOverBannerState }) {
  const button = 'rounded-lg px-3 py-1 text-sm font-bold disabled:opacity-50';
  return (
    <div role="alert" data-takeover className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-coral-soft px-4 py-3 text-coral-ink">
      <div className="leading-tight">
        <b className="text-sm">{state.handingOver ? 'Handing over…' : 'A newer MCP session wants to take over'}</b>
        {state.error === null ? null : <small className="mt-0.5 block text-xs">{state.error}</small>}
      </div>
      <div className="flex gap-2">
        <button type="button" className={`${button} bg-violet text-on-violet`} disabled={state.pending || state.handingOver === true} onClick={state.onHandOver}>Hand over</button>
        <button type="button" className={`${button} bg-surface text-ink`} disabled={state.pending || state.handingOver === true} onClick={state.onKeep}>Keep this one</button>
      </div>
    </div>
  );
}

const NEXT_THEME: Record<ThemePref, ThemePref> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_ICON: Record<ThemePref, ReactNode> = {
  system: <Monitor className="h-3.5 w-3.5" aria-hidden="true" />,
  light: <Sun className="h-3.5 w-3.5" aria-hidden="true" />,
  dark: <Moon className="h-3.5 w-3.5" aria-hidden="true" />,
};

const RING_LABELS = [['applied', 'Applied'], ['invites', 'Invites'], ['messages', 'Messages today']] as const;

function Ring({ id, label, value, goal }: { id: string; label: string; value: number; goal: number }) {
  const fraction = Math.min(1, value / goal);
  return (
    <div data-ring={id} className="flex items-center gap-2">
      <svg viewBox="0 0 44 44" className="h-10 w-10" aria-hidden="true">
        <circle cx="22" cy="22" r="17" fill="none" stroke="var(--jh-line)" strokeWidth="6" />
        <motion.circle
          cx="22" cy="22" r="17" fill="none" stroke="var(--jh-violet)" strokeWidth="6" strokeLinecap="round" transform="rotate(-90 22 22)"
          initial={{ pathLength: 0 }} animate={{ pathLength: fraction }} transition={{ duration: 1, ease: 'easeOut' }}
        />
      </svg>
      <div className="leading-tight"><small className="block text-[11px] font-bold text-ink-muted">{label}</small><b className="text-sm text-ink">{value} / {goal}</b></div>
    </div>
  );
}

const interviewLabel = (at: string): string =>
  new Date(at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export default function Shell({ tab, onTab, needCount, generatedAt, onRefresh, theme, onTheme, goals, nextInterview, takeOver, children }: ShellProps) {
  return (
    <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
      {takeOver ? <TakeOverBanner state={takeOver} /> : null}
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet text-on-violet">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 7l-5 5 5 5" /><path d="M16 7l5 5-5 5" /><path d="M13.5 5l-3 14" />
            </svg>
          </span>
          <h1 className="text-[28px] font-extrabold leading-8 tracking-tight text-ink">J*b Hunt</h1>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {goals === null ? null : RING_LABELS.map(([id, label]) => (goals[id].goal > 0 ? <Ring key={id} id={id} label={label} value={goals[id].value} goal={goals[id].goal} /> : null))}
          {nextInterview === null ? null : (
            <div className="rounded-xl bg-violet-soft px-3 py-1.5 leading-tight" title={`${nextInterview.title} at ${nextInterview.company}`}>
              <small className="block text-[11px] font-bold text-violet-ink">Next interview</small>
              <b className="text-sm text-ink">{interviewLabel(nextInterview.at)} · {nextInterview.company}</b>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 text-xs text-ink-muted">
          {generatedAt === null ? null : <span>as of {formatAge(generatedAt, new Date())}</span>}
          <button type="button" className="inline-flex items-center gap-1 font-medium text-violet-ink hover:underline" onClick={onRefresh}>
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            refresh
          </button>
          <button
            type="button"
            aria-label={`Theme: ${theme}. Switch to ${NEXT_THEME[theme]}`}
            title={`Theme: ${theme}`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-surface text-ink-muted hover:text-ink"
            onClick={() => onTheme(NEXT_THEME[theme])}
          >
            {THEME_ICON[theme]}
          </button>
        </div>
      </header>
      <LayoutGroup id="tabs">
        <nav role="tablist" aria-label="Sections" className="mb-5 flex max-w-full gap-1 overflow-x-auto rounded-2xl bg-surface p-1">
          {TABS.map(({ id, label }) => {
            const on = id === tab;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => onTab(id)}
                className={`relative shrink-0 rounded-xl px-3.5 py-1.5 text-sm font-bold outline-none focus-visible:ring-2 focus-visible:ring-violet-ink ${on ? 'text-on-violet' : 'text-ink-muted hover:text-ink'}`}
              >
                {on ? (
                  <motion.span layoutId="tabpill" className="absolute inset-0 rounded-xl bg-violet" transition={{ type: 'spring', stiffness: 500, damping: 36 }} />
                ) : null}
                <span className="relative">{label}</span>
                {id === 'outreach' && needCount > 0 ? (
                  <span data-badge={needCount} className="relative ml-1.5 rounded-full bg-coral-soft px-1.5 text-xs font-bold text-coral-ink">{needCount}</span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </LayoutGroup>
      <main>{children}</main>
    </div>
  );
}
