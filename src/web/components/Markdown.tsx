import { memo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CopyButton } from '@/components/CopyButton';
import { cn } from '@/lib/utils';

/**
 * Chat answers as Markdown (react-markdown with remark-gfm: tables, task lists, strikethrough, autolinks). Loaded lazily
 * (see ChatMarkdown in ChatThread), so only the Chat tab and the buddy pay for it.
 *
 * Safe by default: raw HTML in the text is dropped (no rehype-raw), only http, https and mailto links survive, links open
 * in a new tab without an opener, and images are never fetched: a picture becomes a link to it (or its alt text), so an
 * answer cannot make the dashboard call another host. No dangerouslySetInnerHTML anywhere.
 */

const SAFE_URL = /^(https?:|mailto:)/i;

/** Keeps http, https and mailto URLs; anything else (javascript:, data:, relative paths) becomes empty and renders as text. */
export function safeUrl(url: string): string {
  return SAFE_URL.test(url.trim()) ? url : '';
}

interface HastNode { type: string; value?: string; children?: HastNode[] }

/** The plain text under a node, for a code block's copy button. */
function textOf(node: HastNode | undefined): string {
  if (node === undefined) return '';
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(textOf).join('');
}

const components: Components = {
  a: ({ href, children }) => (href === undefined || href === ''
    ? <span>{children}</span>
    : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>),
  img: ({ src, alt }) => {
    const label = alt === undefined || alt === '' ? 'Image' : alt;
    return typeof src === 'string' && src !== '' ? <a href={src} target="_blank" rel="noopener noreferrer">{`${label} (image)`}</a> : <span>{label}</span>;
  },
  pre: ({ node, children }) => (
    <div className="md-pre">
      <pre>{children}</pre>
      <CopyButton text={textOf(node as HastNode | undefined).replace(/\n$/, '')} label="Copy code" className="md-pre-copy" />
    </div>
  ),
  table: ({ children }) => <div className="md-table" tabIndex={0}><table>{children}</table></div>,
};

function MarkdownImpl({ text, compact = false, className }: { text: string; compact?: boolean; className?: string }): ReactNode {
  return (
    <div className={cn('md', compact && 'md-compact', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={safeUrl} components={components}>{text}</ReactMarkdown>
    </div>
  );
}

/** Memoized on the text: a finished answer is parsed once, not again on every streamed token of the live one. */
const Markdown = memo(MarkdownImpl);
export default Markdown;
