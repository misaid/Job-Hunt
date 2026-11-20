import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import { Monitor, Moon, RefreshCw, Search, Sun } from 'lucide-react';
import { Tip, TooltipProvider } from '@/components/ui/tooltip';
import { TABS, type Tab, type ThemePref } from '@/lib/tabs';
import { formatAge, usageChipText } from '@/lib/format';
import type { SummaryPayload } from '../../shared/api-contract';
import brandMark from '../brand/favicon.svg';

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
  /** Who holds the shared browser and how many requests wait; hidden while the browser is idle. */
  browserQueue?: SummaryPayload['browserQueue'];
  /** Today's estimated tokens and claude cost; the chip is hidden while this is null or absent. */
  usageToday?: SummaryPayload['usageToday'];
  /** Opens the Usage card in Insights. */
  onUsage?: () => void;
  /** The dashboard can no longer reach the MCP server (it stopped or crashed). */
  disconnected?: boolean;
  /** Opens the search-and-jump palette; the button is the touch route to Ctrl/Cmd-K. */
  onPalette?: () => void;
  children: ReactNode;
}

const bannerShell = 'sticky top-0 z-30 -mx-4 mb-4 border-b-2 border-coral-ink bg-coral-soft px-4 py-3 text-coral-ink shadow-md sm:-mx-6 sm:px-6';

/** When the server stops every request fails; say so instead of leaving a dashboard that looks alive. */
function DisconnectedBanner() {
  return (
    <div role="alert" data-disconnected className={bannerShell}>
      <div className="mx-auto max-w-6xl leading-tight">
        <b className="text-sm">Disconnected from the MCP server</b>
        <small className="mt-1 block text-xs">
          The server stopped answering, so what you see may be out of date. Restart the MCP or open the dashboard from a running session.
        </small>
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
      <div className="leading-tight"><small className="block text-[11px] font-bold text-ink-muted">{label}</small><b className="text-sm tabular-nums text-ink">{value} / {goal}</b></div>
    </div>
  );
}

const interviewLabel = (at: string): string =>
  new Date(at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export default function Shell({ tab, onTab, needCount, generatedAt, onRefresh, theme, onTheme, goals, nextInterview, browserQueue, usageToday, onUsage, disconnected = false, onPalette, children }: ShellProps) {
  const nav = useRef<HTMLElement>(null);
  // On a phone the tab row scrolls: keep the open tab in view after a link, a reload or a route change.
  useEffect(() => {
    nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [tab]);
  return (
    // The app's one tooltip provider: every Tip below shares its delays.
    <TooltipProvider>
    <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
      <a href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only rounded-xl bg-violet px-3 py-2 text-sm font-bold text-on-violet focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50">Skip to content</a>
      {disconnected ? <DisconnectedBanner /> : null}
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <img src={brandMark} alt="" width={36} height={36} className="h-9 w-9 shrink-0" />
          <h1 className="text-[28px] font-extrabold leading-8 tracking-tight text-ink">J*b Hunt</h1>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {goals === null ? null : RING_LABELS.map(([id, label]) => (goals[id].goal > 0 ? <Ring key={id} id={id} label={label} value={goals[id].value} goal={goals[id].goal} /> : null))}
          {browserQueue === undefined || browserQueue.holding === null ? null : (
            <div
              data-browser-queue
              role="status"
              aria-live="polite"
              className="rounded-xl bg-coral-soft px-3 py-1.5 leading-tight"
              title="The browser runs one action at a time; the rest queue"
            >
              <small className="block text-[11px] font-bold text-coral-ink">Browser busy</small>
              <b className="text-sm text-ink">{browserQueue.holding}{browserQueue.waiting > 0 ? ` · ${browserQueue.waiting} waiting` : ''}</b>
              <span className="sr-only">The browser runs one action at a time; the rest queue</span>
            </div>
          )}
          {usageToday == null ? null : (
            <Tip label="An estimate: MCP traffic is estimated, claude CLI numbers are exact. Click to open the breakdown.">
              <button
                type="button"
                data-usage-chip
                // The one fade (200ms, fade only) when the first usage of the day appears; later polls keep the chip mounted.
                className="enter-late rounded-xl bg-surface px-3 py-1.5 text-sm font-bold tabular-nums text-ink outline-none focus-visible:ring-2 focus-visible:ring-violet-ink"
                onClick={onUsage}
              >
                {usageChipText(usageToday)}
              </button>
            </Tip>
          )}
          {nextInterview === null ? null : (
            <div className="rounded-xl bg-violet-soft px-3 py-1.5 leading-tight" title={`${nextInterview.title} at ${nextInterview.company}`}>
              <small className="block text-[11px] font-bold text-violet-ink">Next interview</small>
              <b className="text-sm text-ink">{interviewLabel(nextInterview.at)} · {nextInterview.company}</b>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 text-xs text-ink-muted">
          {generatedAt === null ? null : <span>as of {formatAge(generatedAt, new Date())}</span>}
          <button type="button" className="inline-flex min-h-6 items-center gap-1 px-1 font-medium text-violet-ink hover:underline" onClick={onRefresh}>
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Refresh
          </button>
          {onPalette === undefined ? null : (
            <Tip label="Search and jump (Ctrl/Cmd+K)">
              <button
                type="button"
                aria-label="Search and jump"
                aria-haspopup="dialog"
                aria-keyshortcuts="Control+K Meta+K"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-surface px-2 text-ink-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-violet-ink sm:h-7"
                onClick={onPalette}
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden text-xs font-medium sm:inline">Search</span>
              </button>
            </Tip>
          )}
          <Tip label={`Theme: ${theme}`}>
            <button
              type="button"
              aria-label={`Theme: ${theme}. Switch to ${NEXT_THEME[theme]}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-surface text-ink-muted hover:text-ink pointer-coarse:h-10 pointer-coarse:w-10"
              onClick={() => onTheme(NEXT_THEME[theme])}
            >
              {THEME_ICON[theme]}
            </button>
          </Tip>
        </div>
      </header>
      <LayoutGroup id="tabs">
        <nav ref={nav} aria-label="Sections" className="mb-5 flex max-w-full gap-1 overflow-x-auto rounded-2xl bg-surface p-1 pr-8 sm:pr-1 [mask-image:linear-gradient(to_right,black_85%,transparent)] sm:[mask-image:none]">
          {TABS.map(({ id, label }) => {
            const on = id === tab;
            return (
              <button
                key={id}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => onTab(id)}
                className={`relative shrink-0 rounded-xl px-3.5 py-1.5 text-sm font-bold outline-none focus-visible:ring-2 focus-visible:ring-violet-ink ${on ? 'text-on-violet' : 'text-ink-muted hover:text-ink'}`}
              >
                {on ? (
                  <motion.span layoutId="tabpill" className="absolute inset-0 rounded-xl bg-violet" transition={{ type: 'spring', stiffness: 500, damping: 36 }} />
                ) : null}
                <span className="relative">{label}</span>
                {id === 'outreach' && needCount > 0 ? (
                  <span data-badge={needCount} title={`${needCount} ${needCount === 1 ? 'reply is' : 'replies are'} waiting for you`} className="relative ml-1.5 rounded-full bg-coral-soft px-1.5 text-xs font-bold text-coral-ink">{needCount}</span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </LayoutGroup>
      <main id="main" tabIndex={-1} className="outline-none">{children}</main>
    </div>
    </TooltipProvider>
  );
}
