import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';

describe('FilterBar', () => {
  it('shows the match count, a search box, and no clear control when nothing is active', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        matched={5}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).toContain('5 of 5 things');
    expect(html).toContain('data-filter-search');
    expect(html).not.toContain('data-filter-clear');
  });

  it('shows the clear control once the search box has text', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search="dana"
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        matched={1}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).toContain('data-filter-clear');
    expect(html).toContain('1 of 5 things');
  });

  it('shows the clear control once a filter group has an active chip, even with empty search', () => {
    const group: FilterGroup = {
      key: 'status', label: 'status', active: new Set(['new']), onToggle: () => {},
      options: [{ value: 'new', label: 'new', count: 3 }],
    };
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        groups={[group]}
        matched={3}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).toContain('data-filter-clear');
    expect(html).toContain('aria-pressed="true"');
  });

  it('lets trailing actions wrap onto their own row on a phone', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        matched={1}
        total={1}
        noun="thing"
        onClear={() => {}}
        actions={<button type="button">Export CSV</button>}
      />
    );
    const actions = /<div[^>]*data-filter-actions[^>]*>/.exec(html)?.[0] ?? '';
    expect(actions).toContain('basis-full');
    expect(actions).toContain('flex-wrap');
    expect(actions).toContain('sm:basis-auto');
    expect(actions).toContain('sm:shrink-0');
    expect(actions).not.toContain(' shrink-0 ');
  });

  const twoGroups = (): FilterGroup[] => [
    {
      key: 'status', label: 'Status', active: new Set(), onToggle: () => {},
      options: [
        { value: 'new', label: 'New', count: 3 },
        { value: 'messaged', label: 'Messaged', count: 2 },
      ],
    },
    {
      key: 'relationship', label: 'Relationship', active: new Set(), onToggle: () => {},
      options: [{ value: 'connected', label: 'Connected', count: 1 }],
    },
  ];

  it('merges groups into one cued phone strip, with full labels kept for assistive tech', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        groups={twoGroups()}
        matched={6}
        total={6}
        noun="things"
        onClear={() => {}}
        compactPhoneFilters
      />
    );
    const strip = /<div[^>]*data-filter-chip-strip[^>]*>/.exec(html)?.[0] ?? '';
    // The shared .scroll-row fades both edges below 640px, so there is a visible cue that more chips wait offscreen.
    expect(strip).toContain('scroll-row');
    expect(strip).toContain('basis-full');
    // The extra phone scroller must disappear on desktop so each group keeps its original row.
    expect(strip).toContain('md:contents');

    const groupRows = html.match(/<div[^>]*data-filter-group[^>]*>/g) ?? [];
    expect(groupRows).toHaveLength(2);
    for (const row of groupRows) {
      // The wrappers dissolve on a phone so both groups share the one scroller; on desktop each keeps its own full row.
      expect(row).toContain('max-md:contents');
      expect(row).toContain('scroll-row');
      expect(row).toContain('basis-full');
    }
    // Group names and option names survive when the redundant phone labels are hidden visually.
    expect(html).toContain('max-md:sr-only');
    // "Connected" only appears in one group, so no disambiguation suffix is added.
    expect(html).toContain('aria-label="Connected"');
    for (const chip of ['status:new', 'status:messaged', 'relationship:connected']) {
      expect(html).toContain(`data-filter-chip="${chip}"`);
    }
  });

  it('disambiguates a label that appears in both filter groups on the consolidated phone row', () => {
    const dupGroups: FilterGroup[] = [
      {
        key: 'status', label: 'Status', active: new Set(), onToggle: () => {},
        options: [{ value: 'connected', label: 'Connected', count: 1 }],
      },
      {
        key: 'relationship', label: 'Relationship', active: new Set(), onToggle: () => {},
        options: [{ value: 'connected', label: 'Connected', count: 4 }],
      },
    ];
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        groups={dupGroups}
        matched={5}
        total={5}
        noun="things"
        onClear={() => {}}
        compactPhoneFilters
      />
    );
    // Phone-only: both "Connected" chips keep their distinct meaning instead of reading as a contradiction.
    expect(html).toContain('Connected (Status)');
    expect(html).toContain('Connected (Relationship)');
    // Each chip keeps its own aria-label, count, and toggle behavior so desktop filtering is unchanged.
    expect(html).toContain('aria-label="Connected (Status)"');
    expect(html).toContain('aria-label="Connected (Relationship)"');
    expect(html).toContain('data-filter-chip="status:connected"');
    expect(html).toContain('data-filter-chip="relationship:connected"');
    // Desktop (no compactPhoneFilters) leaves both labels plain and each group in its own row.
    const plain = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        groups={dupGroups}
        matched={5}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    const plainGroups = plain.match(/<div[^>]*data-filter-group[^>]*>/g) ?? [];
    expect(plainGroups).toHaveLength(2);
    expect(plain).toContain('>Status<');
    expect(plain).toContain('>Relationship<');
    expect(plain.match(/>Connected</g)).toHaveLength(2);
    expect(plain).not.toContain('data-filter-chip-strip');
  });

  it('keeps one scroll row per group unless compact-phone filters are opted into', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        groups={twoGroups()}
        matched={6}
        total={6}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).not.toContain('data-filter-chip-strip');
    expect(html).toContain('scroll-row flex basis-full flex-wrap');
    expect(html).not.toContain('max-md:contents');
    expect(html).not.toContain('max-md:sr-only');
  });

  it('renders every option in a group with its count, inactive by default', () => {
    const group: FilterGroup = {
      key: 'status', label: 'status', active: new Set(), onToggle: () => {},
      options: [
        { value: 'new', label: 'new', count: 3 },
        { value: 'connected', label: 'connected', count: 2, tone: 'status-connected' },
      ],
    };
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        groups={[group]}
        matched={5}
        total={5}
        noun="things"
        onClear={() => {}}
      />
    );
    expect(html).toContain('data-filter-chip="status:new"');
    expect(html).toContain('data-filter-chip="status:connected"');
    expect(html).not.toContain('aria-pressed="true"');
  });

  it('keeps the full "matched of total" rollup on desktop but shows a single clear phone label', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        matched={3}
        total={3}
        noun="campaigns"
        onClear={() => {}}
      />
    );
    // Desktop keeps the full rollup unchanged.
    expect(html).toContain('3 of 3 campaigns');
    // Phone shortens the disconnected microcopy to one clear label grouped with the filter row.
    expect(html).toContain('3 campaigns');
    const desktopSpan = /<span[^>]*max-md:hidden[^>]*>[^<]*<\/span>/.exec(html)?.[0] ?? '';
    expect(desktopSpan).toContain('3 of 3 campaigns');
    const phoneSpan = /<span[^>]*hidden max-md:inline[^>]*>[^<]*<\/span>/.exec(html)?.[0] ?? '';
    expect(phoneSpan).toContain('3 campaigns');
  });
});
