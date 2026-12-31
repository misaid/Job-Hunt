import { useState, type ReactNode } from 'react';
import { CircleDollarSign, Layers, MousePointerClick, Plug, Sparkles, Timer, type LucideIcon } from 'lucide-react';
import { AsyncPanel } from '@/components/AsyncPanel';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { NumberTicker } from '@/components/NumberTicker';
import { Segmented } from '@/components/Segmented';
import type { CsvCell } from '@/lib/csv';
import { formatCount, formatDuration, formatTokens, formatUsd } from '@/lib/format';
import type { UsagePayload, UsageRange } from '../../shared/api-contract';

const RANGES = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days']] as const satisfies readonly (readonly [UsageRange, string])[];

const isEmpty = (u: UsagePayload): boolean =>
  u.claude.calls === 0 && u.mcp.calls === 0 && u.browser.heldMs === 0 && u.browser.waitedMs === 0 && u.browser.slowest.length === 0 && u.dashboard.length === 0;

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

/** Series colours for the stacked bars: the same ink ramp the Insights charts use, strongest first. */
const SEG = ['var(--lmcp-chart-1)', 'var(--lmcp-chart-3)', 'var(--lmcp-chart-5)'] as const;

function Block({ name, title, icon: Icon, badge, children }: { name: string; title: string; icon: LucideIcon; badge: 'Exact' | 'Estimate'; children: ReactNode }) {
  return (
    <div data-block={name} className="min-w-0 border-t border-line pt-(--jh-section) first:border-t-0 first:pt-0">
      <div className="mb-3 flex items-center gap-2">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <h4 className="text-sm font-semibold text-ink">{title}</h4>
        <span className="ml-auto rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-ink-muted">{badge}</span>
      </div>
      {children}
    </div>
  );
}

function Row({ label, value, n, swatch }: { label: string; value: ReactNode; n: number; swatch?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="flex items-center gap-2 text-ink-muted">
        {swatch === undefined ? null : <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: swatch }} />}
        {label}
      </span>
      <b className={`tabular-nums ${n === 0 ? 'text-ink-muted' : 'text-ink'}`}>{value}</b>
    </div>
  );
}

/** One bar split into proportional parts. It grows from the left by scale, so it costs no layout work. */
function StackBar({ parts }: { parts: readonly { value: number; color: string }[] }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (total <= 0) return null;
  return (
    <div aria-hidden="true" className="mb-2 h-2.5 overflow-hidden rounded-full bg-surface-2">
      <div data-bar className="grow-x flex h-full w-full gap-px">
        {parts.filter((part) => part.value > 0).map((part, index) => <span key={index} className="h-full first:rounded-l-full last:rounded-r-full" style={{ flexGrow: part.value, flexBasis: 0, background: part.color }} />)}
      </div>
    </div>
  );
}

/** Ranked rows with a bar under each label, scaled to the biggest value. */
function BarList({ label, items }: { label: string; items: readonly { key: string; name: string; value: number; right: ReactNode }[] }) {
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <ul className="mt-3 space-y-2.5 border-t border-dashed border-line pt-3" aria-label={label}>
      {items.map((item) => (
        <li key={item.key} className="text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-ink" title={item.name}>{item.name}</span>
            <span className="shrink-0 tabular-nums text-ink-muted">{item.right}</span>
          </div>
          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
            <span data-bar className="grow-x block h-full w-full rounded-full bg-accent-ink" style={{ transform: `scaleX(${Math.max(0.02, item.value / max)})` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Tile({ label, icon: Icon, value, format, sub }: { label: string; icon: LucideIcon; value: number; format: (n: number) => string; sub: string }) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-line bg-surface p-3.5">
      <div className="flex items-center gap-2">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <small className="truncate text-xs font-bold text-ink-muted">{label}</small>
      </div>
      <b className={`mt-2 block text-2xl font-extrabold leading-tight tabular-nums ${value === 0 ? 'text-ink-muted' : 'text-ink'}`}><NumberTicker value={value} format={format} /></b>
      <span className="mt-0.5 block truncate text-xs tabular-nums text-ink-muted">{sub}</span>
    </div>
  );
}

function UsageBlocks({ usage }: { usage: UsagePayload }) {
  const { claude, mcp, browser, dashboard } = usage;
  const claudeTokens = claude.inputTokens + claude.outputTokens + claude.cacheTokens;
  const actions = dashboard.reduce((sum, row) => sum + row.count, 0);
  return (
    <div className="space-y-(--jh-section)">
      <div className="enter-stagger grid grid-cols-2 gap-(--jh-stack) lg:grid-cols-4">
        <Tile label="Claude cost" icon={CircleDollarSign} value={claude.costUsd} format={formatUsd} sub={`${formatCount(claude.calls)} ${claude.calls === 1 ? 'call' : 'calls'}`} />
        <Tile label="Claude tokens" icon={Layers} value={claudeTokens} format={formatTokens} sub={`${formatTokens(claude.outputTokens)} written`} />
        <Tile label="MCP calls" icon={Plug} value={mcp.calls} format={formatCount} sub={`~${formatTokens(mcp.returnedTokensEst)} returned`} />
        <Tile label="Browser held" icon={Timer} value={browser.heldMs} format={formatDuration} sub={`${formatCount(actions)} ${actions === 1 ? 'action' : 'actions'}`} />
      </div>

      <Block name="claude" title="Claude drafting" icon={Sparkles} badge="Exact">
        <StackBar parts={[{ value: claude.inputTokens, color: SEG[0] }, { value: claude.outputTokens, color: SEG[1] }, { value: claude.cacheTokens, color: SEG[2] }]} />
        <Row label="Calls" value={formatCount(claude.calls)} n={claude.calls} />
        <Row label="Input tokens" value={formatCount(claude.inputTokens)} n={claude.inputTokens} swatch={SEG[0]} />
        <Row label="Output tokens" value={formatCount(claude.outputTokens)} n={claude.outputTokens} swatch={SEG[1]} />
        <Row label="Cache tokens" value={formatCount(claude.cacheTokens)} n={claude.cacheTokens} swatch={SEG[2]} />
        <Row label="Cost" value={formatUsd(claude.costUsd)} n={claude.costUsd} />
        <Row label="Calls with no usage reported" value={formatCount(claude.noUsage)} n={claude.noUsage} />
        {claude.byPurpose.length === 0 ? null : (
          <BarList
            label="Tokens by purpose"
            items={claude.byPurpose.map((row) => ({ key: row.purpose, name: row.purpose, value: row.tokens, right: `${formatCount(row.calls)} calls · ${formatCount(row.tokens)} tokens · ${formatUsd(row.costUsd)}` }))}
          />
        )}
      </Block>

      <Block name="mcp" title="MCP tool traffic" icon={Plug} badge="Estimate">
        <StackBar parts={[{ value: mcp.sentTokensEst, color: SEG[0] }, { value: mcp.returnedTokensEst, color: SEG[1] }, { value: mcp.definitionsTokensEst ?? 0, color: SEG[2] }]} />
        <Row label="Tool calls" value={formatCount(mcp.calls)} n={mcp.calls} />
        <Row label="Sent to tools" value={`~${formatTokens(mcp.sentTokensEst)} tokens`} n={mcp.sentTokensEst} swatch={SEG[0]} />
        <Row label="Returned" value={`~${formatTokens(mcp.returnedTokensEst)} tokens`} n={mcp.returnedTokensEst} swatch={SEG[1]} />
        {mcp.definitionsTokensEst === null ? null : <Row label="Tool definitions" value={`~${formatTokens(mcp.definitionsTokensEst)} tokens`} n={mcp.definitionsTokensEst} swatch={SEG[2]} />}
        {mcp.topTools.length === 0 ? null : (
          <BarList
            label="Top tools by returned tokens"
            items={mcp.topTools.map((tool) => ({ key: tool.tool, name: tool.tool, value: tool.returnedTokensEst, right: <b className="text-ink">~{formatTokens(tool.returnedTokensEst)}</b> }))}
          />
        )}
        <p className="mt-3 text-xs leading-snug text-ink-muted">
          Characters ÷ 4. Excludes client prompts, other MCP servers and caching.
        </p>
      </Block>

      <Block name="browser" title="Browser time" icon={Timer} badge="Exact">
        <StackBar parts={[{ value: browser.heldMs, color: SEG[0] }, { value: browser.waitedMs, color: SEG[2] }]} />
        <Row label="Time held" value={formatDuration(browser.heldMs)} n={browser.heldMs} swatch={SEG[0]} />
        <Row label="Time waited" value={formatDuration(browser.waitedMs)} n={browser.waitedMs} swatch={SEG[2]} />
        {browser.slowest.length === 0 ? null : (
          <BarList
            label="Slowest actions"
            items={browser.slowest.map((row) => ({ key: row.label, name: row.label, value: row.heldMs, right: `${formatCount(row.count)}x · ${formatDuration(row.heldMs)} · longest ${formatDuration(row.maxHeldMs)}` }))}
          />
        )}
      </Block>

      <Block name="dashboard" title="Dashboard actions" icon={MousePointerClick} badge="Exact">
        {dashboard.length === 0 ? <p className="text-sm text-ink-muted">No dashboard actions.</p> : (
          <BarList
            label="Dashboard actions"
            items={dashboard.map((row) => ({
              key: row.action,
              name: row.action,
              value: row.count,
              right: (
                <>
                  <b className="text-ink">{formatCount(row.count)}</b>
                  {row.errors > 0 ? <span className="ml-2 rounded-full bg-coral-soft px-2 py-0.5 text-xs font-medium text-coral-ink">{formatCount(row.errors)} {row.errors === 1 ? 'error' : 'errors'}</span> : null}
                </>
              ),
            }))}
          />
        )}
      </Block>
    </div>
  );
}

export default function UsageCard() {
  const [range, setRange] = useState<UsageRange>('today');
  return (
    <section id="usage-card" className="surface-card card-pad min-w-0 rounded-2xl bg-surface" aria-label="Usage">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h3 className="card-h">Usage</h3>
        <Segmented<UsageRange> label="Usage range" value={range} onChange={setRange} options={RANGES} />
      </div>
      <AsyncPanel<UsagePayload> path={`/api/usage?range=${range}`} label="Usage" keepPrevious="usage">
        {(usage) => isEmpty(usage) ? (
          <div className="rounded-2xl border border-line px-5 py-10 text-center">
            <p className="text-sm font-medium text-ink">Nothing recorded for this range.</p>
            <p className="mt-1 text-sm text-ink-muted">Chat, drafting and browser actions are counted here.</p>
            <a href="#/chat" className="mt-4 inline-flex h-9 items-center rounded-[0.625rem] px-4 text-sm font-medium text-ink shadow-[inset_0_0_0_1px_var(--jh-line)] hover:bg-surface-2 pointer-coarse:h-11">Start a chat</a>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex justify-end">
              <ExportCsvButton filename={`usage-${usage.range}.csv`} headers={CSV_HEADERS} rows={csvRows(usage)} />
            </div>
            <UsageBlocks usage={usage} />
          </div>
        )}
      </AsyncPanel>
    </section>
  );
}
