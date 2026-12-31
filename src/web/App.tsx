import { Suspense, useCallback, useDeferredValue, useEffect, useRef, useState, type ComponentProps } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { AsyncPanel, ResolvedPanel } from '@/components/AsyncPanel';
import DraftReview from '@/components/DraftReview';
import JobPanel from '@/components/JobPanel';
import Shell from '@/components/Shell';
import { Toast, type ToastMessage } from '@/components/Toast';
import { useEndpoint, postJson, useServerLiveness } from '@/lib/api';
import { errorMessage } from '@/lib/error-message';
import { ChatProvider, useChat, type DraftView } from '@/lib/chat';
import { useBrand } from '@/lib/brand';
import { usePersonActions } from '@/lib/person-actions';
import { ActionsAvailableContext } from '@/lib/actions-available';
import { afterLoad, lazyView } from '@/lib/lazy-views';
import { isTypingTarget, queueFromRungs, waitingReplyCount } from '@/lib/outreach';
import { useIsPhone, useIsWide } from '@/lib/media';
import { CampaignPanes, PeoplePanes, WorkspaceSwitch, type WorkspaceView } from '@/views/Workspace';
import { globalShortcut, type PaletteTarget } from '@/lib/palette';
import { formatHash, parseHash } from '@/lib/route';
import { useVisiblePollTick } from '@/lib/visible-poll';
import { TABS, type Tab, type ThemePref } from '@/lib/tabs';
import { applyPreset, familyToggle, readPreset, resolvedTheme, setPreset, useAppearance, type ThemePreset } from '@/lib/appearance';
import CampaignDetail from '@/views/CampaignDetail';
import Board from '@/views/Board';
import Campaigns from '@/views/Campaigns';
import Chat from '@/views/Chat';
import Outreach, { type DraftMemory } from '@/views/Outreach';
import People from '@/views/People';
import SettingsHub from '@/views/SettingsHub';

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
  SummaryPayload,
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
function PaletteLayer({ onNavigate, onNewChat, ...props }: Omit<ComponentProps<typeof PaletteType>, 'onPick'> & {
  onNavigate: (target: PaletteTarget) => void;
  onNewChat: () => void;
}) {
  const chat = useChat();
  const onPick = (target: PaletteTarget): void => {
    if (target.kind === 'new-chat') {
      void chat.newChat();
      onNewChat();
      onNavigate({ kind: 'tab', tab: 'chat' });
      return;
    }
    onNavigate(target);
  };
  return <PaletteHost {...props} onPick={onPick} />;
}
function PersonDetailHost(props: ComponentProps<typeof PersonDetailType>) {
  const [View] = useState(() => personDetailView.current());
  return <Suspense fallback={null}><View {...props} /></Suspense>;
}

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
  const brand = useBrand();
  const [initial] = useState(() => parseHash(window.location.hash));
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [settingsPane, setSettingsPane] = useState<'limits' | 'chat'>('limits');
  // A palette "New chat" remounts Chat even when the tab was already open, resetting its Changes view and thread key.
  const [newChatNonce, setNewChatNonce] = useState(0);
  const phone = useIsPhone();
  // The tab pill moves on `tab` at once; the view under it follows on `shownTab`, rendered in the background. A heavy view
  // (Insights draws about eight charts) then cannot stall the pill's animation or the click that started it.
  const shownTab = useDeferredValue(tab);
  const wide = useIsWide();
  const workspace = wide && !phone;
  const [peopleTable, setPeopleTable] = useState(false);
  const [campaignsTable, setCampaignsTable] = useState(false);
  // Company grouping is the useful default: variant attribution only exists
  // for sends that recorded a variantId, which older rows never did.
  const [groupBy, setGroupBy] = useState<GroupBy>('company');
  const [campaignId, setCampaignId] = useState<string | null>(initial.campaignId);
  const [campaignOrigin, setCampaignOrigin] = useState<'campaigns' | 'person'>('campaigns');
  const [personId, setPersonId] = useState<string | null>(initial.personId);
  const [peopleFocus, setPeopleFocus] = useState<readonly string[] | null>(null);
  const [generated, setGenerated] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [personTick, setPersonTick] = useState(0);
  // Archiving changes Today's counts but must not remount the view the reader is working in.
  const [summaryTick, setSummaryTick] = useState(0);
  // One preset shared with Settings, Themes; the header toggle targets Light or Dark and restores the exact preset it left.
  const { preset, theme } = useAppearance();
  const [jobId, setJobId] = useState<string | null>(null);
  const [outreachPerson, setOutreachPerson] = useState<string | null>(null);
  // Drafts and triage live here, above the views, so leaving Outreach (Open person, another tab) loses neither.
  const draftMemory = useRef<DraftMemory>(new Map());
  const [triage, setTriage] = useState(false);
  const [chatReview, setChatReview] = useState<DraftView | null>(null);
  const [palette, setPalette] = useState<'search' | 'help' | null>(null);

  // Paint the stored preset, so the pre-paint script and React agree.
  useEffect(() => {
    applyPreset(readPreset(), false);
  }, []);
  // The header toggle only knows Light and Dark, so remember the preset it left and restore it when that target comes back.
  const returnPreset = useRef<ThemePreset | null>(null);
  const toggledPreset = useRef<ThemePreset | null>(null);
  useEffect(() => {
    // A pick made in Settings replaces the pending return; one made by this toggle does not.
    if (returnPreset.current !== null && preset !== toggledPreset.current) returnPreset.current = null;
  }, [preset]);
  const chooseTheme = (next: ThemePref): void => {
    // Read storage, not the render's snapshot: a tab switch can defer a view while the toggle is still live.
    // A family has its own dark and light presets, so the toggle stays inside it and needs no memory.
    const current = readPreset();
    // A pending return outranks the pair: Slate goes through plain Light, which has its own Dark half.
    const back = returnPreset.current;
    if (back !== null && resolvedTheme(back) === next) {
      returnPreset.current = null;
      toggledPreset.current = back;
      setPreset(back);
      return;
    }
    const companion = familyToggle(current);
    if (companion !== null && resolvedTheme(companion) === next) {
      returnPreset.current = null;
      toggledPreset.current = companion;
      setPreset(companion);
      return;
    }
    returnPreset.current = current;
    toggledPreset.current = next;
    setPreset(next);
  };
  useEffect(() => {
    const before = document.title;
    const label = TABS.find((entry) => entry.id === tab)?.label;
    if (label !== undefined) document.title = `${label} · ${brand}`;
    return () => { document.title = before; };
  }, [tab, brand]);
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
      const table = (window.history.state as { table?: Tab } | null)?.table;
      setPeopleTable(table === 'people');
      setCampaignsTable(table === 'campaigns');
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
      // The chat popover is not modal, so it does not count.
      if (document.querySelector('[role="dialog"]:not([data-chat-popover])') !== null) return;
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
  // A Refresh press is "running" from the click until the summary it asked for has landed. The background poll shares that fetch, so
  // it must not count: only a press moves this from idle to waiting, and the waiting state ends after one load has been seen to finish.
  const [refreshPhase, setRefreshPhase] = useState<'idle' | 'waiting' | 'running'>('idle');
  useEffect(() => {
    if (refreshPhase === 'waiting' && summary.loading) setRefreshPhase('running');
    else if (refreshPhase === 'running' && !summary.loading) setRefreshPhase('idle');
  }, [refreshPhase, summary.loading]);
  const needCount = summary.data === null ? 0 : waitingReplyCount(summary.data.rungs);
  const browserBusy = summary.data?.browserQueue?.holding ?? null;

  const onSummaryLoaded = useCallback((payload: SummaryPayload): void => setGenerated(payload.generatedAt), []);
  const refreshNow = (): void => { setRefresh((value) => value + 1); setRefreshPhase('waiting'); };
  const wake = async (id: string): Promise<void> => {
    try { await postJson('/api/today/unsnooze', { personId: id }); } catch { return; }
    setSummaryTick((value) => value + 1);
  };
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
    // Picking the section already open leaves the hash alone, so the table mark would otherwise outlive the table.
    if (next === tab) window.history.replaceState(null, '');
    setOutreachPerson(null);
    setSettingsPane('limits');
    setTab(next);
    setJobId(null);
    setCampaignId(null);
    setPersonId(null);
    // The scope belongs to the high-score link that opened it, not to the tab.
    setPeopleFocus(null);
    setPeopleTable(false);
    setCampaignsTable(false);
  };

  const openChatSettings = (): void => { changeTab('settings'); setSettingsPane('chat'); };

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
    setCampaignsTable(false);
    setTab('campaigns');
  };

  const closeCampaign = (): void => {
    setCampaignId(null);
    if (campaignOrigin === 'person') setTab('people');
  };

  const openPerson = (id: string): void => {
    setPersonId(id);
    setPeopleTable(false);
    setTab('people');
  };

  // Marks the history entry being left, so Back from a row opened in a full table lands on the table again.
  const rememberTable = (table: Tab): void => window.history.replaceState({ table }, '');
  const detailOpen = (shownTab === 'campaigns' && campaignId !== null) || (shownTab === 'people' && personId !== null);
  const campaignView = (id: string) => (
    <AsyncPanel<CampaignDetailPayload> path={`/api/campaign/${encodeURIComponent(id)}`} reloadKey={refresh} label="This campaign">
      {(payload) => <CampaignDetail payload={payload} onBack={closeCampaign} onChanged={() => setSummaryTick((value) => value + 1)} onOpenPerson={openPerson} onOpenJob={setJobId} />}
    </AsyncPanel>
  );
  const personView = (id: string) => {
    const snoozed = summary.data?.rungs.snoozed?.find((entry) => entry.personId === id);
    return (
      <AsyncPanel<PersonDetailPayload> path={`/api/person/${encodeURIComponent(id)}`} reloadKey={`${refresh}.${personTick}`} label="This person">
        {(payload) => (
          <Suspense fallback={null}>
            <PersonPageHost personId={id} browserBusy={browserBusy} onReload={() => setPersonTick((value) => value + 1)} onChanged={() => setSummaryTick((value) => value + 1)} payload={payload} onBack={() => setPersonId(null)} {...(snoozed === undefined ? {} : { snoozedUntil: snoozed.until, onWake: () => { void wake(id); } })} {...(queuedIds.has(id) ? { onReply: () => { changeTab('outreach'); setOutreachPerson(id); } } : {})} onOpenCampaign={(campaign) => openCampaign(campaign, 'person')} />
          </Suspense>
        )}
      </AsyncPanel>
    );
  };

  return (
    <MotionConfig reducedMotion="user">
      <ActionsAvailableContext.Provider value={actionsAvailable}>
      <ChatProvider draftsWaiting={summary.data?.counts.pendingApprovals ?? 0}>
      <Shell
        tab={tab}
        onTab={changeTab}
        needCount={needCount}
        generatedAt={generated}
        onRefresh={refreshNow}
        refreshing={refreshPhase !== 'idle'}
        theme={theme}
        onTheme={chooseTheme}
        goals={summary.data?.goals ?? null}
        nextInterview={summary.data?.nextInterview ?? null}
        browserQueue={summary.data?.browserQueue}
        disconnected={disconnected}
        onPalette={() => setPalette('search')}
        immersive={shownTab === 'chat'}
        hideTitle={!workspace && detailOpen}
        {...((workspace || !detailOpen) && (shownTab === 'outreach' || shownTab === 'people' || shownTab === 'campaigns') ? { headingExtra: <><WorkspaceSwitch view={shownTab} onView={(next: WorkspaceView) => changeTab(next)} /><div id="ws-actions" className="ml-auto flex items-center gap-2" /></> } : {})}
      >
        {/* One wrapper per tab, keyed by the tab alone: switching tabs plays the rise once; a refetch or a move inside a tab (list to detail) keeps the same node and stays still. */}
        <div key={shownTab} className="tab-rise">
          {shownTab === 'board' ? (
            <AsyncPanel<JobsPayload> path="/api/jobs" reloadKey={refresh} remember label="The board" variant="board">
              {(payload) => <Board payload={payload} onOpenJob={setJobId} onNudge={nudgeCompany} />}
            </AsyncPanel>
          ) : null}
          {shownTab === 'outreach' ? (
            // The summary App already polls: one request, not a second one for this view.
            <ResolvedPanel<SummaryPayload> result={summary} label="Outreach" onLoaded={onSummaryLoaded}>
              {(payload) => <Outreach insideWorkspace reloadKey={refresh} showPersonContext={workspace} payload={payload} initialPersonId={outreachPerson} onOpenPerson={openPerson} onSent={() => setSummaryTick((value) => value + 1)} memory={draftMemory.current} triage={triage} onTriageChange={setTriage} browserBusy={browserBusy} />}
            </ResolvedPanel>
          ) : null}
          {shownTab === 'campaigns' ? (
            workspace && !campaignsTable ? (
              <AsyncPanel<CampaignsPayload> path="/api/campaigns" reloadKey={`${refresh}.${summaryTick}`} remember label="Campaigns">
                {(payload) => <CampaignPanes payload={payload} selected={campaignId} onSelect={openCampaign} onTable={() => { setCampaignId(null); setCampaignsTable(true); }} detail={campaignView} />}
              </AsyncPanel>
            ) : campaignId === null ? (
              <AsyncPanel<CampaignsPayload> path="/api/campaigns" reloadKey={`${refresh}.${summaryTick}`} remember label="Campaigns">
                {(payload) => <Campaigns payload={payload} onOpen={(id) => { rememberTable('campaigns'); openCampaign(id); }} onChanged={() => setSummaryTick((value) => value + 1)} />}
              </AsyncPanel>
            ) : campaignView(campaignId)
          ) : null}
          {shownTab === 'people' ? (
            workspace && !peopleTable ? (
              <AsyncPanel<PeoplePayload> path="/api/people" reloadKey={`${refresh}.${summaryTick}.${personTick}`} remember label="People" variant="people">
                {(payload) => <PeoplePanes payload={payload} selected={personId} onSelect={openPerson} onTable={() => { setPersonId(null); setPeopleTable(true); }} focusIds={peopleFocus} onClearFocus={() => setPeopleFocus(null)} detail={personView} />}
              </AsyncPanel>
            ) : personId === null ? (
              <AsyncPanel<PeoplePayload> path="/api/people" reloadKey={`${refresh}.${summaryTick}.${personTick}`} remember label="People" variant="people">
                {(payload) => (
                  <People
                    payload={payload}
                    onOpen={(id) => { rememberTable('people'); openPerson(id); }}
                    onOpenCampaign={(id) => { rememberTable('people'); openCampaign(id); }}
                    focusIds={peopleFocus}
                    onClearFocus={() => setPeopleFocus(null)}
                  />
                )}
              </AsyncPanel>
            ) : personView(personId)
          ) : null}
          {shownTab === 'insights' ? (
            <AsyncPanel<PerfPayload> path={`/api/perf?groupBy=${groupBy}`} reloadKey={refresh} remember label="Insights" keepPrevious="perf">
              {(payload) => <InsightsHost payload={payload} groupBy={groupBy} onGroupBy={setGroupBy} />}
            </AsyncPanel>
          ) : null}
          {shownTab === 'chat' ? (
            <Chat
              key={newChatNonce}
              onOpenSettings={openChatSettings}
              onReview={setChatReview}
              onOpenJob={setJobId}
              onRefresh={refreshNow}
              refreshing={refreshPhase !== 'idle'}
              onPalette={() => setPalette('search')}
              theme={theme}
              onTheme={chooseTheme}
              goals={summary.data?.goals ?? null}
            />
          ) : null}
          {shownTab === 'settings' ? <SettingsHub reloadKey={refresh} initialPane={settingsPane} /> : null}
          {chatReview === null ? null : (
            <DraftReview
              key={chatReview.key}
              draft={chatReview}
              onClose={() => setChatReview(null)}
              onSent={() => setSummaryTick((value) => value + 1)}
            />
          )}
        </div>
        {palette === null ? null : <PaletteLayer initial={palette} onClose={() => setPalette(null)} onNavigate={goTo} onNewChat={() => setNewChatNonce((n) => n + 1)} />}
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
      </ChatProvider>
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
  onChanged: (close: boolean) => void;
}

function JobPanelHost({ jobId, refresh, onClose, onOpenCampaign, onOpenOutreach, onChanged }: JobPanelHostProps) {
  const { data, error } = useEndpoint<JobDetailPayload>(`/api/job/${encodeURIComponent(jobId)}`, refresh);
  const [writeError, setWriteError] = useState<string | null>(null);
  if (data === null) return error === null ? null : <p className="fixed bottom-[calc(var(--jh-nav-clear)+1rem)] right-4 z-50 rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">{error}</p>;
  const write = async (route: string, body: unknown): Promise<void> => {
    setWriteError(null);
    try {
      await postJson(`/api/job/${encodeURIComponent(jobId)}/${route}`, body);
      onChanged(route !== 'interview' && route !== 'description');
    } catch (err) {
      setWriteError(errorMessage(err));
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
      {writeError === null ? null : <p role="alert" className="fixed bottom-[calc(var(--jh-nav-clear)+1rem)] right-4 z-[60] rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">{writeError}</p>}
    </>
  );
}
