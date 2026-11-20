import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const FORBIDDEN = /transition-all|\bease-in\b(?!-)|\bscale-0\b|duration-\[?[4-9]\d\d/;
const FILES = ['src/web/components/SayHiPicker.tsx', 'src/web/views/UsageCard.tsx', 'src/web/lib/person-actions.ts'];

describe('motion rules for the new files', () => {
  it.each(FILES)('%s has no transition-all, ease-in, scale-0 or duration over 300ms', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(FORBIDDEN);
  });
});
