import { useMemo, useState } from 'react';
import { FileEdit, LayoutGrid, MessageSquarePlus, Repeat, UserPlus } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { FilterBar, type FilterGroup } from '@/components/FilterBar';
import { Card, CardContent } from '@/components/ui/card';
import { formatCount, formatPercent } from '@/lib/format';
import { variantLabel } from '@/lib/labels';
import type { VariantPayload, VariantsPayload } from '../../shared/api-contract';
import type { VariantStage } from '../../types';

export interface VariantsProps {
  payload: VariantsPayload;
}

const STAGE_LABELS: Record<VariantStage, string> = {
  connection_note: 'Connection notes',
  first_message: 'First messages',
  follow_up: 'Follow-ups',
};

const STAGE_ICONS: Record<VariantStage, typeof UserPlus> = {
  connection_note: UserPlus,
  first_message: MessageSquarePlus,
  follow_up: Repeat,
};

const STAGE_ORDER: VariantStage[] = ['connection_note', 'first_message', 'follow_up'];

function useToggle(): [ReadonlySet<string>, (value: string) => void, () => void] {
  const [active, setActive] = useState<Set<string>>(new Set());
  const toggle = (value: string): void => {
    setActive((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };
  const clear = (): void => setActive(new Set());
  return [active, toggle, clear];
}

/** Every saved message variant, grouped by stage, with the accept/reply rate it has earned — filterable by stage. */
export default function Variants({ payload }: VariantsProps) {
  const [search, setSearch] = useState('');
  const [stageActive, toggleStage, clearStage] = useToggle();

  const stageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const variant of payload.variants) counts.set(variant.stage, (counts.get(variant.stage) ?? 0) + 1);
    return counts;
  }, [payload.variants]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return payload.variants.filter((variant) => {
      if (stageActive.size > 0 && !stageActive.has(variant.stage)) return false;
      if (needle === '') return true;
      return [variant.code, variant.name, variant.template].some((field) => field.toLowerCase().includes(needle));
    });
  }, [payload.variants, search, stageActive]);

  if (payload.variants.length === 0) {
    return (
      <EmptyState
        icon={<LayoutGrid aria-hidden="true" />}
        title="No variants yet"
        description="Ask your assistant to save a template."
      />
    );
  }

  const byStage = new Map<VariantStage, VariantPayload[]>();
  for (const variant of filtered) {
    const list = byStage.get(variant.stage) ?? [];
    list.push(variant);
    byStage.set(variant.stage, list);
  }

  const groups: FilterGroup[] = [
    {
      key: 'stage',
      label: 'stage',
      active: stageActive,
      onToggle: toggleStage,
      options: [...stageCounts.entries()].map(([value, count]) => ({
        value,
        label: STAGE_LABELS[value as VariantStage] ?? value,
        count,
      })),
    },
  ];

  return (
    <div className="space-y-3">
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search variants…"
        groups={groups}
        matched={filtered.length}
        total={payload.variants.length}
        noun="variants"
        onClear={() => {
          setSearch('');
          clearStage();
        }}
      />
      {filtered.length === 0 ? (
        <p className="empty text-sm text-muted-foreground">No variants match.</p>
      ) : (
        STAGE_ORDER.filter((stage) => byStage.has(stage)).map((stage) => {
          const Icon = STAGE_ICONS[stage];
          const variants = byStage.get(stage) ?? [];
          return (
            <section key={stage} data-stage={stage}>
              <h2 className="mb-1.5 flex items-center gap-2 text-sm font-extrabold">
                <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                {STAGE_LABELS[stage]}
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {formatCount(variants.length)}
                </span>
              </h2>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {variants.map((variant) => (
                  <VariantCard key={variant.id} variant={variant} />
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}

function VariantCard({ variant }: { variant: VariantPayload }) {
  return (
    <Card data-variant={variant.id}>
      <CardContent className="space-y-2 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="truncate text-sm font-extrabold">
            <span data-variant-code={variant.code} className="mr-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{variant.code}</span>
            {variantLabel(variant.name)}
          </h3>
          <FileEdit className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </div>
        <p className="line-clamp-3 whitespace-pre-wrap rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground">
          {variant.template.trim() === '' ? 'No text.' : variant.template}
        </p>
        {variant.stats === null || variant.stats.sent === 0 ? null : (
          <dl className="grid grid-cols-4 gap-2 border-t pt-2 text-center text-xs">
            <Stat label="Sent" value={variant.stats.sent} format={formatCount} />
            <Stat label="Accepted" value={variant.stats.accepted} format={formatCount} />
            <Stat label="Accept rate" value={variant.stats.acceptRate} format={formatPercent} tone="text-mint-ink" />
            <Stat label="Reply rate" value={variant.stats.replyRate} format={formatPercent} tone="text-sky-ink" />
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

/** A zero is neutral: a 0% accept rate is not good news, so it never takes the positive colour. */
function Stat({ label, value, format, tone }: { label: string; value: number; format: (value: number) => string; tone?: string }) {
  return (
    <div>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={`font-semibold tabular-nums ${value === 0 ? 'text-ink-muted' : tone ?? ''}`}>{format(value)}</dd>
    </div>
  );
}
