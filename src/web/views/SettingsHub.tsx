import { useRef, useState } from 'react';
import { useIsPhone, useIsWide } from '@/lib/media';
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

const HINTS: Record<Pane, string> = {
  limits: 'Caps, goals and schedules', chat: 'Model and API key', prompts: 'How drafts are written', variants: 'First-message options',
  appearance: 'Colours and word filter', usage: 'Tokens and browser time', you: 'Profile, files and storage',
};
const GROUPS: readonly (readonly [string, readonly Pane[]])[] = [['Sending', ['limits', 'prompts', 'variants']], ['Assistant', ['chat', 'usage']], ['This app', ['appearance', 'you']]];
/** Panes whose own content opens without naming them. */
const UNTITLED: ReadonlySet<Pane> = new Set(['limits', 'prompts', 'variants']);
const paneLabel = (id: Pane): string => PANES.find(([pane]) => pane === id)?.[1] ?? id;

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
    if (main.current !== null) main.current.scrollTop = 0;
  };
  const phone = useIsPhone();
  const side = useIsWide() && !phone;
  const main = useRef<HTMLDivElement>(null);
  return (
    <div className={side ? 'settings-hub ws' : 'settings-hub page-stack'}>
      {side ? (
        <aside aria-label="Settings sections" className="ws-list">
          {GROUPS.map(([title, panes]) => (
            <section key={title} aria-label={title}>
              <h2 className="px-2 pb-1 pt-5 font-sans text-xs font-medium text-ink-muted">{title}</h2>
              <ul>
                {panes.map((id) => (
                  <li key={id}>
                    <button type="button" aria-current={pane === id ? 'true' : undefined} onClick={() => show(id)} className="ws-row">
                      <span className="min-w-0 flex-1">
                        <b className="block truncate">{paneLabel(id)}</b>
                        <small className="block truncate">{HINTS[id]}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </aside>
      ) : (
        <div className="settings-nav surface-card page-bar"><Segmented<Pane> label="Settings section" scroll value={pane} onChange={show} options={PANES} /></div>
      )}
      <div ref={main} className={side ? 'ws-main' : undefined}>
      {side && UNTITLED.has(pane) ? <h2 className="settings-title">{paneLabel(pane)}</h2> : null}
      <div className="settings-panes page-stack">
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
      </div>
    </div>
  );
}
