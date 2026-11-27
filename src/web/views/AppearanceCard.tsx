import { useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Segmented } from '@/components/Segmented';
import { PALETTES, setMode, setPalette, useAppearance, type PaletteId, type ThemeMode } from '@/lib/appearance';
import { cn } from '@/lib/utils';

const MODES: readonly (readonly [ThemeMode, string])[] = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];

/**
 * Settings, Appearance: the mode (System, Light, Dark) and the palette. Built like the other Settings groups (what it
 * is on the left, the controls on the right). Every pick applies at once and is remembered in this browser, so there is
 * no Save. The header's theme toggle reads and writes the same state.
 */
export default function AppearanceCard() {
  const { mode, theme, palette } = useAppearance();
  const group = useRef<HTMLDivElement>(null);

  // A radio group: one tab stop (the picked palette); the arrows move and pick, Home and End jump to the ends.
  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const at = PALETTES.findIndex((p) => p.id === palette);
    const last = PALETTES.length - 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (at + 1) % PALETTES.length : (at - 1 + PALETTES.length) % PALETTES.length;
    const id = PALETTES[next]!.id;
    setPalette(id);
    group.current?.querySelector<HTMLElement>(`[data-palette-option="${id}"]`)?.focus();
  };

  return (
    <section aria-labelledby="appearance-title" className="surface-card card-pad grid gap-4 rounded-2xl bg-surface md:grid-cols-[13rem_minmax(0,52rem)] md:gap-8">
      <div>
        <h2 id="appearance-title" className="card-h">Appearance</h2>
        <p className="mt-1 text-[13px] leading-snug text-ink-muted">How the dashboard looks in this browser. Changes apply at once and are remembered here.</p>
      </div>
      <div className="min-w-0 space-y-5">
        <div className="flex flex-col gap-1.5">
          <span id="appearance-mode" className="text-[13px] font-semibold text-ink">Mode</span>
          <div><Segmented<ThemeMode> label="Mode" value={mode} options={MODES} onChange={setMode} /></div>
          <p className="text-xs text-ink-muted">{mode === 'system' ? `Follows this computer, now ${theme}.` : `Always ${mode}. The sun and moon button in the header switches it too.`}</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <span id="appearance-palette" className="text-[13px] font-semibold text-ink">Palette</span>
          <div ref={group} role="radiogroup" aria-labelledby="appearance-palette" onKeyDown={onKey} className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {PALETTES.map((p) => {
              const on = p.id === palette;
              const s = p.swatch[theme];
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-labelledby={`palette-name-${p.id}`}
                  aria-describedby={`palette-note-${p.id}`}
                  tabIndex={on ? 0 : -1}
                  data-palette-option={p.id}
                  onClick={() => setPalette(p.id as PaletteId)}
                  className={cn('palette-option', on && 'is-on')}
                >
                  {/* A small picture of the palette in the current mode: the page, a card on it, a line of text and the accent. */}
                  <span aria-hidden="true" className="palette-swatch" style={{ backgroundColor: s.canvas }}>
                    <span className="palette-card" style={{ backgroundColor: s.surface }}>
                      <span className="palette-line" style={{ backgroundColor: s.ink }} />
                      <span className="palette-line short" style={{ backgroundColor: s.ink }} />
                      <span className="palette-pill" style={{ backgroundColor: s.accent }} />
                    </span>
                  </span>
                  <span className="flex items-center justify-between gap-2 px-0.5 pt-2">
                    <span id={`palette-name-${p.id}`} className="text-sm font-semibold text-ink">{p.name}</span>
                    <span aria-hidden="true" className="palette-dot" />
                  </span>
                  <span id={`palette-note-${p.id}`} className="block px-0.5 pt-0.5 text-xs leading-snug text-ink-muted">{p.note}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
