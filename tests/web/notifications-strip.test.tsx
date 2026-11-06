import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NotificationsStripView, unreadRows } from '@/components/NotificationsStrip';
import type { NotificationsPayload } from '../../src/shared/api-contract';

const NOW = new Date('2026-11-04T12:00:00.000Z');
const row = (id: string, extra: Record<string, string> = {}) => ({ id, message: `Review ${id}`, createdAt: '2026-11-04T10:00:00.000Z', ...extra });

describe('NotificationsStrip', () => {
  it('lists unread notifications with a Dismiss button each', () => {
    const html = renderToStaticMarkup(<NotificationsStripView rows={[row('a'), row('b')]} onDismiss={() => undefined} now={NOW} />);
    expect(html).toContain('Review needed');
    expect(html).toContain('Review a');
    expect(html).toContain('Review b');
    expect(html.match(/Dismiss/g)).toHaveLength(2);
  });

  it('renders nothing when there is nothing to review', () => {
    expect(renderToStaticMarkup(<NotificationsStripView rows={[]} onDismiss={() => undefined} now={NOW} />)).toBe('');
  });

  it('keeps only unread, undismissed rows from the payload', () => {
    const payload: NotificationsPayload = {
      notifications: [row('a'), row('b', { readAt: 'x' }), row('c', { dismissedAt: 'y' })],
      counts: { unread: 1, total: 3 },
    };
    expect(unreadRows(payload).map((n) => n.id)).toEqual(['a']);
    expect(unreadRows(null)).toEqual([]);
  });
});
