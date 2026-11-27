import { useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { PRESETS, setPreset, useAppearance, type ThemePreset } from '@/lib/appearance';
import { cn } from '@/lib/utils';

/**
 * Settings, Themes: four one-tap presets. A radio group with one tab stop; arrows move and pick, Home and End jump.
 * Picking applies at once and is remembered here. The header's theme toggle reads and writes the same state.
 */
export default function AppearanceCard() {
  const { preset, theme } = useAppearance();
  const group = useRef<HTMLDivElement>(null);

  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const at = PRESETS.findIndex((p) => p.id === preset);
    const last = PRESETS.length - 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (at + 1) % PRESETS.length : (at - 1 + PRESETS.length) % PRESETS.length;
    const id = PRESETS[next]!.id;
    setPreset(id);
    group.current?.querySelector<HTMLElement>(`[data-preset-option="${id}"]`)?.focus();
  };

  return (
    <section aria-labelledby="themes-title" className="surface-card card-pad grid gap-4 rounded-2xl bg-surface md:grid-cols-[13rem_minmax(0,52rem)] md:gap-8">
      <div>
        <h2 id="themes-title" className="card-h">Themes</h2>
        <p className="mt-1 text-[13px] leading-snug text-ink-muted">One tap changes the whole dashboard. Your pick stays in this browser.</p>
      </div>
      <div className="min-w-0 space-y-5">
        <div className="flex flex-col gap-1.5">
          <span id="themes-label" className="text-[13px] font-semibold text-ink">Theme</span>
          <div ref={group} role="radiogroup" aria-labelledby="themes-label" onKeyDown={onKey} className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {PRESETS.map((p) => {
              const on = p.id === preset;
              // Each preset carries its own literal swatch: System and Light show paper, Dark and Dim show charcoal.
              const s = p.swatch;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-labelledby={`preset-name-${p.id}`}
                  aria-describedby={`preset-note-${p.id}`}
                  tabIndex={on ? 0 : -1}
                  data-preset-option={p.id}
                  onClick={() => setPreset(p.id as ThemePreset)}
                  className={cn('palette-option', on && 'is-on')}
                >
                  <span aria-hidden="true" className="palette-swatch" style={{ backgroundColor: s.canvas }}>
                    <span className="palette-card" style={{ backgroundColor: s.surface }}>
                      <span className="palette-line" style={{ backgroundColor: s.ink }} />
                      <span className="palette-line short" style={{ backgroundColor: s.ink }} />
                      <span className="palette-pill" style={{ backgroundColor: s.accent }} />
                    </span>
                  </span>
                  <span className="flex items-center justify-between gap-2 px-0.5 pt-2">
                    <span id={`preset-name-${p.id}`} className="text-sm font-semibold text-ink">{p.name}</span>
                    <span aria-hidden="true" className="palette-dot" />
                  </span>
                  <span id={`preset-note-${p.id}`} className="block px-0.5 pt-0.5 text-xs leading-snug text-ink-muted">
                    {p.id === 'system' ? `${p.note} Now ${theme}.` : p.note}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
