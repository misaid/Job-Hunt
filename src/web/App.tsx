import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { useEndpoint } from '@/lib/api';
interface SummaryPayload {
  generatedAt: string;
  counts: {
    people: number;
    campaigns: number;
    jobsNew: number;
    targets: number;
    sent: number;
    accepted: number;
    replied: number;
    acceptRate: number;
    replyRate: number;
    pendingApprovals: number;
  };
}

const TABS = ['today', 'performance', 'campaigns', 'jobs', 'people'] as const;

type Tab = (typeof TABS)[number];

export default function App() {
  const [tab, setTab] = useState<Tab>('today');
  const { data, error, loading } = useEndpoint<SummaryPayload>('/api/summary');

  return (
    <div className="min-h-screen bg-background text-foreground p-8">
      <header className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight">LinkedIn outreach cockpit</h1>
      </header>
      <Tabs defaultValue="today" value={tab} onValueChange={(v: string) => setTab(v as Tab)}>
        <TabsList className="mb-6">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t} className="capitalize">
              {t}
            </TabsTrigger>
          ))}
        </TabsList>
        {tab === 'today' && (
          <section className="rounded-xl border bg-card p-6 shadow-sm">
            <h2 className="text-xl font-semibold mb-4">Today</h2>
            {loading && <p>Loading…</p>}
            {error && <p className="text-destructive">{error}</p>}
            {data && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="rounded-lg border p-4 bg-muted/30">
                  <div className="text-sm text-muted-foreground">People</div>
                  <div className="text-2xl font-bold">{data.counts.people}</div>
                </div>
                <div className="rounded-lg border p-4 bg-muted/30">
                  <div className="text-sm text-muted-foreground">New jobs</div>
                  <div className="text-2xl font-bold">{data.counts.jobsNew}</div>
                </div>
                <div className="rounded-lg border p-4 bg-muted/30">
                  <div className="text-sm text-muted-foreground">Campaigns</div>
                  <div className="text-2xl font-bold">{data.counts.campaigns}</div>
                </div>
                <div className="rounded-lg border p-4 bg-muted/30">
                  <div className="text-sm text-muted-foreground">Targets</div>
                  <div className="text-2xl font-bold">{data.counts.targets}</div>
                </div>
              </div>
            )}
          </section>
        )}
        {tab === 'performance' && (
          <section className="rounded-xl border bg-card p-6 shadow-sm">
            <h2 className="text-xl font-semibold">Performance</h2>
            <p className="text-muted-foreground mt-2">Charts coming in Task 3.</p>
          </section>
        )}
        {tab === 'campaigns' && (
          <section className="rounded-xl border bg-card p-6 shadow-sm">
            <h2 className="text-xl font-semibold">Campaigns</h2>
            <p className="text-muted-foreground mt-2">Table coming in Task 4.</p>
          </section>
        )}
        {tab === 'jobs' && (
          <section className="rounded-xl border bg-card p-6 shadow-sm">
            <h2 className="text-xl font-semibold">Jobs</h2>
            <p className="text-muted-foreground mt-2">Table coming in Task 4.</p>
          </section>
        )}
        {tab === 'people' && (
          <section className="rounded-xl border bg-card p-6 shadow-sm">
            <h2 className="text-xl font-semibold">People</h2>
            <p className="text-muted-foreground mt-2">Table coming in Task 4.</p>
          </section>
        )}
      </Tabs>
    </div>
  );
}
