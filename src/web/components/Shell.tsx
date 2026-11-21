import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import { BarChart3, Columns3, Megaphone, Monitor, Moon, RefreshCw, Search, Send, Settings, Sun, Users, type LucideIcon } from 'lucide-react';
import { Tip, TooltipProvider } from '@/components/ui/tooltip';
import { TABS, type Tab, type ThemePref } from '@/lib/tabs';
import { formatAge } from '@/lib/format';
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

/** The icon over each label in the phone's bottom bar. From md up the bar is the text row and the icons are hidden. */
const TAB_ICON: Record<Tab, LucideIcon> = { board: Columns3, outreach: Send, campaigns: Megaphone, people: Users, insights: BarChart3, settings: Settings };

function Ring({ id, label, value, goal }: { id: string; label: string; value: number; goal: number }) {
  const fraction = Math.min(1, value / goal);
  return (
    <div data-ring={id} className="flex min-w-0 items-center gap-1.5 sm:gap-2">
      <svg viewBox="0 0 44 44" className="h-8 w-8 shrink-0 sm:h-10 sm:w-10" aria-hidden="true">
        <circle cx="22" cy="22" r="17" fill="none" stroke="var(--jh-line)" strokeWidth="6" />
        <motion.circle
          cx="22" cy="22" r="17" fill="none" stroke="var(--jh-violet)" strokeWidth="6" strokeLinecap="round" transform="rotate(-90 22 22)"
          initial={{ pathLength: 0 }} animate={{ pathLength: fraction }} transition={{ duration: 0.7, ease: [0.23, 1, 0.32, 1] }}
        />
      </svg>
      <div className="min-w-0 leading-tight"><small className="block truncate text-[11px] font-bold text-ink-muted">{label.split(' ')[0]}{label.includes(' ') ? <span className="hidden sm:inline"> {label.slice(label.indexOf(' ') + 1)}</span> : null}</small><b className="text-sm tabular-nums text-ink">{value} / {goal}</b></div>
    </div>
  );
}

const interviewLabel = (at: string): string =>
  new Date(at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export default function Shell({ tab, onTab, needCount, generatedAt, onRefresh, theme, onTheme, goals, nextInterview, browserQueue, disconnected = false, onPalette, children }: ShellProps) {
  const nav = useRef<HTMLElement>(null);
  // On a phone the tab row scrolls: keep the open tab in view after a link, a reload or a route change.
  useEffect(() => {
    nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [tab]);
  return (
    // The app's one tooltip provider: every Tip below shares its delays.
    <TooltipProvider>
    <div className="mx-auto max-w-6xl px-4 pb-[calc(var(--jh-nav-clear)+1.25rem)] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 md:pb-5 md:pt-5">
      <a href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only rounded-xl bg-violet px-3 py-2 text-sm font-bold text-on-violet focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50">Skip to content</a>
      {disconnected ? <DisconnectedBanner /> : null}
      <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 md:mb-4 md:gap-y-3">
        <div className="order-1 flex items-center gap-2.5">
          <img src={brandMark} alt="" width={36} height={36} className="h-8 w-8 shrink-0 md:h-9 md:w-9" />
          <h1 className="text-2xl font-extrabold leading-8 tracking-tight text-ink md:text-[28px]">J*b Hunt</h1>
        </div>
        {/* Phone: the goals are three equal columns under the brand. From sm up they sit in a row. */}
        <div className="order-3 grid w-full grid-cols-3 items-center gap-x-2 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-5 md:order-2 md:w-auto">
          {goals === null ? null : RING_LABELS.map(([id, label]) => (goals[id].goal > 0 ? <Ring key={id} id={id} label={label} value={goals[id].value} goal={goals[id].goal} /> : null))}
          {browserQueue === undefined || browserQueue.holding === null ? null : (
            <div
              data-browser-queue
              role="status"
              aria-live="polite"
              className="col-span-3 rounded-xl bg-coral-soft px-3 py-1.5 leading-tight sm:col-span-1"
              title="The browser runs one action at a time; the rest queue"
            >
              <small className="block text-[11px] font-bold text-coral-ink">Browser busy</small>
              <b className="text-sm text-ink">{browserQueue.holding}{browserQueue.waiting > 0 ? ` · ${browserQueue.waiting} waiting` : ''}</b>
              <span className="sr-only">The browser runs one action at a time; the rest queue</span>
            </div>
          )}
          {nextInterview === null ? null : (
            <div className="col-span-3 rounded-xl bg-violet-soft px-3 py-1.5 leading-tight sm:col-span-1" title={`${nextInterview.title} at ${nextInterview.company}`}>
              <small className="block text-[11px] font-bold text-violet-ink">Next interview</small>
              <b className="text-sm text-ink">{interviewLabel(nextInterview.at)} · {nextInterview.company}</b>
            </div>
          )}
        </div>
        <div className="order-2 flex items-center gap-2 text-xs text-ink-muted sm:gap-3 md:order-3">
          {generatedAt === null ? null : <span className="hidden sm:inline">as of {formatAge(generatedAt, new Date())}</span>}
          <button type="button" className="inline-flex min-h-6 items-center justify-center gap-1 px-1 font-medium text-violet-ink hover:underline pointer-coarse:min-h-10 pointer-coarse:min-w-10" onClick={onRefresh}>
            <RefreshCw className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Refresh</span>
          </button>
          {onPalette === undefined ? null : (
            <Tip label="Search and jump (Ctrl/Cmd+K)">
              <button
                type="button"
                aria-label="Search and jump"
                aria-haspopup="dialog"
                aria-keyshortcuts="Control+K Meta+K"
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-surface px-2 text-ink-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-violet-ink sm:h-7 pointer-coarse:h-10 pointer-coarse:min-w-10"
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
        {/* Phone: a floating bar at the bottom, where the thumb is, with an icon over each label. From md up it is the text row under the header. */}
        <nav
          ref={nav}
          aria-label="Sections"
          className="fixed inset-x-3 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-30 flex gap-0.5 rounded-2xl border border-line bg-surface p-1 shadow-lg md:static md:z-auto md:mb-5 md:max-w-full md:overflow-x-auto md:border-0 md:shadow-none"
        >
          {TABS.map(({ id, label }) => {
            const on = id === tab;
            const Icon = TAB_ICON[id];
            return (
              <button
                key={id}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => onTab(id)}
                className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-0 py-1.5 text-[10px] font-bold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-violet-ink min-[400px]:text-[11px] md:flex-none md:shrink-0 md:flex-row md:px-3.5 md:text-sm ${on ? 'text-on-violet' : 'text-ink-muted hover:text-ink'}`}
              >
                {on ? (
                  <motion.span layoutId="tabpill" className="absolute inset-0 rounded-xl bg-violet" transition={{ type: 'spring', stiffness: 500, damping: 36 }} />
                ) : null}
                <Icon className="relative h-5 w-5 md:hidden" aria-hidden="true" />
                <span className="relative max-w-full truncate">{label}</span>
                {id === 'outreach' && needCount > 0 ? (
                  <span data-badge={needCount} title={`${needCount} ${needCount === 1 ? 'reply is' : 'replies are'} waiting for you`} className="absolute right-1.5 top-0.5 min-w-4 rounded-full bg-coral-soft px-1 text-center text-[10px] font-bold leading-4 text-coral-ink md:relative md:right-auto md:top-auto md:ml-1.5 md:min-w-0 md:px-1.5 md:text-xs md:leading-normal">{needCount}</span>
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
