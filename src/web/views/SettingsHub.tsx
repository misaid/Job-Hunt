import { useState } from 'react';
import { AsyncPanel } from '@/components/AsyncPanel';
import { useEndpoint } from '@/lib/api';
import { Segmented } from '@/components/Segmented';
import PromptsPanel from '@/views/PromptsPanel';
import { ScheduledTasksSection } from '@/views/ScheduledTasks';
import Settings from '@/views/Settings';
import UsageCard from '@/views/UsageCard';
import Variants from '@/views/Variants';
import YourData from '@/views/YourData';
import type { MePayload, ScheduledPayload, SettingsPayload, VariantsPayload } from '../../shared/api-contract';

/** What you tune comes first (caps, then how drafts sound, then the message templates); the read-only numbers come last. */
const PANES = [['limits', 'Limits'], ['prompts', 'Prompts'], ['variants', 'Variants'], ['usage', 'Usage & tokens'], ['you', 'Your data']] as const;
type Pane = (typeof PANES)[number][0];

/**
 * Everything adjustable lives under Settings: the caps, the prompts, what the tools cost, and the message variants.
 * A pane mounts the first time it is opened and then stays, so a half-edited form survives a look at Usage.
 * Showing a pane replays its short entrance (display none to block restarts a CSS animation).
 */
export default function SettingsHub({ reloadKey }: { reloadKey: number }) {
  const [pane, setPane] = useState<Pane>('limits');
  // One read of the scheduled tasks serves both the Limits pane (the full rows) and Your data (the compact ones).
  const scheduled = useEndpoint<ScheduledPayload>('/api/scheduled', reloadKey);
  const [opened, setOpened] = useState<ReadonlySet<Pane>>(new Set(['limits']));
  const show = (next: Pane): void => {
    setOpened((previous) => (previous.has(next) ? previous : new Set(previous).add(next)));
    setPane(next);
  };
  return (
    <div className="space-y-4">
      <Segmented<Pane> label="Settings section" scroll value={pane} onChange={show} options={PANES} />
      <div hidden={pane !== 'limits'} className="pane-swap">
        <AsyncPanel<SettingsPayload> path="/api/settings" reloadKey={reloadKey} label="Settings">
          {(payload) => <Settings payload={payload} />}
        </AsyncPanel>
        <div className="mt-4"><ScheduledTasksSection result={scheduled} /></div>
      </div>
      {opened.has('prompts') ? <div hidden={pane !== 'prompts'} className="pane-swap"><PromptsPanel /></div> : null}
      {opened.has('usage') ? <div hidden={pane !== 'usage'} className="pane-swap"><UsageCard /></div> : null}
      {opened.has('you') ? (
        <div hidden={pane !== 'you'} className="pane-swap">
          <AsyncPanel<MePayload> path="/api/me" reloadKey={reloadKey} label="Your data">
            {(payload) => <YourData payload={payload} scheduled={scheduled.data} />}
          </AsyncPanel>
        </div>
      ) : null}
      {opened.has('variants') ? (
        <div hidden={pane !== 'variants'} className="pane-swap">
          <AsyncPanel<VariantsPayload> path="/api/variants" reloadKey={reloadKey} label="Variants">
            {(payload) => <Variants payload={payload} />}
          </AsyncPanel>
        </div>
      ) : null}
    </div>
  );
}
