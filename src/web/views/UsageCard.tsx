import { useState, type ReactNode } from 'react';
import { AsyncPanel } from '@/components/AsyncPanel';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { Segmented } from '@/components/Segmented';
import type { CsvCell } from '@/lib/csv';
import { formatCount, formatDuration, formatTokens, formatUsd } from '@/lib/format';
import type { UsagePayload, UsageRange } from '../../shared/api-contract';

const RANGES = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days']] as const satisfies readonly (readonly [UsageRange, string])[];

const isEmpty = (u: UsagePayload): boolean =>
  u.claude.calls === 0 && u.mcp.calls === 0 && u.browser.heldMs === 0 && u.browser.waitedMs === 0 && u.browser.slowest.length === 0 && u.dashboard.length === 0;

/** The aggregate rows on screen, one table for all four blocks. The raw events stay in usage.log. */
function csvRows(u: UsagePayload): CsvCell[][] {
  const claudeTokens = u.claude.inputTokens + u.claude.outputTokens + u.claude.cacheTokens;
  return [
    ['claude', 'total', u.claude.calls, claudeTokens, u.claude.costUsd, null, null],
    ...u.claude.byPurpose.map((row): CsvCell[] => ['claude', row.purpose, row.calls, row.tokens, row.costUsd, null, null]),
    ['mcp', 'total (est.)', u.mcp.calls, u.mcp.sentTokensEst + u.mcp.returnedTokensEst, null, null, null],
    ['mcp', 'sent (est.)', null, u.mcp.sentTokensEst, null, null, null],
    ['mcp', 'returned (est.)', null, u.mcp.returnedTokensEst, null, null, null],
    ...(u.mcp.definitionsTokensEst === null ? [] : [['mcp', 'tool definitions (est.)', null, u.mcp.definitionsTokensEst, null, null, null] as CsvCell[]]),
    ...u.mcp.topTools.map((row): CsvCell[] => ['mcp', `${row.tool} (est. returned)`, row.calls, row.returnedTokensEst, null, null, null]),
    ['browser', 'held', null, null, null, u.browser.heldMs, null],
    ['browser', 'waited', null, null, null, u.browser.waitedMs, null],
    ...u.browser.slowest.map((row): CsvCell[] => ['browser', row.label, row.count, null, null, row.heldMs, null]),
    ...u.dashboard.map((row): CsvCell[] => ['dashboard', row.action, row.count, null, null, null, row.errors]),
  ];
}
const CSV_HEADERS = ['section', 'item', 'count', 'tokens', 'costUsd', 'heldMs', 'errors'];

function Block({ name, title, badge, children }: { name: string; title: string; badge: 'Exact' | 'Estimate'; children: ReactNode }) {
  return (
    <div data-block={name} className="min-w-0 border-t border-line pt-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-sm font-extrabold text-ink">{title}</h4>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${badge === 'Exact' ? 'bg-mint-soft text-mint-ink' : 'bg-sun-soft text-sun-ink'}`}>{badge}</span>
      </div>
      {children}
    </div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-ink-muted">{label}</span>
      <b className="tabular-nums text-ink">{value}</b>
    </div>
  );
}

const RANGE_WORDS: Record<UsageRange, string> = { today: 'Today', '7d': 'In the last 7 days', '30d': 'In the last 30 days' };

/** One plain sentence: the answer to "what has this cost me", before the detail. */
function Summary({ usage }: { usage: UsagePayload }) {
  const claudeTokens = usage.claude.inputTokens + usage.claude.outputTokens + usage.claude.cacheTokens;
  const toolTokens = usage.mcp.sentTokensEst + usage.mcp.returnedTokensEst;
  return (
    <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
      {RANGE_WORDS[usage.range]}, tool traffic came to about <b className="tabular-nums text-ink">~{formatTokens(toolTokens)} tokens</b>, and
      Claude drafting used <b className="tabular-nums text-ink">{formatTokens(claudeTokens)} tokens</b> over {formatCount(usage.claude.calls)} {usage.claude.calls === 1 ? 'call' : 'calls'}, costing <b className="tabular-nums text-ink">{formatUsd(usage.claude.costUsd)}</b>.
    </p>
  );
}

function UsageBlocks({ usage }: { usage: UsagePayload }) {
  const { claude, mcp, browser, dashboard } = usage;
  const maxReturned = Math.max(1, ...mcp.topTools.map((tool) => tool.returnedTokensEst));
  return (
    <div className="enter-stagger grid gap-x-10 gap-y-6 md:grid-cols-2">
      <Block name="claude" title="Claude drafting" badge="Exact">
        <Row label="Calls" value={formatCount(claude.calls)} />
        <Row label="Input tokens" value={formatCount(claude.inputTokens)} />
        <Row label="Output tokens" value={formatCount(claude.outputTokens)} />
        <Row label="Cache tokens" value={formatCount(claude.cacheTokens)} />
        <Row label="Cost, as reported by the CLI" value={formatUsd(claude.costUsd)} />
        <Row label="Calls with no usage reported" value={formatCount(claude.noUsage)} />
        {claude.byPurpose.length === 0 ? null : (
          <ul className="mt-2 space-y-1 border-t border-dashed border-line pt-2 text-xs text-ink-muted">
            {claude.byPurpose.map((row) => (
              <li key={row.purpose} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">{row.purpose}</span>
                <span className="tabular-nums">{formatCount(row.calls)} calls · {formatCount(row.tokens)} tokens · {formatUsd(row.costUsd)}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block name="mcp" title="MCP tool traffic" badge="Estimate">
        <Row label="Tool calls" value={formatCount(mcp.calls)} />
        <Row label="Sent to tools" value={`~${formatTokens(mcp.sentTokensEst)} tokens`} />
        <Row label="Returned to the client" value={`~${formatTokens(mcp.returnedTokensEst)} tokens`} />
        {mcp.definitionsTokensEst === null ? null : <Row label="Tool definitions, loaded once per session" value={`about ~${formatTokens(mcp.definitionsTokensEst)} tokens`} />}
        {mcp.topTools.length === 0 ? null : (
          <ul className="mt-2 space-y-2 border-t border-dashed border-line pt-3" aria-label="Top tools by returned tokens">
            {mcp.topTools.map((tool) => (
              <li key={tool.tool} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_4rem] items-center gap-3 text-xs">
                <span className="truncate text-ink-muted" title={tool.tool}>{tool.tool}</span>
                <span className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                  {/* Scaled, never resized: it grows from the left with no layout work. */}
                  <span data-bar className="grow-x block h-full w-full rounded-full bg-violet" style={{ transform: `scaleX(${tool.returnedTokensEst / maxReturned})` }} />
                </span>
                <b className="text-right tabular-nums text-ink">~{formatTokens(tool.returnedTokensEst)}</b>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs leading-snug text-ink-muted">
          Estimated as characters divided by 4. Each result is counted once, not again when a later turn re-reads it. Client prompts, other MCP servers and caching are not included.
        </p>
      </Block>

      <Block name="browser" title="Browser time" badge="Exact">
        <Row label="Time held" value={formatDuration(browser.heldMs)} />
        <Row label="Time waited" value={formatDuration(browser.waitedMs)} />
        {browser.slowest.length === 0 ? null : (
          <ul className="mt-2 space-y-1 border-t border-dashed border-line pt-2 text-xs text-ink-muted" aria-label="Slowest actions">
            {browser.slowest.map((row) => (
              <li key={row.label} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">{row.label}</span>
                <span className="tabular-nums">{formatCount(row.count)}x · {formatDuration(row.heldMs)} · longest {formatDuration(row.maxHeldMs)}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block name="dashboard" title="Dashboard actions" badge="Exact">
        {dashboard.length === 0 ? <p className="text-sm text-ink-muted">No dashboard actions in this range.</p> : (
          <ul className="text-sm">
            {dashboard.map((row) => (
              <li key={row.action} className="flex items-baseline justify-between gap-3 py-1">
                <span className="min-w-0 truncate text-ink-muted">{row.action}</span>
                <span className="tabular-nums text-ink"><b>{formatCount(row.count)}</b>{row.errors > 0 ? <span className="ml-2 rounded-full bg-coral-soft px-2 py-0.5 text-[11px] font-bold text-coral-ink">{formatCount(row.errors)} {row.errors === 1 ? 'error' : 'errors'}</span> : null}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>
    </div>
  );
}

/** What the tools cost: claude drafting (exact), MCP traffic (estimated), browser time and dashboard actions. */
export default function UsageCard() {
  const [range, setRange] = useState<UsageRange>('today');
  return (
    <section id="usage-card" className="surface-card min-w-0 rounded-2xl bg-surface p-5 sm:p-6" aria-label="Usage">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-extrabold text-ink">Usage &amp; tokens</h3>
        <Segmented<UsageRange> label="Usage range" value={range} onChange={setRange} options={RANGES} />
      </div>
      <AsyncPanel<UsagePayload> path={`/api/usage?range=${range}`} label="Usage" keepPrevious="usage">
        {(usage) => isEmpty(usage) ? (
          <p className="empty text-sm text-ink-muted">Nothing recorded for this range yet. Claude drafting, tool calls, browser time and dashboard actions show up here once they happen.</p>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <Summary usage={usage} />
              <ExportCsvButton filename={`usage-${usage.range}.csv`} headers={CSV_HEADERS} rows={csvRows(usage)} />
            </div>
            <UsageBlocks usage={usage} />
          </div>
        )}
      </AsyncPanel>
    </section>
  );
}
