import { memo, type ReactNode } from 'react';

/**
 * Only inline emphasis is styled, so a preview cannot nest a link (or a checkbox) inside the row's button, fetch an image, or
 * turn a table or code block into a second line. Kept out of Markdown.tsx on purpose: that module is lazy, the list is on every tab.
 */
const INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|~~[^~\n]+~~|`[^`\n]+`)/g;

function format(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0;
    if (start > at) out.push(text.slice(at, start));
    const token = match[0];
    const key = `${start}:${token}`;
    if (token.startsWith('**') || token.startsWith('__')) out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('~~')) out.push(<del key={key}>{token.slice(2, -2)}</del>);
    else if (token.startsWith('`')) out.push(<code key={key}>{token.slice(1, -1)}</code>);
    else out.push(<em key={key}>{token.slice(1, -1)}</em>);
    at = start + token.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const InlineMarkdown = memo(function InlineMarkdown({ text }: { text: string }): ReactNode {
  return <span className="md md-inline">{format(text)}</span>;
});

export { InlineMarkdown };
