import { useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { familyPreset, familyToggle, PRESETS, resolvedTheme, setPreset, useAppearance, type ThemePreset, type ThemeSwatch } from '@/lib/appearance';
import { CENSORED_NAME, PLAIN_NAME, setFilter, useProfanityFilter } from '@/lib/brand';
import { cn } from '@/lib/utils';

function Miniature({ swatch }: { swatch: ThemeSwatch }) {
  return (
    <span className="palette-card" style={{ backgroundColor: swatch.surface }}>
      <span className="palette-line" style={{ backgroundColor: swatch.ink }} />
      <span className="palette-line short" style={{ backgroundColor: swatch.ink }} />
      <span className="palette-pill" style={{ backgroundColor: swatch.accent }} />
    </span>
  );
}

function SwatchPreview({ swatch, companion, variant }: { swatch: ThemeSwatch; companion?: ThemeSwatch; variant: 'Dark' | 'Light' | null }) {
  if (companion === undefined) {
    return (
      <span aria-hidden="true" className="palette-swatch" style={{ backgroundColor: swatch.canvas }}>
        <Miniature swatch={swatch} />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="palette-swatch" data-split="true">
      <span className="palette-half" data-swatch-half="dark" data-active={variant === 'Dark'} style={{ backgroundColor: swatch.canvas, color: swatch.accent }}>
        <Miniature swatch={swatch} />
      </span>
      <span className="palette-half" data-swatch-half="light" data-active={variant === 'Light'} style={{ backgroundColor: companion.canvas, color: companion.accent }}>
        <Miniature swatch={companion} />
      </span>
    </span>
  );
}

/**
 * Settings, Themes: one card per light/dark family. A radio group with one tab stop; arrows move and pick, Home and End jump.
 * Picking applies at once and is remembered here. The header's theme toggle reads and writes the same state.
 */
export default function AppearanceCard() {
  const { preset, theme } = useAppearance();
  const filterOn = useProfanityFilter();
  const group = useRef<HTMLDivElement>(null);

  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const at = PRESETS.findIndex((p) => p.id === familyPreset(preset));
    const last = PRESETS.length - 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (at + 1) % PRESETS.length : (at - 1 + PRESETS.length) % PRESETS.length;
    const id = PRESETS[next]!.id;
    setPreset(id);
    group.current?.querySelector<HTMLElement>(`[data-preset-option="${id}"]`)?.focus();
  };

  return (
    <div className="space-y-4">
    <section aria-labelledby="themes-title" className="surface-card card-pad grid gap-4 rounded-2xl bg-surface md:grid-cols-[13rem_minmax(0,52rem)] md:gap-8">
      <div>
        <h2 id="themes-title" className="card-h">Themes</h2>
        <p className="mt-1 text-[13px] leading-snug text-ink-muted">One tap changes the whole dashboard. Your pick stays in this browser.</p>
      </div>
      <div className="min-w-0 space-y-5">
        <div className="flex flex-col gap-1.5">
          <span id="themes-label" className="text-[13px] font-semibold text-ink">Theme</span>
          <div ref={group} role="radiogroup" aria-labelledby="themes-label" onKeyDown={onKey} className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {PRESETS.map((p) => {
              const on = p.id === familyPreset(preset);
              const hasCompanion = p.companion !== undefined;
              // Every paired family shows both halves and quietly names the active one; Slate and System have no companion.
              const variant = on && familyToggle(p.id) !== null
                ? (resolvedTheme(preset) === 'dark' ? 'Dark' : 'Light')
                : null;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-labelledby={`preset-name-${p.id}`}
                  aria-describedby={variant === null ? `preset-note-${p.id}` : `preset-note-${p.id} preset-variant-${p.id}`}
                  tabIndex={on ? 0 : -1}
                  data-preset-option={p.id}
                  onClick={() => setPreset(p.id as ThemePreset)}
                  className={cn('palette-option', on && 'is-on')}
                >
                  <SwatchPreview swatch={p.swatch} companion={p.companion} variant={variant} />
                  <span className="grid gap-1 px-0.5 pt-2">
                    <span className="flex items-center justify-between gap-2">
                      <span id={`preset-name-${p.id}`} className="truncate text-sm font-semibold text-ink">{p.name}</span>
                      {variant === null ? <span aria-hidden="true" className="palette-dot" /> : null}
                    </span>
                    {hasCompanion ? (
                      <span
                        id={`preset-variant-${p.id}`}
                        data-variant-slot=""
                        data-variant={variant ?? undefined}
                        className={cn(
                          'justify-self-start text-[10px] font-medium uppercase leading-none tracking-[0.16em] text-ink-muted',
                          variant === null && 'invisible',
                        )}
                      >
                        {variant ?? 'Dark'}
                      </span>
                    ) : null}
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
    <section aria-labelledby="filter-title" className="surface-card card-pad grid gap-4 rounded-2xl bg-surface md:grid-cols-[13rem_minmax(0,52rem)] md:gap-8">
      <div>
        <h2 id="filter-title" className="card-h">Profanity &amp; Slur Filter</h2>
        <p className="mt-1 text-[13px] leading-snug text-ink-muted">Some words are not for polite company. Your pick stays in this browser.</p>
      </div>
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <span id="filter-label" className="text-[13px] font-semibold text-ink">Filter profanity and slurs</span>
            <p id="filter-note" className="mt-0.5 text-xs leading-snug text-ink-muted">
              {filterOn ? `On. This app calls itself ${CENSORED_NAME}.` : `Off. This app calls itself ${PLAIN_NAME}.`}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={filterOn}
            aria-labelledby="filter-label"
            aria-describedby="filter-note"
            data-profanity-filter
            onClick={() => setFilter(!filterOn)}
            className={cn(
              'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border border-line outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
              filterOn ? 'bg-primary' : 'bg-surface-2',
            )}
          >
            <span aria-hidden="true" className={cn('absolute left-0.5 h-5 w-5 rounded-full bg-surface shadow transition-transform motion-reduce:transition-none', filterOn ? 'translate-x-[22px]' : 'translate-x-0 bg-ink-muted')} />
          </button>
        </div>
      </div>
    </section>
    </div>
  );
}
