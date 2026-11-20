import { useState } from 'react';
import { AsyncPanel } from '@/components/AsyncPanel';
import { Segmented } from '@/components/Segmented';
import PromptsPanel from '@/views/PromptsPanel';
import Settings from '@/views/Settings';
import UsageCard from '@/views/UsageCard';
import Variants from '@/views/Variants';
import type { SettingsPayload, VariantsPayload } from '../../shared/api-contract';

const PANES = [['limits', 'Limits'], ['prompts', 'Prompts'], ['usage', 'Usage & tokens'], ['variants', 'Variants']] as const;
type Pane = (typeof PANES)[number][0];

/**
 * Everything adjustable lives under Settings: the caps, the prompts, what the tools cost, and the message variants.
 * A pane mounts the first time it is opened and then stays, so a half-edited form survives a look at Usage.
 * Showing a pane replays its short entrance (display none to block restarts a CSS animation).
 */
export default function SettingsHub({ reloadKey }: { reloadKey: number }) {
  const [pane, setPane] = useState<Pane>('limits');
  const [opened, setOpened] = useState<ReadonlySet<Pane>>(new Set(['limits']));
  const show = (next: Pane): void => {
    setOpened((previous) => (previous.has(next) ? previous : new Set(previous).add(next)));
    setPane(next);
  };
  return (
    <div className="space-y-4">
      <Segmented<Pane> label="Settings section" value={pane} onChange={show} options={PANES} />
      <div hidden={pane !== 'limits'} className="pane-swap">
        <AsyncPanel<SettingsPayload> path="/api/settings" reloadKey={reloadKey} label="Settings">
          {(payload) => <Settings payload={payload} />}
        </AsyncPanel>
      </div>
      {opened.has('prompts') ? <div hidden={pane !== 'prompts'} className="pane-swap"><PromptsPanel /></div> : null}
      {opened.has('usage') ? <div hidden={pane !== 'usage'} className="pane-swap"><UsageCard /></div> : null}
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
