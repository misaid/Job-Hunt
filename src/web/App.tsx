import { useEffect, useState, type ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEndpoint } from '@/lib/api';
import { formatAge } from '@/lib/format';
import CampaignDetail from '@/views/CampaignDetail';
import Campaigns from '@/views/Campaigns';
import Jobs from '@/views/Jobs';
import People from '@/views/People';
import Performance from '@/views/Performance';
import Today, { type Tab } from '@/views/Today';
import type { GroupBy } from '../shared/analytics-contract';
import type {
  CampaignDetailPayload,
  CampaignsPayload,
  JobsPayload,
  PeoplePayload,
  PerfPayload,
  SummaryPayload,
} from '../shared/api-contract';

const TABS: readonly Tab[] = ['today', 'performance', 'campaigns', 'jobs', 'people'];

const LABELS: Record<Tab, string> = {
  today: 'Today',
  performance: 'Performance',
  campaigns: 'Campaigns',
  jobs: 'Jobs',
  people: 'People',
};

export default function App() {
  const [tab, setTab] = useState<Tab>('today');
  const [groupBy, setGroupBy] = useState<GroupBy>('variant');
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [generated, setGenerated] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  const openCampaign = (id: string): void => {
    setCampaignId(id);
    setTab('campaigns');
  };

  return (
    <Tabs
      value={tab}
      onValueChange={(value: string) => {
        setTab(value as Tab);
        setCampaignId(null);
      }}
      className="mx-auto max-w-6xl px-4 py-4"
    >
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="text-base font-semibold tracking-tight">Outreach cockpit</h1>
          <TabsList>
            {TABS.map((name) => (
              <TabsTrigger key={name} value={name}>
                {LABELS[name]}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          {generated === null ? null : <span>as of {formatAge(generated, new Date())}</span>}
          <button
            type="button"
            className="link font-medium underline underline-offset-2 hover:text-foreground"
            onClick={() => setRefresh((value) => value + 1)}
          >
            refresh
          </button>
        </div>
      </header>

      <TabsContent value="today" key={`today-${refresh}`}>
        <TodayPanel onNavigate={setTab} onGenerated={setGenerated} />
      </TabsContent>
      <TabsContent value="performance" key={`performance-${refresh}`}>
        <AsyncPanel<PerfPayload> path={`/api/perf?groupBy=${groupBy}`}>
          {(payload) => <Performance payload={payload} groupBy={groupBy} onGroupBy={setGroupBy} />}
        </AsyncPanel>
      </TabsContent>
      <TabsContent value="campaigns" key={`campaigns-${refresh}`}>
        {campaignId === null ? (
          <AsyncPanel<CampaignsPayload> key="campaign-list" path="/api/campaigns">
            {(payload) => <Campaigns payload={payload} onOpen={openCampaign} />}
          </AsyncPanel>
        ) : (
          <AsyncPanel<CampaignDetailPayload> key="campaign-detail" path={`/api/campaign/${encodeURIComponent(campaignId)}`}>
            {(payload) => <CampaignDetail payload={payload} onBack={() => setCampaignId(null)} />}
          </AsyncPanel>
        )}
      </TabsContent>
      <TabsContent value="jobs" key={`jobs-${refresh}`}>
        <AsyncPanel<JobsPayload> path="/api/jobs">
          {(payload) => <Jobs payload={payload} />}
        </AsyncPanel>
      </TabsContent>
      <TabsContent value="people" key={`people-${refresh}`}>
        <AsyncPanel<PeoplePayload> path="/api/people">
          {(payload) => <People payload={payload} />}
        </AsyncPanel>
      </TabsContent>
    </Tabs>
  );
}

interface TodayPanelProps {
  onNavigate: (tab: Tab) => void;
  onGenerated: (generatedAt: string) => void;
}

function TodayPanel({ onNavigate, onGenerated }: TodayPanelProps) {
  return (
    <AsyncPanel<SummaryPayload> path="/api/summary" onLoaded={(payload) => onGenerated(payload.generatedAt)}>
      {(payload) => <Today payload={payload} onNavigate={onNavigate} />}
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
