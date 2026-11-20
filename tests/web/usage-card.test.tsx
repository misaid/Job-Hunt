// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import UsageCard from '@/views/UsageCard';
import type { UsagePayload, UsageRange } from '../../src/shared/api-contract';

const downloads: { filename: string; csv: string }[] = [];
vi.mock('@/lib/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/csv')>();
  return { ...actual, downloadCsv: (filename: string, csv: string) => { downloads.push({ filename, csv }); } };
});

const payload = (range: UsageRange, calls = 12): UsagePayload => ({
  range,
  claude: {
    calls, noUsage: 2, inputTokens: 34_567, outputTokens: 8_901, cacheTokens: 120_000, costUsd: 1.234,
    byPurpose: [{ purpose: 'draft_message', calls: 9, tokens: 100_000, costUsd: 0.9 }, { purpose: 'personalize', calls: 3, tokens: 63_468, costUsd: 0.334 }],
  },
  mcp: {
    calls: 42, sentTokensEst: 4_200, returnedTokensEst: 18_000,
    topTools: [{ tool: 'search_people', calls: 10, returnedTokensEst: 9_000 }, { tool: 'list_jobs', calls: 5, returnedTokensEst: 3_000 }],
    definitionsTokensEst: 3_100,
  },
  browser: { heldMs: 75_000, waitedMs: 4_200, slowest: [{ label: 'check_inbox', count: 3, heldMs: 30_000, maxHeldMs: 14_000 }] },
  dashboard: [{ action: 'say_hi', count: 4, errors: 1 }],
});
const empty = (range: UsageRange): UsagePayload => ({
  range,
  claude: { calls: 0, noUsage: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, costUsd: 0, byPurpose: [] },
  mcp: { calls: 0, sentTokensEst: 0, returnedTokensEst: 0, topTools: [], definitionsTokensEst: null },
  browser: { heldMs: 0, waitedMs: 0, slowest: [] },
  dashboard: [],
});

let fetched: string[];
let answer: (range: UsageRange) => Promise<UsagePayload> | UsagePayload;

beforeEach(() => {
  fetched = [];
  downloads.length = 0;
  answer = (range) => payload(range);
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    fetched.push(String(input));
    const range = new URL(String(input), 'http://x').searchParams.get('range') as UsageRange;
    return new Response(JSON.stringify(await answer(range)), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const block = (name: string): HTMLElement => document.querySelector(`[data-block="${name}"]`) as HTMLElement;

describe('UsageCard', () => {
  it('renders the four blocks with exact tokens and cost for the claude block', async () => {
    render(<UsageCard />);
    await screen.findByText('Claude drafting');
    expect(document.getElementById('usage-card')).not.toBeNull();
    expect(['claude', 'mcp', 'browser', 'dashboard'].map((name) => block(name) !== null)).toEqual([true, true, true, true]);
    const claude = block('claude');
    expect(claude.textContent).toContain('34,567');
    expect(claude.textContent).toContain('8,901');
    expect(claude.textContent).toContain('120,000');
    expect(claude.textContent).toContain('$1.23');
    expect(claude.textContent).toContain('as reported by the CLI');
    expect(claude.textContent).toContain('draft_message');
    expect(within(claude).getByText('Calls with no usage reported').parentElement?.textContent).toContain('2');
    expect(claude.textContent).not.toContain('~');
    expect(block('browser').textContent).toContain('1 min 15 s');
    expect(block('browser').textContent).toContain('check_inbox');
    expect(block('dashboard').textContent).toContain('say_hi');
    expect(fetched).toEqual(['/api/usage?range=today']);
  });

  it('MCP numbers are prefixed with ~ and the limits sentence is shown', async () => {
    render(<UsageCard />);
    await screen.findByText('Claude drafting');
    const mcp = block('mcp');
    expect(mcp.textContent).toContain('~4.2k');
    expect(mcp.textContent).toContain('~18k');
    expect(mcp.textContent).toContain('~9.0k');
    expect(mcp.textContent).toContain('~3.1k');
    expect(mcp.textContent).toContain('search_people');
    expect(mcp.textContent).toContain('characters divided by 4');
    expect(mcp.textContent).toContain('counted once');
    expect(mcp.textContent).toContain('other MCP servers');
    // The top tools are a bar list whose bars grow with transform, never width.
    const bars = mcp.querySelectorAll<HTMLElement>('[data-bar]');
    expect(bars).toHaveLength(2);
    expect(bars[0]?.style.transform).toBe('scaleX(1)');
    expect(bars[1]?.style.transform).toBe('scaleX(0.3333333333333333)');
    expect(bars[0]?.style.width).toBe('');
  });

  it('numbers use tabular-nums and the card has no entrance animation', async () => {
    render(<UsageCard />);
    await screen.findByText('Claude drafting');
    expect(block('claude').querySelector('.tabular-nums')).not.toBeNull();
    expect(document.getElementById('usage-card')?.className).not.toMatch(/enter-|animate-/);
  });

  it('switching the range refetches with range=7d', async () => {
    render(<UsageCard />);
    await screen.findByText('Claude drafting');
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(fetched).toContain('/api/usage?range=7d'));
    expect(screen.getByRole('button', { name: '7 days' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('a range switch keeps the previous numbers on screen until the new payload arrives', async () => {
    let release: (value: UsagePayload) => void = () => {};
    render(<UsageCard />);
    await screen.findByText('Claude drafting');
    answer = (range) => new Promise<UsagePayload>((resolve) => { release = (value) => resolve({ ...value, range }); });
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    await waitFor(() => expect(fetched).toContain('/api/usage?range=30d'));
    // Old numbers still shown, no loading box, and the content reads as busy.
    expect(block('claude').textContent).toContain('34,567');
    expect(screen.queryByText(/Loading usage/)).toBeNull();
    expect(document.querySelector('#usage-card [aria-busy="true"]')).not.toBeNull();
    release({ ...payload('30d'), claude: { ...payload('30d').claude, inputTokens: 777_001 } });
    await waitFor(() => expect(block('claude').textContent).toContain('777,001'));
    expect(block('claude').textContent).not.toContain('34,567');
  });

  it('an empty log shows an empty state', async () => {
    answer = (range) => empty(range);
    render(<UsageCard />);
    expect(await screen.findByText(/Nothing recorded/)).toBeTruthy();
    expect(document.querySelectorAll('[data-block]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /Export CSV/ })).toBeNull();
  });

  it('Export CSV exports the rows on screen', async () => {
    render(<UsageCard />);
    await screen.findByText('Claude drafting');
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.filename).toBe('usage-today.csv');
    const lines = (downloads[0] as { csv: string }).csv.split('\r\n');
    expect(lines[0]).toBe('section,item,count,tokens,costUsd,heldMs,errors');
    expect(lines).toContain('claude,total,12,163468,1.234,,');
    expect(lines).toContain('claude,draft_message,9,100000,0.9,,');
    expect(lines).toContain('mcp,search_people (est. returned),10,9000,,,');
    expect(lines).toContain('browser,held,,,,75000,');
    expect(lines).toContain('dashboard,say_hi,4,,,,1');
  });

  it('scrolls itself into view when asked, once, and says so', async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const onRevealed = vi.fn();
    try {
      render(<UsageCard reveal onRevealed={onRevealed} />);
      await waitFor(() => expect(onRevealed).toHaveBeenCalledTimes(1));
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById('usage-card'));
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
});
