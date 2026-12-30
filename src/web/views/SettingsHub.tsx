import { useState } from 'react';
import { AsyncPanel } from '@/components/AsyncPanel';
import { useEndpoint } from '@/lib/api';
import { Segmented } from '@/components/Segmented';
import ChatConnectionCard from '@/views/ChatConnectionCard';
import PromptsPanel from '@/views/PromptsPanel';
import { ScheduledTasksSection } from '@/views/ScheduledTasks';
import Settings from '@/views/Settings';
import UsageCard from '@/views/UsageCard';
import Variants from '@/views/Variants';
import YourData from '@/views/YourData';
import AppearanceCard from '@/views/AppearanceCard';
import type { MePayload, ScheduledPayload, SettingsPayload, VariantsPayload } from '../../shared/api-contract';

const PANES = [['limits', 'Limits'], ['chat', 'Chat'], ['prompts', 'Prompts'], ['variants', 'Variants'], ['appearance', 'Themes'], ['usage', 'Usage'], ['you', 'Your data']] as const;
type Pane = (typeof PANES)[number][0];

/**
 * A pane mounts the first time it is opened and then stays, so a half-edited form survives a look at Usage.
 * Showing a pane replays its short entrance (display none to block restarts a CSS animation).
 */
export default function SettingsHub({ reloadKey, initialPane = 'limits' }: { reloadKey: number; initialPane?: Pane }) {
  const [pane, setPane] = useState<Pane>(initialPane);
  const scheduled = useEndpoint<ScheduledPayload>('/api/scheduled', reloadKey);
  const [opened, setOpened] = useState<ReadonlySet<Pane>>(new Set([initialPane]));
  const show = (next: Pane): void => {
    setOpened((previous) => (previous.has(next) ? previous : new Set(previous).add(next)));
    setPane(next);
  };
  const nav = <Segmented<Pane> label="Settings section" scroll value={pane} onChange={show} options={PANES} />;
  return (
    <div className="settings-hub page-stack">
      <div className="settings-nav surface-card page-bar">{nav}</div>
      <div hidden={pane !== 'limits'} className="pane-swap page-stack">
        <AsyncPanel<SettingsPayload> path="/api/settings" reloadKey={reloadKey} remember label="Settings">
          {(payload) => <Settings payload={payload} />}
        </AsyncPanel>
        <div><ScheduledTasksSection result={scheduled} /></div>
      </div>
      {opened.has('chat') ? <div hidden={pane !== 'chat'} className="pane-swap"><ChatConnectionCard /></div> : null}
      {opened.has('prompts') ? <div hidden={pane !== 'prompts'} className="pane-swap"><PromptsPanel /></div> : null}
      {opened.has('appearance') ? <div hidden={pane !== 'appearance'} className="pane-swap"><AppearanceCard /></div> : null}
      {opened.has('usage') ? <div hidden={pane !== 'usage'} className="pane-swap"><UsageCard /></div> : null}
      {opened.has('you') ? (
        <div hidden={pane !== 'you'} className="pane-swap">
          <AsyncPanel<MePayload> path="/api/me" reloadKey={reloadKey} label="Your data">
            {(payload) => <YourData payload={payload} />}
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
