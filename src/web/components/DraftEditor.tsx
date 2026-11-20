import { useRef } from 'react';
import type { DraftCheck } from '../../shared/api-contract';

export interface DraftEditorProps {
  draft: string;
  onChange: (text: string) => void;
  check: DraftCheck | null;
  /** Passed checks to show as green lines (the review step supplies the full list). */
  checks?: readonly string[];
  onWriteOwn: () => void;
  /** True while a review request is in flight. */
  readOnly?: boolean;
}

/** The draft as editable text, with the live count and one line per check. */
export default function DraftEditor({ draft, onChange, check, checks = [], onWriteOwn, readOnly = false }: DraftEditorProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const over = check !== null && check.charCount > check.limit;
  const empty = draft.trim() === '';
  // Nothing typed yet is not a mistake to flag: the empty-message line only appears once there is text.
  const problems = check === null ? [] : check.problems.filter((problem) => !(empty && problem.code === 'EMPTY'));
  return (
    <div className="space-y-2">
      <textarea
        ref={ref}
        aria-label="Message"
        value={draft}
        rows={empty ? 3 : 6}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-xl border border-line bg-surface p-3 text-base text-ink sm:text-sm"
      />
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className={over ? 'font-bold text-coral-ink' : 'text-ink'}>{check === null ? '' : `${check.charCount} / ${check.limit} characters`}</span>
        <button type="button" className="-my-2 inline-flex min-h-9 shrink-0 items-center py-2 font-bold text-violet-ink hover:underline pointer-coarse:min-h-11" onClick={() => { onWriteOwn(); ref.current?.focus(); }}>Clear and start over</button>
      </div>
      <ul className="space-y-0.5 text-xs">
        {problems.map((problem) => <li key={`${problem.code}-${problem.message}`} className="text-coral-ink">✕ {problem.message}</li>)}
        {check !== null && check.ok ? checks.map((line) => <li key={line} className="text-mint-ink">✓ {line}</li>) : null}
      </ul>
    </div>
  );
}
