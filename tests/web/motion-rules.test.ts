import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const FORBIDDEN = /transition-all|\bease-in\b(?!-)|\bscale-0\b|duration-\[?[4-9]\d\d/;
const FILES = [
  'src/web/components/SayHiPicker.tsx', 'src/web/views/UsageCard.tsx', 'src/web/lib/person-actions.ts',
  'src/web/views/Settings.tsx', 'src/web/views/SettingsHub.tsx', 'src/web/components/Field.tsx', 'src/web/components/SnoozeGroup.tsx', 'src/web/components/Spinner.tsx', 'src/web/views/PromptsPanel.tsx',
  'src/web/components/PixelLoader.tsx', 'src/web/components/TaskRow.tsx', 'src/web/components/ToolChip.tsx', 'src/web/components/FitTrace.tsx', 'src/web/views/ScheduledTasks.tsx', 'src/web/components/ChatBuddy.tsx',
  'src/web/views/ChatConnectionCard.tsx',
];

describe('motion rules for the new files', () => {
  it.each(FILES)('%s has no transition-all, ease-in, scale-0 or duration over 300ms', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(FORBIDDEN);
  });
});

describe('motion rules for the UI pass stylesheet', () => {
  const css = readFileSync('src/web/index.css', 'utf8');
  const pass = css.slice(css.indexOf('UI pass motion'));
  it('every duration is 300ms or less and nothing starts from scale(0) or eases in', () => {
    const durations = [...pass.matchAll(/(\d+)ms/g)].map((m) => Number(m[1]));
    expect(Math.max(...durations)).toBeLessThanOrEqual(300);
    expect(pass).not.toMatch(/scale\(0\)|ease-in\b(?!-)|transition:\s*all|transition-property:\s*all/);
  });
  it('has a reduced-motion path for each new entrance', () => {
    expect(pass).toMatch(/prefers-reduced-motion[^}]*\{[^}]*\.pane-swap[^}]*\.enter-stagger[^}]*\.swap-in[^}]*animation-name:\s*jh-fade/s);
    expect(pass).toMatch(/\.grow-x\s*\{\s*animation:\s*none/);
  });
});

describe('chart reveal', () => {
  it('a replay (another metric) is shorter than the first arrival', () => {
    const css = readFileSync('src/web/index.css', 'utf8');
    const base = Number(/\.chart-reveal \{ animation: (\d+)ms/.exec(css)?.[1]);
    const replay = Number(/\.chart-reveal\[data-replay="true"\] \{ animation-duration: (\d+)ms/.exec(css)?.[1]);
    expect(replay).toBeGreaterThan(0);
    expect(replay).toBeLessThan(base);
  });

  const css = readFileSync('src/web/index.css', 'utf8');
  const block = css.slice(css.indexOf('Chart reveal.'), css.indexOf('UI pass motion.'));
  it('is a clip-path wipe, at most half a second, eased out, with a reduced-motion path', () => {
    expect(Math.max(...[...block.matchAll(/(\d+)ms/g)].map((m) => Number(m[1])))).toBeLessThanOrEqual(500);
    expect(block).toMatch(/clip-path/);
    expect(block).not.toMatch(/ease-in\b(?!-)|scale\(0\)|transition:\s*all/);
    expect(block).toMatch(/prefers-reduced-motion[^}]*\{[^}]*\.chart-reveal[^}]*jh-fade/s);
  });
  it('the chart frame wraps a drawn chart in the reveal and never animates before it is drawn', () => {
    const kit = readFileSync('src/web/components/charts/chart-kit.tsx', 'utf8');
    expect(kit).toContain('ready ? <div key={revealKey} data-reveal={reveal}');
  });
});

describe('chat list under reduced motion', () => {
  const css = readFileSync('src/web/index.css', 'utf8');
  it('hides the list (opacity 0) only inside the phone drawer query, never on desktop', () => {
    const blocks = css.split('@media').slice(1);
    const hiding = blocks.filter((block) => /\.chat-side\s*\{[^}]*opacity:\s*0/.test(block.slice(0, block.indexOf('\n}') + 2)));
    expect(hiding.length).toBeGreaterThan(0);
    for (const block of hiding) {
      const head = block.slice(0, block.indexOf('{'));
      expect(head).toMatch(/max-width:\s*767px/);
    }
  });
});
