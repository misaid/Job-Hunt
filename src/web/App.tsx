import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import JobPanel from '@/components/JobPanel';
import Shell from '@/components/Shell';
import { useEndpoint, postJson } from '@/lib/api';
import { applyTheme, fromLegacyTab, readTheme, type LegacyTab, type Tab, type ThemePref } from '@/lib/tabs';
import CampaignDetail from '@/views/CampaignDetail';
import Board from '@/views/Board';
import Campaigns from '@/views/Campaigns';
import People from '@/views/People';
import PersonDetail from '@/views/PersonDetail';
import Performance from '@/views/Performance';
import Settings from '@/views/Settings';
import Today, { type ClearableRung } from '@/views/Today';
import Variants from '@/views/Variants';
import type { GroupBy } from '../shared/analytics-contract';
import type {
  CampaignDetailPayload,
  CampaignsPayload,
  JobDetailPayload,
  JobsPayload,
  PeoplePayload,
  PerfPayload,
  PersonDetailPayload,
  SettingsPayload,
  SummaryPayload,
  VariantsPayload,
} from '../shared/api-contract';

export default function App() {
  const [tab, setTab] = useState<Tab>('board');
  // Company grouping is the useful default: variant attribution only exists
  // for sends that recorded a variantId, which older rows never did.
  const [groupBy, setGroupBy] = useState<GroupBy>('company');
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [campaignOrigin, setCampaignOrigin] = useState<'campaigns' | 'person'>('campaigns');
  const [personId, setPersonId] = useState<string | null>(null);
  const [peopleFocus, setPeopleFocus] = useState<readonly string[] | null>(null);
  const [clearing, setClearing] = useState<ClearableRung | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [theme, setTheme] = useState<ThemePref>(() => readTheme());
  const [jobId, setJobId] = useState<string | null>(null);

  useEffect(() => { applyTheme(theme); }, [theme]);
  useEffect(() => {
    if (jobId === null) return undefined;
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setJobId(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [jobId]);

  const summary = useEndpoint<SummaryPayload>(`/api/summary?r=${refresh}`);
  const needCount = summary.data?.counts.pendingApprovals ?? 0;

  const changeTab = (next: Tab): void => {
    setTab(next);
    setJobId(null);
    setCampaignId(null);
    setPersonId(null);
    // The scope belongs to the high-score link that opened it, not to the tab.
    setPeopleFocus(null);
    setClearError(null);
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

  const showPeople = (ids: readonly string[]): void => {
    setPeopleFocus(ids);
    setPersonId(null);
    setTab('people');
  };

  const clearRung = async (rung: ClearableRung): Promise<void> => {
    setClearing(rung);
    setClearError(null);
    try {
      await postJson<{ cleared: number }>('/api/today/clear', { rung });
      setRefresh((value) => value + 1);
    } catch (err) {
      setClearError(err instanceof Error ? err.message : String(err));
    } finally {
      setClearing(null);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <Shell
        tab={tab}
        onTab={changeTab}
        needCount={needCount}
        generatedAt={generated}
        onRefresh={() => setRefresh((value) => value + 1)}
        theme={theme}
        onTheme={setTheme}
      >
        {clearError === null ? null : <p className="mb-3 text-sm text-coral-ink" data-clear-error>{clearError}</p>}
        {tab === 'board' ? (
          <AsyncPanel<JobsPayload> key={`board-${refresh}`} path="/api/jobs">
            {(payload) => <Board payload={payload} onOpenJob={setJobId} />}
          </AsyncPanel>
        ) : null}
        {tab === 'outreach' ? (
          <TodayPanel
            key={`outreach-${refresh}`}
            onNavigate={(next: LegacyTab) => changeTab(fromLegacyTab(next))}
            onOpenPerson={openPerson}
            onOpenCampaign={openCampaign}
            onOpenJob={() => changeTab('board')}
            onGenerated={setGenerated}
            onShowPeople={showPeople}
            onClearRung={(rung) => { void clearRung(rung); }}
            clearing={clearing}
          />
        ) : null}
        {tab === 'campaigns' ? (
          campaignId === null ? (
            <AsyncPanel<CampaignsPayload> key={`campaign-list-${refresh}`} path="/api/campaigns">
              {(payload) => <Campaigns payload={payload} onOpen={openCampaign} />}
            </AsyncPanel>
          ) : (
            <AsyncPanel<CampaignDetailPayload> key={`campaign-detail-${refresh}`} path={`/api/campaign/${encodeURIComponent(campaignId)}`}>
              {(payload) => <CampaignDetail payload={payload} onBack={closeCampaign} onOpenPerson={openPerson} />}
            </AsyncPanel>
          )
        ) : null}
        {tab === 'people' ? (
          personId === null ? (
            <AsyncPanel<PeoplePayload> key={`people-list-${refresh}`} path="/api/people">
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
            <AsyncPanel<PersonDetailPayload> key={`person-detail-${refresh}`} path={`/api/person/${encodeURIComponent(personId)}`}>
              {(payload) => (
                <PersonDetail payload={payload} onBack={() => setPersonId(null)} onOpenCampaign={(id) => openCampaign(id, 'person')} />
              )}
            </AsyncPanel>
          )
        ) : null}
        {tab === 'insights' ? (
          <AsyncPanel<PerfPayload> key={`insights-${refresh}`} path={`/api/perf?groupBy=${groupBy}`}>
            {(payload) => <Performance payload={payload} groupBy={groupBy} onGroupBy={setGroupBy} />}
          </AsyncPanel>
        ) : null}
        {tab === 'settings' ? (
          <div key={`settings-${refresh}`} className="space-y-8">
            <AsyncPanel<SettingsPayload> path="/api/settings">
              {(payload) => <Settings payload={payload} />}
            </AsyncPanel>
            <AsyncPanel<VariantsPayload> path="/api/variants">
              {(payload) => <Variants payload={payload} />}
            </AsyncPanel>
          </div>
        ) : null}
        <AnimatePresence>
          {jobId === null ? null : (
            <JobPanelHost
              key={jobId}
              jobId={jobId}
              refresh={refresh}
              onClose={() => setJobId(null)}
              onOpenCampaign={openCampaign}
              onOpenOutreach={() => changeTab('outreach')}
              onChanged={() => { setJobId(null); setRefresh((value) => value + 1); }}
            />
          )}
        </AnimatePresence>
      </Shell>
    </MotionConfig>
  );
}

interface TodayPanelProps {
  onNavigate: (tab: LegacyTab) => void;
  onOpenPerson: (personId: string) => void;
  onOpenCampaign: (campaignId: string) => void;
  onOpenJob: (jobId: string) => void;
  onGenerated: (generatedAt: string) => void;
  onShowPeople: (personIds: readonly string[]) => void;
  onClearRung: (rung: ClearableRung) => void;
  clearing: ClearableRung | null;
}

function TodayPanel({
  onNavigate, onOpenPerson, onOpenCampaign, onOpenJob, onGenerated, onShowPeople, onClearRung, clearing,
}: TodayPanelProps) {
  return (
    <AsyncPanel<SummaryPayload> path="/api/summary" onLoaded={(payload) => onGenerated(payload.generatedAt)}>
      {(payload) => (
        <Today
          payload={payload}
          onNavigate={onNavigate}
          onOpenPerson={onOpenPerson}
          onOpenCampaign={onOpenCampaign}
          onOpenJob={onOpenJob}
          onShowPeople={onShowPeople}
          onClearRung={onClearRung}
          clearing={clearing}
        />
      )}
    </AsyncPanel>
  );
}

/** Fetches one endpoint and hands the payload to its view, or says why it could not. */
export function AsyncPanel<T>({
  path,
  children,
  onLoaded,
}: {
  path: string;
  children: (data: T) => ReactNode;
  onLoaded?: (data: T) => void;
}) {
  const { data, error, loading } = useEndpoint<T>(path);
  useEffect(() => {
    if (data !== null && onLoaded !== undefined) onLoaded(data);
  }, [data, onLoaded]);
  if (loading) return <p className="empty text-sm text-muted-foreground">Loading…</p>;
  if (error !== null) return <p className="empty text-sm text-destructive">{error}</p>;
  if (data === null) return <p className="empty text-sm text-muted-foreground">Nothing to show.</p>;
  return <>{children(data)}</>;
}

interface JobPanelHostProps {
  jobId: string;
  refresh: number;
  onClose: () => void;
  onOpenCampaign: (campaignId: string) => void;
  onOpenOutreach: (jobId: string) => void;
  /** Called after a clear or restore from the panel, so the board reloads. */
  onChanged: () => void;
}

/** Loads one job's detail and shows the drawer; stays out of the way until the payload is here. */
function JobPanelHost({ jobId, refresh, onClose, onOpenCampaign, onOpenOutreach, onChanged }: JobPanelHostProps) {
  const { data, error } = useEndpoint<JobDetailPayload>(`/api/job/${encodeURIComponent(jobId)}?r=${refresh}`);
  const [writeError, setWriteError] = useState<string | null>(null);
  if (data === null) return error === null ? null : <p className="fixed bottom-4 right-4 z-50 rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">{error}</p>;
  const write = async (route: string, body: unknown): Promise<void> => {
    try {
      await postJson(`/api/job/${encodeURIComponent(jobId)}/${route}`, body);
      onChanged();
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
      />
      {writeError === null ? null : <p role="alert" className="fixed bottom-4 right-4 z-[60] rounded-xl bg-coral-soft px-3 py-2 text-sm text-coral-ink">{writeError}</p>}
    </>
  );
}
