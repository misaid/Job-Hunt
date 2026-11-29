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

/** What you tune comes first (caps, how drafts sound, the message templates, how the dashboard looks); the read-only numbers come last. */
const PANES = [['limits', 'Limits'], ['prompts', 'Prompts'], ['variants', 'Variants'], ['appearance', 'Themes'], ['usage', 'Usage & tokens', undefined, 'max-md:opacity-60 max-md:text-xs'], ['you', 'Your data', undefined, 'max-md:opacity-60 max-md:text-xs']] as const;
type Pane = (typeof PANES)[number][0];

/**
 * Everything adjustable lives under Settings: the caps, the prompts, what the tools cost, and the message variants.
 * A pane mounts the first time it is opened and then stays, so a half-edited form survives a look at Usage.
 * Showing a pane replays its short entrance (display none to block restarts a CSS animation).
 */
export default function SettingsHub({ reloadKey }: { reloadKey: number }) {
  const [pane, setPane] = useState<Pane>('limits');
  // The scheduled tasks live in the Limits pane only; Your data keeps just their count.
  const scheduled = useEndpoint<ScheduledPayload>('/api/scheduled', reloadKey);
  const [opened, setOpened] = useState<ReadonlySet<Pane>>(new Set(['limits']));
  const show = (next: Pane): void => {
    setOpened((previous) => (previous.has(next) ? previous : new Set(previous).add(next)));
    setPane(next);
  };
  return (
    <div className="page-stack">
      {/* The scrollable group stays one line on desktop. On a phone six labels would scroll out of sight with no cue,
          so this usage wraps into short rows and keeps every tab visible and tappable. */}
      <div className="surface-card page-bar">
        <Segmented<Pane>
          label="Settings section"
          scroll
          compact
          value={pane}
          onChange={show}
          options={PANES}
          className="max-md:!flex-wrap max-md:!overflow-visible max-md:justify-center"
        />
        {/* Phone-only subtle label demoting the read-only tabs into an "Advanced" subsection. Hidden on desktop; markup/order unchanged there. */}
        <div className="max-md:block hidden mt-2 mb-2 text-xs font-bold text-ink-muted tracking-wide uppercase max-md:w-full">
          Advanced
        </div>
      </div>
      <div hidden={pane !== 'limits'} className="pane-swap page-stack">
        {/* First in the pane Settings opens on, so "Open Settings" from the chat lands on it. */}
        <div><ChatConnectionCard /></div>
        <AsyncPanel<SettingsPayload> path="/api/settings" reloadKey={reloadKey} remember label="Settings">
          {(payload) => <Settings payload={payload} />}
        </AsyncPanel>
        <div><ScheduledTasksSection result={scheduled} /></div>
      </div>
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
