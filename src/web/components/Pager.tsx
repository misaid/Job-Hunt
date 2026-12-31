import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatCount } from '@/lib/format';

export const PAGE_GROUP = 'inline-flex items-center gap-0.5 rounded-xl bg-surface-2 p-0.5 shadow-[inset_0_0_0_1px_var(--jh-line)]';
export const PAGE_BTN = 'h-7 rounded-lg px-2.5 font-medium text-ink hover:bg-surface disabled:opacity-40 disabled:hover:bg-transparent pointer-coarse:h-11 pointer-coarse:px-4';

export function pageItems(current: number, count: number): (number | 'gap')[] {
  const wanted = new Set([0, count - 1, current - 1, current, current + 1]);
  const pages = [...wanted].filter((n) => n >= 0 && n < count).sort((a, b) => a - b);
  const items: (number | 'gap')[] = [];
  pages.forEach((n, i) => {
    const before = pages[i - 1];
    if (before !== undefined && n - before > 1) items.push(n - before === 2 ? n - 1 : 'gap');
    items.push(n);
  });
  return items;
}

/**
 * Pages `rows`. A new `resetKey` (a search, filter or sort) goes back to page 1, and a newly selected row
 * (given by its index, or -1) brings its page on screen.
 */
export function usePaged<T>(rows: readonly T[], size: number, resetKey: string, selected: { id: string | null; index: number } = { id: null, index: -1 }) {
  const [state, setState] = useState<{ key: string; page: number; followed: string | null }>({ key: resetKey, page: 0, followed: null });
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  let next = state.key === resetKey ? state : { ...state, key: resetKey, page: 0 };
  if (selected.id !== next.followed && (selected.id === null || selected.index >= 0)) {
    next = { ...next, followed: selected.id, page: selected.id === null ? next.page : Math.floor(selected.index / size) };
  }
  if (next !== state) setState(next);
  const page = Math.min(next.page, pageCount - 1);
  return {
    page,
    pageCount,
    visible: rows.slice(page * size, (page + 1) * size),
    setPage: (to: number): void => setState({ ...next, page: to }),
  };
}

interface PagerProps {
  label: string;
  page: number;
  size: number;
  total: number;
  onPage: (next: number) => void;
}

const range = ({ page, size, total }: PagerProps): string => `${formatCount(page * size + 1)}–${formatCount(Math.min(total, (page + 1) * size))} of ${formatCount(total)}`;

/** Range, Previous, page numbers and Next, under a table. Nothing when one page holds everything. */
export function Pager(props: PagerProps) {
  const { label, page, size, total, onPage } = props;
  const pageCount = Math.ceil(total / size);
  if (pageCount <= 1) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-3 pt-3 text-xs text-ink-muted">
      <span role="status" className="tabular-nums">{range(props)}</span>
      <div className={PAGE_GROUP}>
        <button type="button" data-prev-page disabled={page === 0} className={PAGE_BTN} onClick={() => onPage(page - 1)}>Previous</button>
        {pageItems(page, pageCount).map((item, i) => item === 'gap'
          ? <span key={`gap-${i}`} aria-hidden="true" className="px-1 max-sm:hidden">…</span>
          : (
            <button
              key={item}
              type="button"
              aria-label={`Page ${item + 1}`}
              aria-current={item === page ? 'page' : undefined}
              className={`h-7 min-w-7 rounded-lg px-2 font-medium tabular-nums max-sm:hidden pointer-coarse:h-11 pointer-coarse:min-w-11 ${item === page ? 'bg-primary text-primary-foreground' : 'text-ink hover:bg-surface'}`}
              onClick={() => onPage(item)}
            >
              {item + 1}
            </button>
          ))}
        <button type="button" data-next-page disabled={page >= pageCount - 1} className={PAGE_BTN} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </nav>
  );
}

/** The narrow form, pinned under a workspace list. */
export function ListPager(props: PagerProps) {
  const { label, page, size, total, onPage } = props;
  const pageCount = Math.ceil(total / size);
  if (pageCount <= 1) return null;
  const step = 'inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink hover:bg-surface-2 disabled:opacity-40 disabled:hover:bg-transparent pointer-coarse:h-11 pointer-coarse:w-11';
  return (
    <nav aria-label={label} className="ws-pager">
      <button type="button" aria-label="Previous page" disabled={page === 0} className={step} onClick={() => onPage(page - 1)}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
      <span role="status" className="tabular-nums">{range(props)}</span>
      <button type="button" aria-label="Next page" disabled={page >= pageCount - 1} className={step} onClick={() => onPage(page + 1)}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
    </nav>
  );
}
