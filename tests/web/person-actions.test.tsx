// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToStaticMarkup } from 'react-dom/server';
import PersonDetail, { type PersonActions } from '@/views/PersonDetail';
import { READONLY_TEXT } from '@/lib/compose';
import type { PersonDetailPayload } from '../../src/shared/api-contract';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const base: PersonDetailPayload = {
  person: {
    id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
    profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'connected',
    location: null, score: 61, status: 'connected', campaignId: null, campaignRole: null, campaignCompany: null, mediaKey: null,
    discoveredAt: '2026-09-01T00:00:00.000Z',
  },
  scoreBreakdown: null,
  notes: 'Met at a conference in May.',
  campaigns: [],
  thread: null,
  interactions: [],
};
const withPerson = (relationship: string, status: string | null): PersonDetailPayload => ({ ...base, person: { ...base.person, relationship, status } });
const requested: PersonDetailPayload = withPerson('pending', 'requested');

function makeActions(over: Partial<PersonActions> = {}): PersonActions {
  return {
    readonly: false,
    busy: null,
    onCheckReplies: vi.fn(),
    onCheckAccepted: vi.fn(),
    onSyncConversation: vi.fn(),
    onSnooze: vi.fn(),
    onSaveNote: vi.fn(async () => {}),
    ...over,
  };
}

function view(payload: PersonDetailPayload, actions?: PersonActions) {
  return render(<PersonDetail payload={payload} onBack={() => {}} onOpenCampaign={() => {}} now={NOW} {...(actions === undefined ? {} : { actions })} />);
}

afterEach(cleanup);

describe('PersonDetail actions', () => {
  it('shows Check replies for a connected person and not Check if accepted', () => {
    view(base, makeActions());
    expect(screen.getByRole('button', { name: 'Check replies' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check if accepted' })).toBeNull();
  });

  it('shows Check if accepted for a requested person and not Check replies', () => {
    view(requested, makeActions());
    expect(screen.getByRole('button', { name: 'Check if accepted' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check replies' })).toBeNull();
  });

  it('shows Check if accepted for status unknown and not connected', () => {
    view(withPerson('pending', 'unknown'), makeActions());
    expect(screen.getByRole('button', { name: 'Check if accepted' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check replies' })).toBeNull();
  });

  it('shows Check if accepted for relationship none with status requested', () => {
    view(withPerson('none', 'requested'), makeActions());
    expect(screen.getByRole('button', { name: 'Check if accepted' })).toBeTruthy();
  });

  it.each(['new', 'skipped', null])('shows no check for a not-connected person with status %s', (status) => {
    view(withPerson('pending', status), makeActions());
    expect(screen.queryByRole('button', { name: 'Check if accepted' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check replies' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Tomorrow' })).toBeTruthy();
  });

  it('shows only Check replies for a connected person whose status is still requested', () => {
    view(withPerson('connected', 'requested'), makeActions());
    expect(screen.getByRole('button', { name: 'Check replies' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check if accepted' })).toBeNull();
  });

  it('both are disabled with the READONLY_TEXT title when readonly', () => {
    const actions = makeActions({ readonly: true });
    const first = view(base, actions);
    const replies = screen.getByRole('button', { name: 'Check replies' }) as HTMLButtonElement;
    expect(replies.disabled).toBe(true);
    expect(replies.title).toBe(READONLY_TEXT);
    first.unmount();
    view(requested, actions);
    const accepted = screen.getByRole('button', { name: 'Check if accepted' }) as HTMLButtonElement;
    expect(accepted.disabled).toBe(true);
    expect(accepted.title).toBe(READONLY_TEXT);
  });

  it('PersonDetail with readonly true disables the check buttons but not Snooze or Edit note', () => {
    view(base, makeActions({ readonly: true }));
    expect((screen.getByRole('button', { name: 'Check replies' }) as HTMLButtonElement).disabled).toBe(true);
    for (const name of ['Tomorrow', 'In 3 days', 'Next week', 'Edit note']) {
      const button = screen.getByRole('button', { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      expect(button.title).toBe('');
    }
  });

  it('with readonly true the note Save stays enabled', async () => {
    const user = userEvent.setup();
    view(base, makeActions({ readonly: true }));
    await user.click(screen.getByRole('button', { name: 'Edit note' }));
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows Checking… and disables the buttons while busy', () => {
    view(base, makeActions({ busy: 'replies' }));
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeTruthy();
    for (const name of ['Tomorrow', 'In 3 days', 'Next week', 'Edit note']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('a running check has aria-busy="true", is disabled and reads "Checking…"', () => {
    const first = view(requested, makeActions({ busy: 'accepted' }));
    const running = screen.getByRole('button', { name: 'Checking…' }) as HTMLButtonElement;
    expect(running.getAttribute('aria-busy')).toBe('true');
    expect(running.disabled).toBe(true);
    expect(running.querySelector('svg')).toBeNull();
    first.unmount();
    view(base, makeActions());
    expect(screen.getByRole('button', { name: 'Check replies' }).getAttribute('aria-busy')).toBeNull();
  });

  it('snooze buttons call onSnooze with 1, 3 and 7', async () => {
    const user = userEvent.setup();
    const actions = makeActions();
    view(base, actions);
    await user.click(screen.getByRole('button', { name: 'Tomorrow' }));
    await user.click(screen.getByRole('button', { name: 'In 3 days' }));
    await user.click(screen.getByRole('button', { name: 'Next week' }));
    expect((actions.onSnooze as ReturnType<typeof vi.fn>).mock.calls).toEqual([[1], [3], [7]]);
  });

  it('the check buttons call their callbacks', async () => {
    const user = userEvent.setup();
    const actions = makeActions();
    const first = view(base, actions);
    await user.click(screen.getByRole('button', { name: 'Check replies' }));
    expect(actions.onCheckReplies).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Sync with LinkedIn' }));
    expect(actions.onSyncConversation).toHaveBeenCalledTimes(1);
    first.unmount();
    view(requested, actions);
    await user.click(screen.getByRole('button', { name: 'Check if accepted' }));
    expect(actions.onCheckAccepted).toHaveBeenCalledTimes(1);
  });

  it('Save note calls onSaveNote with the text', async () => {
    const user = userEvent.setup();
    const actions = makeActions();
    view(base, actions);
    await user.click(screen.getByRole('button', { name: 'Edit note' }));
    const box = screen.getByRole('textbox', { name: 'Note' }) as HTMLTextAreaElement;
    expect(box.value).toBe('Met at a conference in May.');
    await user.clear(box);
    await user.type(box, 'Prefers email');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(actions.onSaveNote).toHaveBeenCalledWith('Prefers email');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull());
  });

  it('keeps the editor open when the save fails', async () => {
    const user = userEvent.setup();
    const actions = makeActions({ onSaveNote: vi.fn(async () => { throw new Error('nope'); }) });
    view(base, actions);
    await user.click(screen.getByRole('button', { name: 'Edit note' }));
    await user.type(screen.getByRole('textbox', { name: 'Note' }), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(actions.onSaveNote).toHaveBeenCalled());
    expect((screen.getByRole('textbox', { name: 'Note' }) as HTMLTextAreaElement).value).toBe('Met at a conference in May.!');
  });

  it('the note editor is inline with Save and Cancel and Cancel restores the saved note', async () => {
    const user = userEvent.setup();
    const actions = makeActions();
    view(base, actions);
    expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit note' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Note' }), ' extra words');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull();
    expect(actions.onSaveNote).not.toHaveBeenCalled();
    expect(screen.getByText('Met at a conference in May.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Edit note' }));
    expect((screen.getByRole('textbox', { name: 'Note' }) as HTMLTextAreaElement).value).toBe('Met at a conference in May.');
  });

  it('shows the saving state on Save while the note is busy', async () => {
    const user = userEvent.setup();
    const { rerender } = view(base, makeActions());
    await user.click(screen.getByRole('button', { name: 'Edit note' }));
    rerender(<PersonDetail payload={base} onBack={() => {}} onOpenCampaign={() => {}} now={NOW} actions={makeActions({ busy: 'note' })} />);
    const save = screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(save.getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('textbox', { name: 'Note' }) as HTMLTextAreaElement).value).toBe('Met at a conference in May.');
  });

  it('renders unchanged when actions is omitted', () => {
    const html = renderToStaticMarkup(<PersonDetail payload={base} onBack={() => {}} onOpenCampaign={() => {}} now={NOW} />);
    expect(html).not.toContain('Check replies');
    expect(html).not.toContain('Check if accepted');
    expect(html).not.toContain('Edit note');
    expect(html).not.toContain('Tomorrow');
    expect(html).toContain('Met at a conference in May.');
    expect(html).toContain('All people');
  });
});
