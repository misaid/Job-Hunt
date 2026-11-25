// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SidePane } from '@/views/Outreach';
import type { PersonDetailPayload } from '../../src/shared/api-contract';

const detail = (over: Partial<PersonDetailPayload> = {}): PersonDetailPayload => ({
  person: { id: 'p1', name: 'Dana Reed' },
  scoreBreakdown: { functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 15, mutualBonus: 0, unknownTitlePenalty: 0, total: 73 },
  notes: null,
  campaigns: [{ campaignId: 'c1', company: 'Acme', roleTitle: 'Staff Engineer', status: 'connected', score: 73, variant: null }],
  thread: null,
  interactions: [],
  ...over,
} as unknown as PersonDetailPayload);

afterEach(cleanup);

describe('Outreach SidePane', () => {
  it('shows one fit line by default and keeps the breakdown and campaigns hidden', () => {
    render(<SidePane detail={detail()} />);
    expect(screen.getByText('Fit 73')).toBeTruthy();
    const toggle = screen.getByRole('button', { name: /Details/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Role fit')).toBeNull();
    expect(screen.queryByText('Persona')).toBeNull();
    expect(screen.queryByText('Degree')).toBeNull();
    expect(screen.queryByText('Mutual')).toBeNull();
    expect(screen.queryByText('Campaigns')).toBeNull();
    expect(screen.queryByText(/Acme/)).toBeNull();
    expect(screen.queryByText('Why this person')).toBeNull();
  });

  it('reveals the breakdown and campaigns after the toggle, and hides them again', async () => {
    const user = userEvent.setup();
    render(<SidePane detail={detail()} />);
    const toggle = screen.getByRole('button', { name: /Details/ });
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    for (const label of ['Role fit', 'Persona', 'Degree', 'Mutual', 'Campaigns']) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText(/Acme · Staff Engineer/)).toBeTruthy();
    await user.click(toggle);
    expect(screen.queryByText('Role fit')).toBeNull();
  });

  it('can be opened from the keyboard', async () => {
    const user = userEvent.setup();
    render(<SidePane detail={detail()} />);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Details/ }));
    await user.keyboard('{Enter}');
    expect(screen.getByText('Role fit')).toBeTruthy();
  });

  it('keeps the note visible, clamped to two lines', () => {
    render(<SidePane detail={detail({ notes: 'Met at a conference in May.' })} />);
    const note = screen.getByText('Met at a conference in May.');
    expect(note.className).toContain('line-clamp-2');
    expect(screen.queryByText('Role fit')).toBeNull();
  });

  it('says there is no score compactly, with no details toggle needed for the bars', () => {
    render(<SidePane detail={detail({ scoreBreakdown: null })} />);
    expect(screen.getByText('No score.')).toBeTruthy();
    expect(screen.queryByText(/^Fit /)).toBeNull();
    expect(screen.queryByText('Role fit')).toBeNull();
  });

  it('lists none when there are no campaigns once opened', async () => {
    const user = userEvent.setup();
    render(<SidePane detail={detail({ campaigns: [] })} />);
    await user.click(screen.getByRole('button', { name: /Details/ }));
    expect(screen.getByText('None.')).toBeTruthy();
  });
});
