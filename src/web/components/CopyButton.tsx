import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Copies text to the clipboard; the icon turns to a check and the label to "Copied" for a moment. */
export function CopyButton({ text, label = 'Copy', className, showText = false }: { text: string; label?: string; className?: string; showText?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    setCopied(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { timer.current = null; setCopied(false); }, 1600);
  };
  return (
    <button
      type="button"
      aria-label={copied ? 'Copied' : label}
      title={copied ? 'Copied' : label}
      onClick={() => { void copy(); }}
      className={cn('chat-icon-btn inline-flex h-7 items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold text-ink-muted outline-none focus-visible:ring-2 focus-visible:ring-violet-ink pointer-coarse:h-10 pointer-coarse:min-w-10', className)}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-mint-ink" strokeWidth={2.5} aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      {showText ? <span aria-hidden="true">{copied ? 'Copied' : 'Copy'}</span> : null}
    </button>
  );
}
