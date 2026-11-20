import { Suspense, useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { AsyncPanel, ResolvedPanel } from '@/components/AsyncPanel';
import JobPanel from '@/components/JobPanel';
import Shell from '@/components/Shell';
import { Toast, type ToastMessage } from '@/components/Toast';
import { useEndpoint, postJson, useServerLiveness } from '@/lib/api';
import { usePersonActions } from '@/lib/person-actions';
import { ActionsAvailableContext } from '@/lib/actions-available';
import { afterLoad, lazyView } from '@/lib/lazy-views';
import { isTypingTarget, queueFromRungs, waitingReplyCount } from '@/lib/outreach';
import { globalShortcut, type PaletteTarget } from '@/lib/palette';
import { formatHash, parseHash } from '@/lib/route';
import { useVisiblePollTick } from '@/lib/visible-poll';
import { applyTheme, readTheme, type Tab, type ThemePref } from '@/lib/tabs';
import CampaignDetail from '@/views/CampaignDetail';
import Board from '@/views/Board';
import Campaigns from '@/views/Campaigns';
import Outreach, { type DraftMemory } from '@/views/Outreach';
import People from '@/views/People';
import Settings from '@/views/Settings';
import Variants from '@/views/Variants';

// Charts live only on these two views, so the charting library stays out of the first load.
// They download when the browser is idle and then render directly (see lazy-views), so the first visit has no Suspense wait.
const personDetailView = lazyView(() => import('@/views/PersonDetail'));
const insightsView = lazyView(() => import('@/views/Insights'));
// The palette is only needed once opened; it too loads when idle so Ctrl/Cmd-K opens it with no wait.
const paletteView = lazyView(() => import('@/components/CommandPalette'));
import type PaletteType from '@/components/CommandPalette';
import type InsightsType from '@/views/Insights';
import type PersonDetailType from '@/views/PersonDetail';
import type { GroupBy } from '../shared/analytics-contract';
import type {
  CampaignDetailPayload,
  CampaignsPayload,
  JobDetailPayload,
  JobPayload,
  JobsPayload,
  PeoplePayload,
  PerfPayload,
  PersonDetailPayload,
  SettingsPayload,
  SummaryPayload,
  VariantsPayload,
} from '../shared/api-contract';

const SUMMARY_POLL_MS = 3000;

/** Picks the component once per mount, so a preload that lands later never swaps the type and remounts the view. */
function InsightsHost(props: ComponentProps<typeof InsightsType>) {
  const [View] = useState(() => insightsView.current());
  return <Suspense fallback={null}><View {...props} /></Suspense>;
}
function PaletteHost(props: ComponentProps<typeof PaletteType>) {
  const [View] = useState(() => paletteView.current());
  return <Suspense fallback={null}><View {...props} /></Suspense>;
}
function PersonDetailHost(props: ComponentProps<typeof PersonDetailType>) {
  const [View] = useState(() => personDetailView.current());
  return <Suspense fallback={null}><View {...props} /></Suspense>;
}

/** The person page with its check, snooze and note actions, and the toast they speak through. */
function PersonPageHost({ personId, onReload, onChanged, ...detail }: Omit<ComponentProps<typeof PersonDetailType>, 'actions'> & { personId: string; onReload: () => void; onChanged: () => void }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const actions = usePersonActions(personId, {
    reload: onReload,
    changed: onChanged,
    toast: (text, kind) => setToast({ id: Date.now(), text, ...(kind === undefined ? {} : { kind }) }),
  });
  return (
    <>
      <PersonDetailHost {...detail} actions={actions} />
      <Toast toast={toast} onDone={dismiss} />
    </>
  );
}

export default function App() {
  // The URL hash carries the tab and the open campaign or person, so a reload, a bookmark and Back all work.
  const [initial] = useState(() => parseHash(window.location.hash));
  const [tab, setTab] = useState<Tab>(initial.tab);
  // Company grouping is the useful default: variant attribution only exists
  // for sends that recorded a variantId, which older rows never did.
  const [groupBy, setGroupBy] = useState<GroupBy>('company');
  const [campaignId, setCampaignId] = useState<string | null>(initial.campaignId);
  const [campaignOrigin, setCampaignOrigin] = useState<'campaigns' | 'person'>('campaigns');
  const [personId, setPersonId] = useState<string | null>(initial.personId);
  const [peopleFocus, setPeopleFocus] = useState<readonly string[] | null>(null);
  const [generated, setGenerated] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  // A check or a note changed the open person: refetch just that page, not every view.
  const [personTick, setPersonTick] = useState(0);
  // Archiving changes Today's counts but must not remount the view the reader is working in.
  const [summaryTick, setSummaryTick] = useState(0);
  const [theme, setTheme] = useState<ThemePref>(() => readTheme());
  const [jobId, setJobId] = useState<string | null>(null);
  // A person's page can hand them to Outreach, which then opens on that person.
  const [outreachPerson, setOutreachPerson] = useState<string | null>(null);
  // Drafts and triage live here, above the views, so leaving Outreach (Open person, another tab) loses neither.
  const draftMemory = useRef<DraftMemory>(new Map());
  const [triage, setTriage] = useState(false);
  const [palette, setPalette] = useState<'search' | 'help' | null>(null);
  // The header chip opens Insights and asks the Usage card to scroll into view once it has mounted.
  const [revealUsage, setRevealUsage] = useState(false);
  const usageRevealed = useCallback(() => setRevealUsage(false), []);

  useEffect(() => { applyTheme(theme); }, [theme]);
  useEffect(() => {
    // Not in the first moments of the load: a short wait after it, or at once on the first sign of the reader reaching for a tab.
    let started = false;
    const go = (): void => { if (started) return; started = true; void insightsView.preload(); void personDetailView.preload(); void paletteView.preload(); };
    const cancel = afterLoad(go, 400);
    const events = ['pointerover', 'focusin', 'touchstart'] as const;
    const intent = (): void => go();
    for (const name of events) window.addEventListener(name, intent, { once: true, passive: true });
    return () => { cancel(); for (const name of events) window.removeEventListener(name, intent); };
  }, []);
  useEffect(() => {
    const next = formatHash({ tab, campaignId, personId });
    if (window.location.hash === next) return;
    // The first view replaces the empty hash; every later move is a history entry Back can return to.
    if (window.location.hash === '') window.history.replaceState(null, '', next);
    else window.history.pushState(null, '', next);
  }, [tab, campaignId, personId]);
  useEffect(() => {
    const onRoute = (): void => {
      const route = parseHash(window.location.hash);
      setTab(route.tab);
      setCampaignId(route.campaignId);
      setPersonId(route.personId);
      setJobId(null);
    };
    window.addEventListener('popstate', onRoute);
    window.addEventListener('hashchange', onRoute);
    return () => { window.removeEventListener('popstate', onRoute); window.removeEventListener('hashchange', onRoute); };
  }, []);
  useEffect(() => {
    if (jobId === null) return undefined;
    // The palette handles its own Escape; one press closes one layer.
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape' && !event.defaultPrevented) setJobId(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [jobId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const shortcut = globalShortcut(event, isTypingTarget(event.target));
      if (shortcut === null) return;
      // Over another dialog (the send check, a drawer) the keys do nothing: stacked modals would fight over focus.
      if (document.querySelector('[role="dialog"]') !== null) return;
      event.preventDefault();
      setPalette(shortcut === 'help' ? 'help' : 'search');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const { disconnected, actionsAvailable } = useServerLiveness();
  // The browser queue in the status strip lasts seconds, so the summary is re-read in the background while the tab is visible.
  const pollTick = useVisiblePollTick(SUMMARY_POLL_MS);
  const summary = useEndpoint<SummaryPayload>('/api/summary', `${refresh}.${summaryTick}.${pollTick}`);
  const needCount = summary.data === null ? 0 : waitingReplyCount(summary.data.rungs);
  // What holds the browser now, from the summary already polled: the checks wait for it, sends do not.
  const browserBusy = summary.data?.browserQueue?.holding ?? null;

  const onSummaryLoaded = useCallback((payload: SummaryPayload): void => setGenerated(payload.generatedAt), []);
  const wake = async (id: string): Promise<void> => {
    try { await postJson('/api/today/unsnooze', { personId: id }); } catch { return; }
    setSummaryTick((value) => value + 1);
  };
  const snoozedPerson = personId === null ? undefined : summary.data?.rungs.snoozed?.find((entry) => entry.personId === personId);
  const queuedIds = new Set(summary.data === null ? [] : queueFromRungs(summary.data.rungs, new Set()).flatMap((group) => group.entries.map((entry) => entry.personId)));
  /** Opens Outreach on the first queued person at the job's company. False, with nothing changed, when no one there is waiting. */
  const nudgeCompany = (job: JobPayload): boolean => {
    const wanted = job.company.trim().toLowerCase();
    const entries = summary.data === null ? [] : queueFromRungs(summary.data.rungs, new Set()).flatMap((group) => group.entries);
    const match = entries.find((entry) => (job.campaignId !== null && entry.campaignId === job.campaignId) || (wanted !== '' && entry.subtitle.toLowerCase().includes(wanted)));
    if (match === undefined) return false;
    changeTab('outreach');
    setOutreachPerson(match.personId);
    return true;
  };
  const changeTab = (next: Tab): void => {
    // The lazy views are fetched before the switch, so a first click inside the preload window renders the real view, not the Suspense stand-in.
    const pending = next === 'insights' && !insightsView.ready() ? insightsView.preload() : null;
    if (pending === null) commitTab(next);
    else void pending.then(() => commitTab(next));
  };
  const commitTab = (next: Tab): void => {
    setOutreachPerson(null);
    setTab(next);
    setJobId(null);
    setCampaignId(null);
    setPersonId(null);
    // The scope belongs to the high-score link that opened it, not to the tab.
    setPeopleFocus(null);
  };

  /** Palette choices only navigate. */
  const goTo = (target: PaletteTarget): void => {
    setPalette(null);
    if (target.kind === 'tab') changeTab(target.tab);
    else if (target.kind === 'person') openPerson(target.id);
    else if (target.kind === 'campaign') openCampaign(target.id);
    else if (target.kind === 'job') { setCampaignId(null); setPersonId(null); setPeopleFocus(null); setTab('board'); setJobId(target.id); }
  };

  const openCampaign = (id: string, origin: 'campaigns' | 'person' = 'campaigns'): void => {
    setCampaignOrigin(origin);
    setJobId(null);
    setCampaignId(id);
    setTab('campaigns');
  };

  const closeCampaign = (): void => {
    setCampaignId(null);
    // Opening a campaign from a person should return to that person, not dump
    // the reader on the campaign list they never visited.
    if (campaignOrigin === 'person') setTab('people');
  };

  const openPerson = (id: string): void => {
    setPersonId(id);
    setTab('people');
  };

  return (
    <MotionConfig reducedMotion="user">
      <ActionsAvailableContext.Provider value={actionsAvailable}>
      <Shell
        tab={tab}
        onTab={changeTab}
        needCount={needCount}
        generatedAt={generated}
        onRefresh={() => setRefresh((value) => value + 1)}
        theme={theme}
        onTheme={setTheme}
        goals={summary.data?.goals ?? null}
        nextInterview={summary.data?.nextInterview ?? null}
        browserQueue={summary.data?.browserQueue}
        disconnected={disconnected}
        onPalette={() => setPalette('search')}
        usageToday={summary.data?.usageToday ?? null}
        onUsage={() => { setRevealUsage(true); changeTab('insights'); }}
      >
        {tab === 'board' ? (
          <AsyncPanel<JobsPayload> path="/api/jobs" reloadKey={refresh} label="The board">
            {(payload) => <Board payload={payload} onOpenJob={setJobId} onNudge={nudgeCompany} />}
          </AsyncPanel>
        ) : null}
        {tab === 'outreach' ? (
          // The summary App already polls: one request, not a second one for this view.
          <ResolvedPanel<SummaryPayload> result={summary} label="Outreach" onLoaded={onSummaryLoaded}>
            {(payload) => <Outreach payload={payload} initialPersonId={outreachPerson} onOpenPerson={openPerson} onSent={() => setSummaryTick((value) => value + 1)} memory={draftMemory.current} triage={triage} onTriageChange={setTriage} browserBusy={browserBusy} />}
          </ResolvedPanel>
        ) : null}
        {tab === 'campaigns' ? (
          campaignId === null ? (
            <AsyncPanel<CampaignsPayload> path="/api/campaigns" reloadKey={refresh} label="Campaigns">
              {(payload) => <Campaigns payload={payload} onOpen={openCampaign} onChanged={() => setSummaryTick((value) => value + 1)} />}
            </AsyncPanel>
          ) : (
            <AsyncPanel<CampaignDetailPayload> path={`/api/campaign/${encodeURIComponent(campaignId)}`} reloadKey={refresh} label="This campaign">
              {(payload) => <CampaignDetail payload={payload} onBack={closeCampaign} onChanged={() => setSummaryTick((value) => value + 1)} onOpenPerson={openPerson} onOpenJob={setJobId} />}
            </AsyncPanel>
          )
        ) : null}
        {tab === 'people' ? (
          personId === null ? (
            <AsyncPanel<PeoplePayload> path="/api/people" reloadKey={refresh} label="People">
              {(payload) => (
                <People
                  payload={payload}
                  onOpen={openPerson}
                  onOpenCampaign={openCampaign}
                  focusIds={peopleFocus}
                  onClearFocus={() => setPeopleFocus(null)}
                />
              )}
            </AsyncPanel>
          ) : (
            <AsyncPanel<PersonDetailPayload> path={`/api/person/${encodeURIComponent(personId)}`} reloadKey={`${refresh}.${personTick}`} label="This person">
              {(payload) => (
                <Suspense fallback={null}>
                  <PersonPageHost key={personId} personId={personId} browserBusy={browserBusy} onReload={() => setPersonTick((value) => value + 1)} onChanged={() => setSummaryTick((value) => value + 1)} payload={payload} onBack={() => setPersonId(null)} {...(snoozedPerson === undefined ? {} : { snoozedUntil: snoozedPerson.until, onWake: () => { void wake(personId); } })} {...(queuedIds.has(personId) ? { onReply: () => { changeTab('outreach'); setOutreachPerson(personId); } } : {})} onOpenCampaign={(id) => openCampaign(id, 'person')} />
                </Suspense>
              )}
            </AsyncPanel>
          )
        ) : null}
        {tab === 'insights' ? (
          <AsyncPanel<PerfPayload> path={`/api/perf?groupBy=${groupBy}`} reloadKey={refresh} label="Insights" keepPrevious="perf">
            {(payload) => <InsightsHost payload={payload} groupBy={groupBy} onGroupBy={setGroupBy} revealUsage={revealUsage} onUsageRevealed={usageRevealed} />}
          </AsyncPanel>
        ) : null}
        {tab === 'settings' ? (
          <div className="space-y-8">
            <AsyncPanel<SettingsPayload> path="/api/settings" reloadKey={refresh} label="Settings">
              {(payload) => <Settings payload={payload} />}
            </AsyncPanel>
            <AsyncPanel<VariantsPayload> path="/api/variants" reloadKey={refresh} label="Variants">
              {(payload) => <Variants payload={payload} />}
            </AsyncPanel>
          </div>
        ) : null}
        {palette === null ? null : <PaletteHost initial={palette} onClose={() => setPalette(null)} onPick={goTo} />}
        <AnimatePresence>
          {jobId === null ? null : (
            <JobPanelHost
              key={jobId}
              jobId={jobId}
              refresh={refresh}
              onClose={() => setJobId(null)}
              onOpenCampaign={openCampaign}
              onOpenOutreach={() => changeTab('outreach')}
              onChanged={(close) => { if (close) setJobId(null); setRefresh((value) => value + 1); }}
            />
          )}
        </AnimatePresence>
      </Shell>
      </ActionsAvailableContext.Provider>
    </MotionConfig>
  );
}

interface JobPanelHostProps {
  jobId: string;
  refresh: number;
  onClose: () => void;
  onOpenCampaign: (campaignId: string) => void;
  onOpenOutreach: (jobId: string) => void;
  /** Called after a clear or restore from the panel, so the board reloads. */
  onChanged: (close: boolean) => void;
}

/** Loads one job's detail and shows the drawer; stays out of the way until the payload is here. */
function JobPanelHost({ jobId, refresh, onClose, onOpenCampaign, onOpenOutreach, onChanged }: JobPanelHostProps) {
  const { data, error } = useEndpoint<JobDetailPayload>(`/api/job/${encodeURIComponent(jobId)}`, refresh);
  const [writeError, setWriteError] = useState<string | null>(null);
  if (data === null) return error === null ? null : <p className="fixed bottom-4 right-4 z-50 rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">{error}</p>;
  const write = async (route: string, body: unknown): Promise<void> => {
    // A new attempt starts clean: an old failure must not outlive the retry that succeeded.
    setWriteError(null);
    try {
      await postJson(`/api/job/${encodeURIComponent(jobId)}/${route}`, body);
      onChanged(route !== 'interview' && route !== 'description');
    } catch (err) {
      setWriteError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <>
      <JobPanel
        detail={data}
        onClose={onClose}
        onOpenCampaign={onOpenCampaign}
        onOpenOutreach={onOpenOutreach}
        onClear={() => { void write('status', { status: 'skipped' }); }}
        onRestore={() => { void write('restore', {}); }}
        onSetInterview={(_, at) => { void write('interview', { at }); }}
        onSaveDescription={(_, description) => write('description', { description })}
      />
      {writeError === null ? null : <p role="alert" className="fixed bottom-4 right-4 z-[60] rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">{writeError}</p>}
    </>
  );
}
