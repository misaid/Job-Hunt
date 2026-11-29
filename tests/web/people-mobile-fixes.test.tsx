// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SortHeader } from '@/components/SortableHeader';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import People from '@/views/People';
import type { PeoplePayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const person = (over: Partial<PeoplePayload['people'][number]> = {}): PeoplePayload['people'][number] => ({
  id: 'p1',
  name: 'Ada Lovelace',
  headline: 'Staff Engineer',
  company: 'International Business Machines Corporation',
  profileSlug: 'ada-lovelace',
  profileUrl: 'https://example.test/ada',
  degree: 2,
  relationship: 'none',
  location: null,
  score: 72,
  status: 'messaged',
  campaignId: null,
  campaignRole: null,
  campaignCompany: null,
  mediaKey: null,
  discoveredAt: '2026-01-02T00:00:00.000Z',
  ...over,
});

describe('People phone-only fixes', () => {
  describe('sort affordance (unambiguous active arrow)', () => {
    it('hides the neutral up/down icon on phones until a column is sorted, but shows it on desktop', () => {
      const notActive = renderToStaticMarkup(
        <table>
          <thead>
            <tr>
              <SortHeader label="Name" active={false} direction="asc" onClick={() => undefined} />
            </tr>
          </thead>
        </table>
      );
      expect(notActive).toContain('max-md:hidden');
      expect(notActive).toContain('opacity-40');

      const active = renderToStaticMarkup(
        <table>
          <thead>
            <tr>
              <SortHeader label="Name" active={true} direction="desc" onClick={() => undefined} />
            </tr>
          </thead>
        </table>
      );
      // The active arrow stays visible on phones (single active arrow) and is fully opaque.
      expect(active).not.toContain('max-md:hidden');
      expect(active).not.toContain('opacity-40');
    });
  });

  describe('selected filter chip (visible active state on phones)', () => {
    const groups: FilterGroup[] = [
      {
        key: 'status',
        label: 'Status',
        active: new Set(['messaged']),
        onToggle: () => {},
        options: [
          { value: 'new', label: 'New', count: 2 },
          { value: 'messaged', label: 'Messaged', count: 2, tone: 'status-messaged' },
        ],
      },
      {
        key: 'relationship',
        label: 'Relationship',
        active: new Set(),
        onToggle: () => {},
        options: [{ value: 'connected', label: 'Connected', count: 1 }],
      },
    ];

    it('gives the active chip phone-only active styling without touching desktop classes', () => {
      const html = renderToStaticMarkup(
        <FilterBar
          search=""
          onSearchChange={() => {}}
          searchPlaceholder="Search…"
          groups={groups}
          matched={5}
          total={5}
          noun="people"
          onClear={() => {}}
          compactPhoneFilters
        />
      );
      const activeChip = /data-filter-chip="status:messaged"[^>]*class="([^"]*)"/.exec(html)?.[1] ?? '';
      const inactiveChip = /data-filter-chip="status:new"[^>]*class="([^"]*)"/.exec(html)?.[1] ?? '';

      // Phone-only: the selected chip is clearly distinguished.
      expect(activeChip).toContain('max-md:ring-2');
      expect(activeChip).toContain('max-md:ring-inset');
      expect(activeChip).toContain('max-md:ring-current');
      // Inactive chips keep the plain muted look.
      expect(inactiveChip).not.toContain('max-md:ring-2');
      // Desktop classes are unchanged: no non-responsive classes were added/removed.
      expect(activeChip).toContain('bg-accent text-accent-foreground');
      expect(inactiveChip).toContain('bg-surface-2 text-ink-muted');
    });
  });

  describe('avatar system (ring explained on phones)', () => {
    it('renders a phone-only legend explaining the avatar ring, hidden on desktop', () => {
      render(<People payload={{ people: [person()] }} />);
      const legend = [...document.querySelectorAll('p')].find((p) => p.textContent?.includes('Ring = status'));
      expect(legend).toBeTruthy();
      expect(legend!.className).toContain('max-md:block');
      expect(legend!.className).toContain('hidden');
      expect(document.body.textContent).toContain('Ring = status');
    });
  });
});
