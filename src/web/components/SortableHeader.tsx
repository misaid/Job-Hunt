import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { TableHead } from '@/components/ui/table';

export type SortDirection = 'asc' | 'desc';

export interface SortHeaderProps {
  label: string;
  active: boolean;
  direction: SortDirection;
  onClick: () => void;
  className?: string;
  align?: 'left' | 'right';
}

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
        className="inline-flex cursor-pointer items-center gap-1 rounded font-medium pointer-coarse:min-h-11"
      >
        {/* The cell's first-letter rule does not reach into a button, so the label carries its own. */}
        <span className="inline-block first-letter:uppercase">{label}</span>
        <Icon className={`h-3 w-3 ${active ? '' : 'opacity-40'}`} aria-hidden="true" />
      </button>
    </TableHead>
  );
}
