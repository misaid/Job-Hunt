import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { TableHead } from '@/components/ui/table';

export type SortDirection = 'asc' | 'desc';

export interface SortHeaderProps {
  label: string;
  /** Whether this column is the one currently driving the sort. */
  active: boolean;
  /** Ignored when `active` is false. */
  direction: SortDirection;
  onClick: () => void;
  className?: string;
  align?: 'left' | 'right';
}

/** A column header that sorts its own table on click — ascending first, then
 * descending on a second click on the same column. Always shows an icon (a
 * neutral ⇅ before it's the active column, then ↑/↓) so it reads as
 * clickable without having to click it first to find out. */
export function SortHeader({ label, active, direction, onClick, className, align = 'left' }: SortHeaderProps) {
  const Icon = active ? (direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <TableHead
      className={`h-8 cursor-pointer px-2 text-xs select-none ${align === 'right' ? 'text-right' : ''} ${className ?? ''}`}
      title={`Sort by ${label}${active ? ` (${direction === 'asc' ? 'ascending' : 'descending'}, click to reverse)` : ''}`}
      onClick={onClick}
    >
      <span className={`inline-flex items-center gap-1 ${align === 'right' ? 'flex-row-reverse' : ''}`}>
        {label}
        <Icon className={`h-3 w-3 ${active ? '' : 'opacity-40'}`} aria-hidden="true" />
      </span>
    </TableHead>
  );
}
