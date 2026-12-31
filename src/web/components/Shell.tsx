import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { BarChart3, Check, Columns3, Ellipsis, Megaphone, MessageCircle, Moon, RefreshCw, Search, Send, Settings, Sun, Users, type LucideIcon } from 'lucide-react';
import { SheetFrame } from '@/components/BottomSheet';
import { NumberTicker } from '@/components/NumberTicker';
import { PixelLoader } from '@/components/PixelLoader';
import { Tip, TooltipProvider } from '@/components/ui/tooltip';
import { goalFraction, goalState } from '@/lib/goals';
import { useIsPhone } from '@/lib/media';
import { useModalFocus } from '@/lib/modal-focus';
import { TABS, type Tab, type ThemePref } from '@/lib/tabs';
import { formatAge } from '@/lib/format';
import { formatElapsed, useSlowLoad } from '@/lib/elapsed';
import type { SummaryPayload } from '../../shared/api-contract';
import { BrandTile } from '@/components/BrandTile';
import { useBrand } from '@/lib/brand';

interface ShellProps {
  tab: Tab;
  onTab: (tab: Tab) => void;
  needCount: number;
  generatedAt: string | null;
  onRefresh: () => void;
  refreshing?: boolean;
  theme: ThemePref;
  onTheme: (next: ThemePref) => void;
  goals: SummaryPayload['goals'] | null;
  nextInterview: SummaryPayload['nextInterview'];
  browserQueue?: SummaryPayload['browserQueue'];
  disconnected?: boolean;
  onPalette?: () => void;
  immersive?: boolean;
  /** A detail page draws its own heading, so the section title is kept for screen readers only. */
  detail?: boolean;
  /** A send is in flight: the other sections stay put until it finishes, so its outcome is not lost to another view. */
  navLocked?: boolean;
  /** The wide workspace: Campaigns and People are views inside Outreach, so they leave the top bar. */
  workspace?: boolean;
  /** Sits beside the page title. */
  headingExtra?: ReactNode;
  children: ReactNode;
}

const bannerShell = 'sticky top-0 z-30 mb-4 rounded-xl border border-coral-ink/40 bg-coral-soft px-4 py-3 text-coral-ink';

function DisconnectedBanner() {
  return (
    <div role="alert" data-disconnected className={bannerShell}>
      <div className="leading-tight">
        <b className="text-sm">Disconnected from the MCP server</b>
        <small className="mt-1 block text-xs">
          Data may be out of date. Restart the MCP or reopen the dashboard.
        </small>
      </div>
    </div>
  );
}

const NEXT_THEME: Record<ThemePref, ThemePref> = { light: 'dark', dark: 'light' };
const THEME_ICON: Record<ThemePref, ReactNode> = {
  light: <Sun className="h-[18px] w-[18px]" aria-hidden="true" />,
  dark: <Moon className="h-[18px] w-[18px]" aria-hidden="true" />,
};

const asCount = (n: number): string => String(Math.round(n));

const RING_LABELS = [['applied', 'Applied'], ['invites', 'Invites'], ['messages', 'Messages']] as const;

const TAB_ICON: Record<Tab, LucideIcon> = { board: Columns3, outreach: Send, campaigns: Megaphone, people: Users, insights: BarChart3, chat: MessageCircle, settings: Settings };
const PHONE_TABS: readonly Tab[] = ['board', 'outreach', 'chat', 'insights'];
const MORE_TABS: readonly Tab[] = ['campaigns', 'people', 'settings'];
/** Views of Outreach once the three are one workspace. */
const WORKSPACE_VIEWS: readonly Tab[] = ['campaigns', 'people'];

function Ring({ id, label, value, goal }: { id: string; label: string; value: number; goal: number }) {
  const state = goalState(value, goal);
  const done = state === 'done';
  const calm = useReducedMotion();
  return (
    <div data-ring={id} data-goal={state} className="flex min-w-0 items-center gap-2.5 px-2.5 py-1">
      <span className="relative h-5 w-5 shrink-0">
        <svg viewBox="0 0 44 44" className="h-full w-full" aria-hidden="true">
          <circle cx="22" cy="22" r="18" fill="none" stroke="var(--jh-line)" strokeWidth="6" />
          {goalFraction(value, goal) === 0 ? null : (
            <motion.circle
              cx="22" cy="22" r="18" fill="none" stroke={done ? 'var(--jh-mint)' : 'var(--jh-accent)'} strokeWidth="6" strokeLinecap="round" transform="rotate(-90 22 22)"
              initial={false} animate={{ pathLength: goalFraction(value, goal) }} transition={{ duration: calm === true ? 0 : 0.3, ease: [0.23, 1, 0.32, 1] }}
            />
          )}
        </svg>
        {done ? <span aria-hidden="true" className="goal-check absolute inset-0 flex items-center justify-center text-mint-ink"><Check className="h-2.5 w-2.5" strokeWidth={4} /></span> : null}
      </span>
      <small className="min-w-0 flex-1 truncate text-sm text-ink-muted">{label}</small>
      <b className="text-sm font-medium tabular-nums text-ink"><NumberTicker value={value} format={asCount} /> / {goal}</b>
      {done ? <span className="sr-only"> goal met</span> : null}
    </div>
  );
}

function PhoneGoals({ goals }: { goals: SummaryPayload['goals'] }) {
  const shown = RING_LABELS.filter(([id]) => goals[id].goal > 0);
  if (shown.length === 0) return null;
  return (
    <div role="group" aria-label="Today's goals" data-phone-goals className="col-span-3 flex items-center justify-between gap-2 px-1">
      {shown.map(([id, label]) => {
        const { value, goal } = goals[id];
        const done = goalState(value, goal) === 'done';
        const fraction = goalFraction(value, goal);
        return (
          <span key={id} data-ring={id} data-goal={goalState(value, goal)} className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-ink-muted">
            <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 -rotate-90" aria-hidden="true">
              <circle cx="10" cy="10" r="7.5" fill="none" stroke="var(--jh-line)" strokeWidth="3" />
              {fraction === 0 ? null : <circle cx="10" cy="10" r="7.5" fill="none" stroke={done ? 'var(--jh-mint)' : 'var(--jh-accent)'} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${2 * Math.PI * 7.5 * fraction} ${2 * Math.PI * 7.5}`} />}
            </svg>
            <span className="truncate">{label}</span>
            <b className={`tabular-nums ${done ? 'text-mint-ink' : 'text-ink'}`}>{value}/{goal}</b>
            {done ? <span className="sr-only"> goal met</span> : null}
          </span>
        );
      })}
    </div>
  );
}

const interviewLabel = (at: string): string =>
  new Date(at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });

function MoreSheet({ current, items, onPick, onClose, locked, actions }: { current: Tab; items: readonly Tab[]; onPick: (tab: Tab) => void; onClose: () => void; locked: boolean; actions: ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null);
  useModalFocus(sheet, { initialFocus: '[data-more-first]', onEscape: onClose });
  return (
    <SheetFrame sheet={sheet} onClose={onClose} scrimAttr="data-more-scrim" id="more-sections" label="More sections" className="px-3">
      <div className="space-y-1">
        {items.map((id, index) => {
          const Icon = TAB_ICON[id];
          const active = id === current;
          const disabled = locked && !active;
          return (
            <button
              key={id}
              type="button"
              data-more-first={index === 0 ? 'true' : undefined}
              aria-current={active ? 'page' : undefined}
              aria-disabled={disabled ? true : undefined}
              title={disabled ? 'Wait for the send to finish' : undefined}
              onClick={() => { if (!disabled) onPick(id); }}
              className={`flex min-h-14 w-full items-center gap-3 rounded-xl px-3 text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? 'bg-surface-2 text-ink' : disabled ? 'cursor-not-allowed text-ink-muted opacity-50' : 'text-ink hover:bg-surface-2'}`}
            >
              <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              {TABS.find((entry) => entry.id === id)?.label}
            </button>
          );
        })}
      </div>
      <div data-more-actions className="mt-2 flex items-center gap-1 border-t border-line pt-2">{actions}</div>
    </SheetFrame>
  );
}

export default function Shell({ tab, onTab, needCount, generatedAt, onRefresh, refreshing = false, theme, onTheme, goals, nextInterview, browserQueue, disconnected = false, onPalette, immersive = false, detail = false, navLocked = false, workspace = false, headingExtra, children }: ShellProps) {
  const nav = useRef<HTMLElement>(null);
  const brand = useBrand();
  const refreshElapsed = useSlowLoad(refreshing);
  const isPhone = useIsPhone();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTabs = workspace ? MORE_TABS.filter((id) => !WORKSPACE_VIEWS.includes(id)) : MORE_TABS;
  const hiddenActive = moreTabs.includes(tab);
  const moreLabel = hiddenActive ? TABS.find(({ id }) => id === tab)?.label ?? 'More' : 'More';
  const inWorkspace = workspace && (tab === 'outreach' || tab === 'people' || tab === 'campaigns');
  const title = TABS.find((entry) => entry.id === (inWorkspace ? 'outreach' : tab))?.label;
  // Today's goals sit in the top bar; a phone has room for them only where the day is planned and reviewed.
  const phoneGoalsHere = tab === 'board' || tab === 'insights';
  useEffect(() => { setMoreOpen(false); }, [tab]);

  const sections = (
    <nav ref={nav} aria-label="Sections" className={isPhone ? 'tabbar' : 'top-nav'}>
      {(isPhone ? [...PHONE_TABS, 'more' as const] : TABS.map(({ id }) => id).filter((id) => !workspace || (id !== 'people' && id !== 'campaigns'))).map((id) => {
        const tabClass = isPhone
          ? 'relative flex min-h-14 min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-0 py-1 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring'
          : 'side-item';
        if (id === 'more') {
          return (
            <button
              key="more"
              type="button"
              aria-label={hiddenActive ? `More: ${moreLabel}` : 'More'}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              aria-controls={moreOpen ? 'more-sections' : undefined}
              aria-current={hiddenActive ? 'page' : undefined}
              onClick={(event) => { event.currentTarget.focus(); setMoreOpen(true); }}
              className={`${tabClass} ${hiddenActive ? 'text-ink' : 'text-ink-muted'}`}
            >
              <Ellipsis className="h-5 w-5" aria-hidden="true" />
              <span className="max-w-full truncate">More</span>
            </button>
          );
        }
        const on = id === tab || (inWorkspace && id === 'outreach');
        const Icon = TAB_ICON[id];
        const locked = navLocked && !on;
        return (
          <button
            key={id}
            type="button"
            aria-current={on ? 'page' : undefined}
            aria-disabled={locked ? true : undefined}
            title={locked ? 'Wait for the send to finish' : undefined}
            onClick={() => { if (!locked) onTab(id); }}
            className={`${tabClass} ${on ? 'text-ink' : locked ? 'cursor-not-allowed text-ink-muted opacity-50' : 'text-ink-muted hover:text-ink'}`}
          >
            <Icon className={isPhone ? 'h-5 w-5' : 'h-[18px] w-[18px] shrink-0'} aria-hidden="true" />
            <span className="max-w-full truncate">{TABS.find((entry) => entry.id === id)?.label}</span>
            {id === 'outreach' && needCount > 0 ? (
              <span data-badge={needCount} title={`${needCount} ${needCount === 1 ? 'reply' : 'replies'} waiting`} className={`min-w-5 rounded-full bg-coral-soft px-1.5 text-center text-xs font-medium leading-5 text-coral-ink ${isPhone ? 'absolute right-1.5 top-0.5' : 'ml-auto'}`}>{needCount}</span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );

  const refreshButton = (
    <button type="button" aria-busy={refreshing ? true : undefined} data-refreshing={refreshing ? 'true' : undefined} className={isPhone ? 'side-item flex-1 text-ink-muted hover:text-ink' : 'side-item text-ink-muted hover:text-ink'} title={isPhone ? undefined : 'Refresh'} onClick={onRefresh}>
      {refreshing
        ? <span className="flex h-[18px] w-[18px] items-center justify-center"><PixelLoader size="xs" /></span>
        : <RefreshCw className="h-[18px] w-[18px]" aria-hidden="true" />}
      <span className={isPhone ? undefined : 'sr-only'}>Refresh</span>
      {refreshElapsed === null ? null : <span aria-hidden="true" data-elapsed className="tabular-nums text-ink-muted">{formatElapsed(refreshElapsed)}</span>}
    </button>
  );
  const searchButton = onPalette === undefined ? null : (
    <Tip label="Search and jump (Ctrl/Cmd+K)">
      <button
        type="button"
        aria-label="Search and jump"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        className={isPhone ? 'side-icon' : 'side-item text-ink hover:text-ink'}
        onClick={onPalette}
      >
        <Search className="h-[18px] w-[18px]" aria-hidden="true" />
        {isPhone ? null : <><span>Search</span><kbd className="font-sans text-xs text-ink-muted max-xl:hidden">Ctrl K</kbd></>}
      </button>
    </Tip>
  );
  const themeButton = (
    <Tip label={`Theme: ${theme}`}>
      <button type="button" aria-label={`Theme: ${theme}. Switch to ${NEXT_THEME[theme]}`} className="side-icon" onClick={() => onTheme(NEXT_THEME[theme])}>
        {THEME_ICON[theme]}
      </button>
    </Tip>
  );

  const shownGoals = goals === null ? [] : RING_LABELS.filter(([id]) => goals[id].goal > 0);
  const status = (
    <>
      {browserQueue === undefined || browserQueue.holding === null ? null : (
        <div data-browser-queue role="status" aria-live="polite" className="side-note bg-coral-soft">
          <small className="block text-xs font-medium text-coral-ink">Browser busy</small>
          <b className="text-sm font-medium text-ink">{browserQueue.holding}{browserQueue.waiting > 0 ? ` · ${browserQueue.waiting} waiting` : ''}</b>
          <span className="sr-only">The browser runs one action at a time; the rest queue</span>
        </div>
      )}
      {nextInterview === null || (isPhone && tab !== 'board') ? null : (
        <div className="side-note bg-surface-2" title={`${nextInterview.title} at ${nextInterview.company}`}>
          <small className="block text-xs font-medium text-ink-muted">Next interview</small>
          <b className="block truncate text-sm font-medium text-ink">{interviewLabel(nextInterview.at)} · {nextInterview.company}</b>
        </div>
      )}
    </>
  );

  return (
    <TooltipProvider>
    <div data-tab={tab} data-immersive={immersive ? 'true' : undefined} className={`page-shell${immersive ? ' chat-immersive' : ''}`}>
      <a href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only rounded-xl bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50">Skip to content</a>
      <header className="app-side">
        <div className="flex min-w-0 items-center gap-2.5 px-2.5 max-md:px-0">
          <BrandTile className="block h-7 w-7 shrink-0 rounded-lg max-md:hidden" />
          <span className="truncate text-[15px] font-semibold tracking-tight text-ink max-md:hidden">{brand}</span>
          {isPhone ? <span aria-hidden="true" data-phone-title className="truncate text-base font-semibold tracking-tight text-ink">{title}</span> : null}
        </div>
        {isPhone ? (
          <>
            <div className="flex items-center justify-end">{searchButton}</div>
            <div className="col-span-2 space-y-2 empty:hidden">
              {shownGoals.length === 0 || goals === null || !phoneGoalsHere ? null : <PhoneGoals goals={goals} />}
              {status}
            </div>
          </>
        ) : (
          <>
            {shownGoals.length === 0 || goals === null ? null : (
              <div role="group" aria-label="Today's goals" className="top-goals">
                {shownGoals.map(([id, label]) => <Ring key={id} id={id} label={label} value={goals[id].value} goal={goals[id].goal} />)}
              </div>
            )}
            {sections}
            <div className="top-tools">
              {status}
              <p className="top-age text-xs text-ink-muted" aria-hidden={generatedAt === null ? true : undefined}>{generatedAt === null ? null : `as of ${formatAge(generatedAt, new Date())}`}</p>
              {refreshButton}
              {searchButton}
              {themeButton}
            </div>
          </>
        )}
      </header>
      {isPhone ? sections : null}
      <div className="app-main">
        {disconnected ? <DisconnectedBanner /> : null}
        <main id="main" tabIndex={-1} className="outline-none">
          {headingExtra === undefined ? <h1 className={detail || immersive ? 'sr-only' : 'page-title'}>{title}</h1> : isPhone ? (
            <><h1 className="page-title">{title}</h1><div className="ws-phone-switch">{headingExtra}</div></>
          ) : (
            <div className="page-title ws-title"><h1>{title}</h1>{headingExtra}</div>
          )}
          {children}
        </main>
      </div>
    </div>
    <AnimatePresence>
      {moreOpen && isPhone ? (
        <MoreSheet
          current={tab}
          items={moreTabs}
          onPick={(id) => { setMoreOpen(false); onTab(id); }}
          onClose={() => setMoreOpen(false)}
          locked={navLocked}
          actions={<>{refreshButton}{themeButton}</>}
        />
      ) : null}
    </AnimatePresence>
    </TooltipProvider>
  );
}
