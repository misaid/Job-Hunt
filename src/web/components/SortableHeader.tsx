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

/** A column header that sorts its own table — ascending first, then
 * descending on a second press on the same column. The label is a real button,
 * so the keyboard reaches it, and the header cell carries aria-sort. Always
 * shows an icon (a neutral ⇅ before it's the active column, then ↑/↓) so it
 * reads as sortable without having to press it first to find out. The icon always trails the label,
 * whatever the alignment: a right-aligned column pushes the whole button right, not the icon left. */
export function SortHeader({ label, active, direction, onClick, className, align = 'left' }: SortHeaderProps) {
  const Icon = active ? (direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <TableHead
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`h-8 px-2 text-xs select-none ${align === 'right' ? 'text-right' : ''} ${className ?? ''}`}
    >
      <button
        type="button"
        onClick={onClick}
        className="inline-flex cursor-pointer items-center gap-1 rounded font-bold pointer-coarse:min-h-11"
      >
        {/* The cell's first-letter rule does not reach into a button, so the label carries its own. */}
        <span className="inline-block first-letter:uppercase">{label}</span>
        <Icon
          className={`h-3 w-3 ${active ? '' : 'opacity-40 max-md:hidden'}`}
          aria-hidden="true"
        />
      </button>
    </TableHead>
  );
}
