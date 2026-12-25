import type { ReactNode } from 'react';
import { AlertCircle, Archive, Award, Building2, Check, Megaphone, MessageSquareReply, Moon, Phone, Send, StickyNote, Undo2, UserCheck, UserPlus, X, FileEdit } from 'lucide-react';
import type { ActivityChip, ChipGlyph, ChipTone } from '@/lib/activity';
import { cn } from '@/lib/utils';

const TONE: Record<ChipTone, string> = {
  mint: 'bg-mint-soft text-mint-ink',
  accent: 'bg-accent text-accent-foreground',
  sky: 'bg-sky-soft text-sky-ink',
  sun: 'bg-sun-soft text-sun-ink',
  coral: 'bg-coral-soft text-coral-ink',
  mute: 'bg-surface-2 text-ink-muted',
};

const GLYPH: Record<ChipGlyph, ReactNode> = {
  megaphone: <Megaphone />, check: <Check strokeWidth={3} />, phone: <Phone />, building: <Building2 />, award: <Award />, x: <X strokeWidth={3} />, archive: <Archive />,
  'user-plus': <UserPlus />, 'user-check': <UserCheck />, send: <Send />, edit: <FileEdit />, reply: <MessageSquareReply />, undo: <Undo2 />, note: <StickyNote />, moon: <Moon />, alert: <AlertCircle />,
};

export function ToolChip({ chip }: { chip: ActivityChip }) {
  return (
    <li
      title={chip.title}
      data-chip-tone={chip.tone}
      className={cn('inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full py-1 pl-2 pr-2.5 text-xs font-semibold', TONE[chip.tone])}
    >
      <span aria-hidden="true" className="flex h-3 w-3 shrink-0 items-center justify-center [&>svg]:h-3 [&>svg]:w-3">{GLYPH[chip.glyph]}</span>
      <span className="truncate">{chip.label}</span>
    </li>
  );
}

export function ToolChipRow({ label, summary, chips, earlier = 0, className }: { label: string; summary: string; chips: readonly ActivityChip[]; earlier?: number; className?: string }) {
  if (chips.length === 0) return null;
  return (
    <section aria-label={label} data-chip-row className={className}>
      <p className="mb-1.5 text-xs font-medium text-ink-muted">{summary}</p>
      <ul className="flex flex-wrap gap-1.5">
        {earlier > 0 ? <li className="inline-flex items-center rounded-full px-2 py-1 text-xs font-medium text-ink-muted">+{earlier} earlier</li> : null}
        {chips.map((chip) => <ToolChip key={chip.key} chip={chip} />)}
      </ul>
    </section>
  );
}
