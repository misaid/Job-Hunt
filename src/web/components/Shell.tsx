import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { BarChart3, Check, Columns3, Ellipsis, Megaphone, MessageCircle, Moon, RefreshCw, Search, Send, Settings, Sun, Users, type LucideIcon } from 'lucide-react';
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
  /** Items waiting in Outreach; shown as a badge when above zero. */
  needCount: number;
  generatedAt: string | null;
  onRefresh: () => void;
  /** True from a Refresh press until the data has reloaded. The button then shows the pixel loader and, after 1.2s, how long it has run. */
  refreshing?: boolean;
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
  /** The Chat tab owns the phone screen: its header chrome is reduced to the in-chat options menu. */
  immersive?: boolean;
  /** A send is in flight: the other sections stay put until it finishes, so its outcome is not lost to another view. */
  navLocked?: boolean;
  children: ReactNode;
}

const bannerShell = 'sticky top-0 z-30 mx-[calc(-1*var(--jh-gutter))] mb-4 border-b-2 border-coral-ink bg-coral-soft px-[var(--jh-gutter)] py-3 text-coral-ink';

/** When the server stops every request fails; say so instead of leaving a dashboard that looks alive. */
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
  light: <Sun className="h-3.5 w-3.5" aria-hidden="true" />,
  dark: <Moon className="h-3.5 w-3.5" aria-hidden="true" />,
};

const asCount = (n: number): string => String(Math.round(n));

const RING_LABELS = [['applied', 'Applied'], ['invites', 'Invites'], ['messages', 'Messages']] as const;

/** The icon over each label in the phone's bottom bar. From md up the bar is the text row and the icons are hidden. */
const TAB_ICON: Record<Tab, LucideIcon> = { board: Columns3, outreach: Send, campaigns: Megaphone, people: Users, insights: BarChart3, chat: MessageCircle, settings: Settings };
/** On a phone the four everyday sections stay in the bar; the rest open from More. From md up nothing is hidden. */
const PHONE_TABS: readonly Tab[] = ['board', 'outreach', 'chat', 'insights'];
const MORE_TABS: readonly Tab[] = ['campaigns', 'people', 'settings'];
type NavKey = Tab | 'more';

function Ring({ id, label, value, goal }: { id: string; label: string; value: number; goal: number }) {
  const state = goalState(value, goal);
  const done = state === 'done';
  // The arc is one accent, and mint once the goal is met. It is drawn at its value on first paint and eases only when the value changes.
  const calm = useReducedMotion();
  return (
    <div
      data-ring={id}
      data-goal={state}
      className="flex min-w-0 items-center gap-1.5 rounded-2xl bg-surface px-2 py-1.5 ring-1 ring-line sm:gap-2.5 sm:px-3"
    >
      <span className="relative h-8 w-8 shrink-0 sm:h-10 sm:w-10">
        <svg viewBox="0 0 44 44" className="h-full w-full" aria-hidden="true">
          {goalFraction(value, goal) === 0
            // Nothing done yet: a thin dashed outline, not a full empty track, so it reads as a goal waiting and never as a stalled loader.
            ? <circle cx="22" cy="22" r="17" fill="none" stroke="var(--jh-ink-muted)" strokeOpacity="0.35" strokeWidth="2" strokeDasharray="1.5 5.2" strokeLinecap="round" />
            : <circle cx="22" cy="22" r="17" fill="none" stroke="var(--jh-line)" strokeWidth="5" />}
          {goalFraction(value, goal) === 0 ? null : (
            <motion.circle
              cx="22" cy="22" r="17" fill="none" stroke={done ? 'var(--jh-mint)' : 'var(--jh-accent)'} strokeWidth="5" strokeLinecap="round" transform="rotate(-90 22 22)"
              initial={false} animate={{ pathLength: goalFraction(value, goal) }} transition={{ duration: calm === true ? 0 : 0.3, ease: [0.23, 1, 0.32, 1] }}
            />
          )}
        </svg>
        {done ? <span aria-hidden="true" className="goal-check absolute inset-0 flex items-center justify-center text-mint-ink"><Check className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={3.25} /></span> : null}
      </span>
      <div className="min-w-0 leading-tight">
        <small className="block truncate text-[11px] font-bold text-ink-muted">{label}</small>
        <b className="text-sm tabular-nums text-ink"><NumberTicker value={value} format={asCount} /> / {goal}</b>
        {done ? <span className="sr-only"> goal met</span> : null}
      </div>
    </div>
  );
}

/**
 * Phone only: today's three goals as one 28px line instead of three 56px ring tiles, so the page starts higher. Same
 * labels, same numbers, same mint once a goal is met; the arc is a 16px static ring, and the words carry the state.
 */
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

type Box = { x: number; y: number; width: number; height: number };
const sameBoxes = (a: Partial<Record<NavKey, Box>>, b: Partial<Record<NavKey, Box>>): boolean => {
  const keys = new Set<NavKey>([...Object.keys(a), ...Object.keys(b)] as NavKey[]);
  for (const key of keys) {
    const first = a[key];
    const second = b[key];
    if (first?.x !== second?.x || first?.y !== second?.y || first?.width !== second?.width || first?.height !== second?.height) return false;
  }
  return true;
};

/**
 * The phone's More sheet. One surface over a scrim, with the existing modal focus helper: focus lands on the first row,
 * Tab stays inside, Escape closes, the page stops scrolling, and focus goes back to More. The scrim fades while the sheet
 * rises in parallel; reduced motion keeps only the short fade.
 */
function MoreSheet({ current, onPick, onClose, calm, locked }: { current: Tab; onPick: (tab: Tab) => void; onClose: () => void; calm: boolean; locked: boolean }) {
  const sheet = useRef<HTMLDivElement>(null);
  useModalFocus(sheet, { initialFocus: '[data-more-first]', onEscape: onClose });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <motion.div
        data-more-scrim
        aria-hidden="true"
        className="absolute inset-0 bg-scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: calm ? 0.12 : 0.18 } }}
        transition={{ duration: calm ? 0.12 : 0.2, ease: 'easeOut' }}
        onPointerDown={onClose}
      />
      <motion.div
        ref={sheet}
        id="more-sections"
        role="dialog"
        aria-modal="true"
        aria-label="More sections"
        className="relative w-full rounded-t-2xl border-t border-line bg-surface px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_24px_-18px_color-mix(in_srgb,var(--jh-scrim-ink)_30%,transparent)]"
        initial={calm ? { opacity: 0 } : { y: '100%' }}
        animate={calm ? { opacity: 1 } : { y: 0 }}
        exit={calm ? { opacity: 0, transition: { duration: 0.12 } } : { y: '100%', transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } }}
        transition={{ duration: calm ? 0.12 : 0.26, ease: [0.32, 0.72, 0, 1] }}
      >
        <span aria-hidden="true" className="mx-auto mb-2 block h-1 w-10 rounded-full bg-line" />
        <div className="space-y-1">
          {MORE_TABS.map((id, index) => {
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
                className={`flex min-h-14 w-full items-center gap-3 rounded-xl px-3 text-left font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? 'bg-primary text-primary-foreground' : disabled ? 'cursor-not-allowed text-ink-muted opacity-50' : 'text-ink hover:bg-surface-2'}`}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {TABS.find((entry) => entry.id === id)?.label}
              </button>
            );
          })}
        </div>
      </motion.div>
    </div>
  );
}

export default function Shell({ tab, onTab, needCount, generatedAt, onRefresh, refreshing = false, theme, onTheme, goals, nextInterview, browserQueue, disconnected = false, onPalette, immersive = false, navLocked = false, children }: ShellProps) {
  const nav = useRef<HTMLElement>(null);
  const brand = useBrand();
  // The solid strip behind the section bar appears once the page has scrolled past where the bar sits.
  const sentinel = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  const refreshElapsed = useSlowLoad(refreshing);
  const isPhone = useIsPhone();
  const [moreOpen, setMoreOpen] = useState(false);
  const calm = useReducedMotion();
  const hiddenActive = MORE_TABS.includes(tab);
  const moreLabel = hiddenActive ? TABS.find(({ id }) => id === tab)?.label ?? 'More' : 'More';
  const buttons = useRef<Partial<Record<NavKey, HTMLButtonElement | null>>>({});
  const [boxes, setBoxes] = useState<Partial<Record<NavKey, Box>>>({});
  // Each visible tab's box inside the bar, re-read when the open tab changes and whenever the bar resizes (rotation,
  // font load, a badge appearing). On a phone the hidden sections have no button, so More stands in for the open one.
  useLayoutEffect(() => {
    const measure = () => {
      const next: Partial<Record<NavKey, Box>> = {};
      const keys: readonly NavKey[] = isPhone ? [...PHONE_TABS, 'more'] : TABS.map(({ id }) => id);
      for (const id of keys) {
        const el = buttons.current[id];
        if (el) next[id] = { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
      }
      setBoxes((prev) => (sameBoxes(prev, next) ? prev : next));
    };
    measure();
    const bar = nav.current;
    if (bar === null || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(bar);
    return () => watch.disconnect();
  }, [tab, needCount, isPhone]);
  // A navigation from elsewhere (the palette, a link, a view) closes the sheet too.
  useEffect(() => { setMoreOpen(false); }, [tab]);
  // The tab under the mouse, for the hover wash that slides between tabs. Mouse only: touch and pen never set it.
  // On leaving the bar the wash stays on its last tab and fades out there; `fresh` is true when it starts from nothing (it fades in instead of sliding).
  const [hover, setHover] = useState<{ id: NavKey; on: boolean; fresh: boolean } | null>(null);
  const pillBox = boxes[isPhone && hiddenActive ? 'more' : tab];
  const hoverBox = hover === null ? undefined : boxes[hover.id];
  useEffect(() => {
    const el = sentinel.current;
    if (el === null || typeof IntersectionObserver === 'undefined') return undefined;
    const watch = new IntersectionObserver(([entry]) => setStuck(entry !== undefined && !entry.isIntersecting && entry.boundingClientRect.top < 0));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // On a phone the tab row scrolls: keep the open tab in view after a link, a reload or a route change.
  useEffect(() => {
    nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [tab]);
  return (
    // The app's one tooltip provider: every Tip below shares its delays.
    <TooltipProvider>
    <div data-immersive={immersive ? 'true' : undefined} className={`page-shell pb-[calc(var(--jh-nav-clear)+1.25rem+var(--jh-buddy-clear))] pt-[max(1rem,env(safe-area-inset-top))] md:pb-[calc(1.25rem+var(--jh-buddy-clear))] md:pt-5${immersive ? ' chat-immersive' : ''}`}>
      <a href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only rounded-xl bg-primary px-3 py-2 text-sm font-bold text-primary-foreground focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50">Skip to content</a>
      {disconnected ? <DisconnectedBanner /> : null}
      <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 md:mb-4 md:gap-y-3">
        <div className="order-1 flex items-center gap-2.5">
          <span className="shrink-0 rounded-[11px] ring-1 ring-line">
            <BrandTile className="block h-8 w-8 rounded-[10px] md:h-9 md:w-9" />
          </span>
          <span className="text-2xl font-extrabold leading-8 tracking-tight text-ink md:text-[28px]">{brand}</span>
        </div>
        {/* Phone: the goals are three equal columns under the brand. From sm up they sit in a row. */}
        <div className="order-3 grid w-full grid-cols-3 items-center gap-x-2 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-3 md:order-2 md:w-auto">
          {goals === null ? null : isPhone ? <PhoneGoals goals={goals} /> : RING_LABELS.map(([id, label]) => (goals[id].goal > 0 ? <Ring key={id} id={id} label={label} value={goals[id].value} goal={goals[id].goal} /> : null))}
          {browserQueue === undefined || browserQueue.holding === null ? null : (
            <div
              data-browser-queue
              role="status"
              aria-live="polite"
              className="col-span-3 rounded-xl bg-coral-soft px-3 py-1.5 leading-tight sm:col-span-1"
            >
              <small className="block text-[11px] font-bold text-coral-ink">Browser busy</small>
              <b className="text-sm text-ink">{browserQueue.holding}{browserQueue.waiting > 0 ? ` · ${browserQueue.waiting} waiting` : ''}</b>
              <span className="sr-only">The browser runs one action at a time; the rest queue</span>
            </div>
          )}
          {nextInterview === null || (isPhone && tab !== 'board') ? null : (
            <div className="col-span-3 rounded-xl bg-accent px-3 py-1.5 leading-tight max-sm:flex max-sm:items-baseline max-sm:gap-2 sm:col-span-1" title={`${nextInterview.title} at ${nextInterview.company}`}>
              <small className="block shrink-0 text-[11px] font-bold text-accent-foreground">Next interview</small>
              <b className="min-w-0 truncate text-sm text-ink">{interviewLabel(nextInterview.at)} · {nextInterview.company}</b>
            </div>
          )}
        </div>
        <div className="order-2 flex items-center gap-2 text-xs text-ink-muted sm:gap-3 md:order-3 md:ml-auto">
          {/* The slot is always there from sm up, at a fixed width, so Refresh and Search stay put when the text appears, changes or goes. */}
          <span className="hidden whitespace-nowrap text-right sm:inline-block sm:w-32" aria-hidden={generatedAt === null ? true : undefined}>{generatedAt === null ? null : `as of ${formatAge(generatedAt, new Date())}`}</span>
          <button type="button" aria-busy={refreshing ? true : undefined} data-refreshing={refreshing ? 'true' : undefined} className="inline-flex min-h-6 items-center justify-center gap-1 px-1 font-medium text-accent-foreground hover:underline pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={onRefresh}>
            {refreshing
              ? <span className="flex h-3.5 w-3.5 items-center justify-center sm:h-3 sm:w-3"><PixelLoader size="xs" /></span>
              : <RefreshCw className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />}
            <span className="sr-only sm:not-sr-only">Refresh</span>
            {refreshElapsed === null ? null : <span aria-hidden="true" data-elapsed className="tabular-nums text-ink-muted">{formatElapsed(refreshElapsed)}</span>}
          </button>
          {onPalette === undefined ? null : (
            <Tip label="Search and jump (Ctrl/Cmd+K)">
              <button
                type="button"
                aria-label="Search and jump"
                aria-haspopup="dialog"
                aria-keyshortcuts="Control+K Meta+K"
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-surface px-2 text-ink-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ring sm:h-7 pointer-coarse:h-11 pointer-coarse:min-w-11"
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
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-surface text-ink-muted hover:text-ink pointer-coarse:h-11 pointer-coarse:w-11"
              onClick={() => onTheme(NEXT_THEME[theme])}
            >
              {THEME_ICON[theme]}
            </button>
          </Tip>
        </div>
      </header>
        <div ref={sentinel} aria-hidden="true" className="-mb-px h-px" />
        {/* From md up the bar is sticky, always the full column width, and a solid canvas strip fades in behind it once the page scrolls so nothing shows through or around it. It has no size of its own on a phone. */}
        <div className="md:sticky md:top-0 md:z-20 md:-mt-2 md:mb-3 md:py-2">
          <span aria-hidden="true" data-stuck={stuck} className="nav-glass absolute inset-y-0 left-[calc(50%-50vw)] right-[calc(50%-50vw)] max-md:hidden" />
          {/* Phone: a floating bar at the bottom, where the thumb is, with an icon over each label. From md up it is the text row under the header. */}
          {/* Phone: a canvas-coloured fade under the floating bar, so cards scrolling past never show around or beneath it with a hard edge at the screen bottom. */}
          <span aria-hidden="true" className="nav-scrim md:hidden" />
          <nav
            ref={nav}
            aria-label="Sections"
            onPointerLeave={() => setHover((current) => (current === null ? null : { ...current, on: false, fresh: false }))}
            className="fixed inset-x-3 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-30 flex gap-0.5 rounded-2xl border border-line bg-surface p-1 shadow-[0_2px_10px_-6px_color-mix(in_srgb,var(--jh-scrim-ink)_22%,transparent)] md:relative md:inset-auto md:bottom-auto md:z-auto md:w-full md:max-w-full md:bg-surface md:shadow-none"
          >
            {/* The resting pill and the hover wash are positioned from each tab's measured box (not shared layout), so a scrolled page never adds a vertical jump to their slide. */}
            {hoverBox !== undefined ? (
              <motion.span
                aria-hidden="true"
                className="tab-hover pointer-events-none absolute left-0 top-0 rounded-xl max-md:hidden"
                initial={false}
                animate={{ ...hoverBox, opacity: hover?.on && hover.id !== tab ? 1 : 0 }}
                transition={hover?.fresh ? { x: { duration: 0 }, y: { duration: 0 }, width: { duration: 0 }, height: { duration: 0 }, opacity: { duration: 0.2 } } : { type: 'spring', duration: 0.2, bounce: 0 }}
              />
            ) : null}
            {pillBox !== undefined ? (
              <motion.span
                aria-hidden="true"
                className="pointer-events-none absolute left-0 top-0 rounded-xl bg-primary"
                initial={false}
                animate={pillBox}
                transition={{ type: 'spring', stiffness: 500, damping: 36 }}
              />
            ) : null}
            {(isPhone ? [...PHONE_TABS, 'more' as const] : TABS.map(({ id }) => id)).map((id) => {
              const tabClass = 'relative flex min-h-14 min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-0 py-1 text-[11px] font-bold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0 md:min-w-[2.75rem] md:flex-row md:shrink-0 md:px-3.5 md:py-1.5 md:text-sm';
              if (id === 'more') {
                return (
                  <button
                    key="more"
                    ref={(el) => { buttons.current.more = el; }}
                    type="button"
                    aria-label={hiddenActive ? `More: ${moreLabel}` : 'More'}
                    aria-haspopup="dialog"
                    aria-expanded={moreOpen}
                    aria-controls={moreOpen ? 'more-sections' : undefined}
                    aria-current={hiddenActive ? 'page' : undefined}
                    onClick={(event) => { event.currentTarget.focus(); setMoreOpen(true); }}
                    onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHover((current) => ({ id, on: true, fresh: current === null || !current.on })); }}
                    className={`${tabClass} ${hiddenActive ? 'text-primary-foreground' : 'text-ink-muted hover:text-ink'}`}
                  >
                    <Ellipsis className="relative h-5 w-5" aria-hidden="true" />
                    <span className="relative max-w-full truncate">{moreLabel}</span>
                  </button>
                );
              }
              const on = id === tab;
              const Icon = TAB_ICON[id];
              const locked = navLocked && !on;
              return (
                <button
                  key={id}
                  ref={(el) => { buttons.current[id] = el; }}
                  type="button"
                  aria-current={on ? 'page' : undefined}
                  aria-disabled={locked ? true : undefined}
                  title={locked ? 'Wait for the send to finish' : undefined}
                  onClick={() => { if (!locked) onTab(id); }}
                  onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHover((current) => ({ id, on: true, fresh: current === null || !current.on })); }}
                  className={`${tabClass} ${on ? 'text-primary-foreground' : locked ? 'cursor-not-allowed text-ink-muted opacity-50' : 'text-ink-muted hover:text-ink'}`}
                >
                  <Icon className="relative h-5 w-5 md:hidden" aria-hidden="true" />
                  <span className="relative max-w-full truncate">{TABS.find((entry) => entry.id === id)?.label}</span>
                  {id === 'outreach' && needCount > 0 ? (
                    <span data-badge={needCount} title={`${needCount} ${needCount === 1 ? 'reply' : 'replies'} waiting`} className="absolute right-1.5 top-0.5 min-w-4 rounded-full bg-coral-soft px-1 text-center text-[10px] font-bold leading-4 text-coral-ink md:relative md:right-auto md:top-auto md:ml-1.5 md:min-w-0 md:px-1.5 md:text-xs md:leading-normal">{needCount}</span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>
      <main id="main" tabIndex={-1} className="outline-none">
        <h1 className="sr-only">{TABS.find((entry) => entry.id === tab)?.label}</h1>
        {children}
      </main>
    </div>
    <AnimatePresence>
      {moreOpen && isPhone ? (
        <MoreSheet
          current={tab}
          onPick={(id) => { setMoreOpen(false); onTab(id); }}
          onClose={() => setMoreOpen(false)}
          calm={calm === true}
          locked={navLocked}
        />
      ) : null}
    </AnimatePresence>
    </TooltipProvider>
  );
}
