import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const FILES = [
  'src/web/components/Shell.tsx',
  'src/web/components/BrandTile.tsx',
  'src/web/components/AsyncPanel.tsx',
  'src/web/components/ChatList.tsx',
  'src/web/components/CopyButton.tsx',
  'src/web/components/EmptyState.tsx',
  'src/web/components/FitTrace.tsx',
  'src/web/components/FilterBar.tsx',
  'src/web/components/PacingBar.tsx',
  'src/web/components/TaskRow.tsx',
  'src/web/components/ToolChip.tsx',
  'src/web/components/CommandPalette.tsx',
  'src/web/components/ui/button.tsx',
  'src/web/components/ui/badge.tsx',
  'src/web/components/ui/tooltip.tsx',
  'src/web/components/Field.tsx',
  'src/web/components/Segmented.tsx',
  'src/web/views/Chat.tsx',
  'src/web/views/CampaignDetail.tsx',
  'src/web/views/PromptsPanel.tsx',
  'src/web/views/Settings.tsx',
  'src/web/lib/activity.ts',
  'src/web/lib/outreach.ts',
  'src/web/lib/status-tone.ts',
  'src/web/lib/heat.ts',
];

describe('neutral shell primitives', () => {
  for (const file of FILES) {
    it(`${file} has no violet class or blue literal`, () => {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/violet|jh-brand-blue|#2f5fae|#8fb3e6/i);
    });
  }

  it('uses the neutral utilities for focus and primary actions', () => {
    const field = readFileSync('src/web/components/Field.tsx', 'utf8');
    expect(field).toContain('focus-visible:border-accent-ink');
    const segmented = readFileSync('src/web/components/Segmented.tsx', 'utf8');
    // The active option is a raised neutral surface inside the recessed track, not a chromatic accent.
    expect(segmented).toContain('bg-surface');
  });

  it('hovers primary actions with the defined accent-ink colour', () => {
    for (const file of ['src/web/components/ui/button.tsx', 'src/web/views/PromptsPanel.tsx', 'src/web/views/Settings.tsx']) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toContain('bg-primary-ink');
      expect(source).toContain('hover:bg-accent-ink');
    }
  });
});
