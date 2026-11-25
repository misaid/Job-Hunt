// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach from '@/views/Outreach';
import type { SummaryPayload, VariantDraftResult, VariantPayload } from '../../src/shared/api-contract';

const entry = (rung: string, personId: string, title: string) => ({ rung, personId, campaignId: 'c1', title, subtitle: 'Acme · Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 });
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 3, accepted: 2, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [
    { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'r1', 'Rae Fox')] },
    { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'a1', 'Dana Reed'), entry('accepted_not_messaged', 'a2', 'Bo Low')] },
  ] },
} as unknown as SummaryPayload;

const variants: VariantPayload[] = [
  { id: 'var_m1', code: 'M1', name: 'Direct ask', stage: 'first_message', template: 'Hi [Name], I saw the role at [Company].', stats: null },
  { id: 'var_m2', code: 'M2', name: 'Mutual friend', stage: 'first_message', template: 'Hi [Name], [Mutual Friend] suggested I write.', stats: null },
  { id: 'var_m3', code: 'M3', name: 'Advice first', stage: 'first_message', template: 'Hi [Name], could I ask your advice?', stats: null },
];
const result = (variantId: string, text: string, unfilled: string[] = []): VariantDraftResult => ({
  text, variantId, code: variantId.replace('var_', '').toUpperCase(), unfilled,
  check: { ok: unfilled.length === 0, problems: unfilled.length === 0 ? [] : [{ code: 'FORBIDDEN_CHARACTERS', message: 'The message contains [ or ]' }], charCount: text.length, limit: 1900 },
});

let calls: string[];
let posts: { url: string; body: unknown }[];
let variantAnswers: Record<string, () => Promise<VariantDraftResult>>;
let readOnly: boolean;
let savedInteractions: unknown[];
let clearFails: boolean;

beforeEach(() => {
  calls = [];
  posts = [];
  readOnly = false;
  savedInteractions = [];
  clearFails = false;
  variantAnswers = {
    var_m1: async () => result('var_m1', 'Hi Dana, I saw the role at Acme.'),
    var_m2: async () => result('var_m2', 'Hi Dana, [Mutual Friend] suggested I write.', ['[Mutual Friend]']),
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (method === 'POST') posts.push({ url, body: JSON.parse(String(init?.body)) });
    if (method === 'GET' && url === '/api/variants') return ok({ variants });
    if (method === 'GET' && url.startsWith('/api/person/')) return ok({ person: { id: 'x', name: 'x' }, scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: savedInteractions });
    if (url === '/api/today/clear') {
      if (clearFails) return new Response(JSON.stringify({ error: 'could not clear' }), { status: 500 });
      savedInteractions.push({ type: 'draft_cleared', at: '2026-10-20T11:00:00.000Z' });
      return ok({ cleared: 1 });
    }
    if (url.endsWith('/personalize')) return ok(result('var_m1', 'Hi Dana, Claude wrote this for you.'));
    if (url.endsWith('/variant-draft') && readOnly) return new Response(JSON.stringify({ error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' }), { status: 503 });
    if (url.endsWith('/variant-draft')) return ok(await variantAnswers[(JSON.parse(String(init?.body)) as { variantId: string }).variantId]!());
    if (url.endsWith('/draft-check')) {
      const text = (JSON.parse(String(init?.body)) as { text: string }).text;
      const bad = /[[\]]/.test(text);
      const problems = bad ? [{ code: 'FORBIDDEN_CHARACTERS', message: 'The message contains [ or ]' }] : text === '' ? [{ code: 'EMPTY', message: 'The message is empty' }] : [];
      return ok({ ok: problems.length === 0, problems, charCount: text.length, limit: 1900 });
    }
    if (url.endsWith('/review')) {
      const body = JSON.parse(String(init?.body)) as { text: string };
      return ok({ approvalId: 'apr_1', text: body.text, textHash: 'h', recipient: { personId: 'a1', name: 'Dana Reed', profileUrl: 'https://www.linkedin.com/in/dana', mediaKey: null }, checks: [] });
    }
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const reviewBody = () => posts.find((post) => post.url.endsWith('/review'))?.body;
const reviewButton = () => screen.findByRole('button', { name: 'Review and send' }) as Promise<HTMLButtonElement>;

describe('Outreach say-hi picker', () => {
  it('shows the picker for an accepted_not_messaged person with no draft', async () => {
    render(<Outreach payload={payload} initialPersonId="a1" />);
    expect(await screen.findByRole('radiogroup')).toBeTruthy();
    expect(screen.getAllByRole('radio').length).toBe(3);
  });

  it('shows the picker for a person under Already connected', async () => {
    // The fixture accepts carry no acceptedAt, so they sit under Already connected.
    render(<Outreach payload={payload} initialPersonId="a1" />);
    expect(screen.getByText('Already connected')).toBeTruthy();
    expect(await screen.findByRole('radiogroup')).toBeTruthy();
  });

  it('does not show it for a replied person', async () => {
    render(<Outreach payload={payload} initialPersonId="r1" />);
    await screen.findByRole('heading', { level: 2, name: 'Rae Fox' });
    await screen.findByRole('button', { name: 'Read thread and draft' });
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(calls).not.toContain('GET /api/variants');
  });

  describe('over a saved draft', () => {
    beforeEach(() => {
      savedInteractions = [{ type: 'message_prepared', at: '2026-10-20T10:00:00.000Z', draftText: 'Old saved draft.', text: 'Old saved draft.' }];
    });

    it('shows the picker over a saved draft the owner has not touched', async () => {
      render(<Outreach payload={payload} initialPersonId="a1" />);
      expect(await screen.findByRole('radiogroup')).toBeTruthy();
      await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old saved draft.'));
    });

    it('picking a variant replaces the saved draft text', async () => {
      const user = userEvent.setup();
      render(<Outreach payload={payload} initialPersonId="a1" />);
      await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old saved draft.'));
      await user.click(await screen.findByRole('radio', { name: /M1/ }));
      await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme.'));
    });

    it('Undo after picking over a saved draft keeps the picker and restores the saved text', async () => {
      const user = userEvent.setup();
      render(<Outreach payload={payload} initialPersonId="a1" />);
      await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old saved draft.'));
      await user.click(await screen.findByRole('radio', { name: /M1/ }));
      await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme.'));
      expect(await screen.findByText('Replaced your text with M1')).toBeTruthy();
      // A plain click: Sonner's swipe handler calls setPointerCapture, which jsdom lacks.
      act(() => { screen.getByRole('button', { name: 'Undo' }).click(); });
      await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old saved draft.'));
      expect(screen.getByRole('radiogroup')).toBeTruthy();
      expect(screen.getByRole('radio', { name: /M1/ }).getAttribute('aria-checked')).toBe('false');
    });

    it('hides the picker once the owner types over a saved draft', async () => {
      const user = userEvent.setup();
      render(<Outreach payload={payload} initialPersonId="a1" />);
      await screen.findByRole('radiogroup');
      const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
      await waitFor(() => expect(box.value).toBe('Old saved draft.'));
      await user.type(box, ' Plus mine.');
      await waitFor(() => expect(screen.queryByRole('radiogroup')).toBeNull());
      expect(box.value).toBe('Old saved draft. Plus mine.');
    });
  });

  it('picking M1 posts /variant-draft and fills the editor with the returned text', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
    expect(box.value).toBe('Hi Dana, I saw the role at Acme.');
    expect(posts.find((post) => post.url.endsWith('/variant-draft'))).toEqual({ url: '/api/person/a1/variant-draft', body: { variantId: 'var_m1', campaignId: 'c1' } });
    expect(screen.getByRole('radio', { name: /M1/ }).getAttribute('aria-checked')).toBe('true');
    expect(await screen.findByRole('button', { name: /Personalize/ })).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Filled from M1')).toBeTruthy());
  });

  it('a late answer does not overwrite text the owner typed meanwhile', async () => {
    const user = userEvent.setup();
    let release: (value: VariantDraftResult) => void = () => undefined;
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
    variantAnswers.var_m2 = () => new Promise<VariantDraftResult>((resolve) => { release = resolve; });
    await user.click(screen.getByRole('radio', { name: /M2/ }));
    await waitFor(() => expect(posts.filter((post) => post.url.endsWith('/variant-draft')).length).toBe(2));
    await user.type(box, ' Typed by me.');
    release(result('var_m2', 'Hi Dana, [Mutual Friend] suggested I write.', ['[Mutual Friend]']));
    expect(await screen.findByText('Your edits were kept')).toBeTruthy();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme. Typed by me.');
  });

  it('an unfilled token keeps Review and send disabled and says which token', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M2/ }));
    expect(await screen.findByText('Fill in [Mutual Friend] before sending')).toBeTruthy();
    expect((await reviewButton()).disabled).toBe(true);
  });

  it('Review posts { text, variantId }', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Hi Dana, I saw the role at Acme.', variantId: 'var_m1' }));
  });

  it('Write my own clears the variant so Review posts only { text }', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await screen.findByRole('textbox');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await user.type(screen.getByRole('textbox'), 'Hello Dana, my own words.');
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Hello Dana, my own words.' }));
  });

  it('editing the text keeps the variantId', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    const box = await screen.findByRole('textbox');
    await user.type(box, ' Thanks!');
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Hi Dana, I saw the role at Acme. Thanks!', variantId: 'var_m1' }));
  });

  it('keeps the pick when you move to someone else and back', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await screen.findByRole('textbox');
    await user.click(screen.getByRole('button', { name: /Bo Low/ }));
    await screen.findByRole('heading', { level: 2, name: 'Bo Low' });
    await user.click(screen.getByRole('button', { name: /Dana Reed/ }));
    await screen.findByRole('heading', { level: 2, name: 'Dana Reed' });
    expect((await screen.findByRole('radio', { name: /M1/ })).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme.');
  });

  it('Personalize posts the picked variant and puts Claude\'s text in the editor', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await screen.findByRole('textbox');
    await user.click(await screen.findByRole('button', { name: /Personalize/ }));
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, Claude wrote this for you.'));
    expect(posts.find((post) => post.url.endsWith('/personalize'))?.body).toEqual({ variantId: 'var_m1', campaignId: 'c1', text: 'Hi Dana, I saw the role at Acme.' });
  });

  it('a view-only dashboard says so, turns the cards off and keeps no pick', async () => {
    const user = userEvent.setup();
    readOnly = true;
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    expect(await screen.findByText(/view-only/)).toBeTruthy();
    expect(screen.getByRole('radio', { name: /M1/ }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('radio', { name: /M1/ }).getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('button', { name: /Personalize/ })).toBeNull();
  });

  it('keeps the radio on the variant whose text is in the editor when a later pick is dropped for typing', async () => {
    const user = userEvent.setup();
    let release: (value: VariantDraftResult) => void = () => undefined;
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
    variantAnswers.var_m2 = () => new Promise<VariantDraftResult>((resolve) => { release = resolve; });
    await user.click(screen.getByRole('radio', { name: /M2/ }));
    await waitFor(() => expect(posts.filter((post) => post.url.endsWith('/variant-draft')).length).toBe(2));
    await user.type(box, ' Typed by me.');
    release(result('var_m2', 'Hi Dana, [Mutual Friend] suggested I write.', ['[Mutual Friend]']));
    expect(await screen.findByText('Your edits were kept')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /M1/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: /M2/ }).getAttribute('aria-checked')).toBe('false');
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Hi Dana, I saw the role at Acme. Typed by me.', variantId: 'var_m1' }));
  });

  it('returns the radio to the variant that filled the text when the newest pick fails', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await screen.findByRole('textbox');
    variantAnswers.var_m2 = () => new Promise<VariantDraftResult>(() => undefined);
    variantAnswers.var_m3 = async () => { throw new Error('Claude is unavailable'); };
    await user.click(screen.getByRole('radio', { name: /M2/ }));
    await user.click(screen.getByRole('radio', { name: /M3/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /M1/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: /M3/ }).getAttribute('aria-checked')).toBe('false');
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Hi Dana, I saw the role at Acme.', variantId: 'var_m1' }));
  });

  it('keeps the picker after Write my own, and picking works again', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await screen.findByRole('radiogroup');
    await user.click(screen.getByRole('button', { name: 'Write my own' }));
    expect((await screen.findByRole('textbox') as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByRole('radiogroup')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: /M1/ }));
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme.'));
    expect(screen.getByRole('radio', { name: /M1/ }).getAttribute('aria-checked')).toBe('true');
  });

  it('brings the picker back after Start over, with no variant on what you type next', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await screen.findByRole('textbox');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByRole('radiogroup')).toBeTruthy();
    expect(screen.getAllByRole('radio').every((radio) => radio.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(screen.queryByRole('button', { name: /Personalize/ })).toBeNull();
    await user.type(screen.getByRole('textbox'), 'Mine.');
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Mine.' }));
  });

  it('still offers the picker after Start over on a person who had a saved draft', async () => {
    savedInteractions = [{ type: 'message_prepared', at: '2026-10-20T10:00:00.000Z', draftText: 'Old saved draft.', text: 'Old saved draft.' }];
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old saved draft.'));
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(''));
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme.'));
  });

  it('Start over retires the saved draft on the server', async () => {
    savedInteractions = [{ type: 'message_prepared', at: '2026-10-20T10:00:00.000Z', draftText: 'Old saved draft.', text: 'Old saved draft.' }];
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old saved draft.'));
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(posts.find((post) => post.url === '/api/today/clear')).toEqual({ url: '/api/today/clear', body: { rung: 'drafted_unsent', personId: 'a1', campaignId: 'c1' } }));
    await screen.findByRole('radiogroup');
    expect(screen.queryByText('Old saved draft.')).toBeNull();
  });

  it('keeps the text and says so when the saved draft could not be retired', async () => {
    savedInteractions = [{ type: 'message_prepared', at: '2026-10-20T10:00:00.000Z', draftText: 'Old saved draft.', text: 'Old saved draft.' }];
    clearFails = true;
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old saved draft.'));
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await screen.findByRole('alert');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old saved draft.');
  });

  it('Start over on text that was never saved posts no clear', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await screen.findByRole('textbox');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await screen.findByRole('radiogroup');
    expect(posts.some((post) => post.url === '/api/today/clear')).toBe(false);
  });

  it('shows the picker again when you move away and back with an empty editor', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await screen.findByRole('radiogroup');
    await user.click(screen.getByRole('button', { name: 'Write my own' }));
    await screen.findByRole('textbox');
    await user.click(screen.getByRole('button', { name: /Bo Low/ }));
    await screen.findByRole('heading', { level: 2, name: 'Bo Low' });
    await user.click(screen.getByRole('button', { name: /Dana Reed/ }));
    await screen.findByRole('heading', { level: 2, name: 'Dana Reed' });
    expect(await screen.findByRole('radiogroup')).toBeTruthy();
  });

  it('forgets a pick whose answer never landed when you switch person and come back', async () => {
    const user = userEvent.setup();
    variantAnswers.var_m1 = () => new Promise<VariantDraftResult>(() => undefined);
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await waitFor(() => expect(posts.some((post) => post.url.endsWith('/variant-draft'))).toBe(true));
    await user.click(screen.getByRole('button', { name: /Bo Low/ }));
    await screen.findByRole('heading', { level: 2, name: 'Bo Low' });
    await user.click(screen.getByRole('button', { name: /Dana Reed/ }));
    await screen.findByRole('heading', { level: 2, name: 'Dana Reed' });
    await screen.findByRole('radiogroup');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getAllByRole('radio').every((radio) => radio.getAttribute('aria-checked') === 'false')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Write my own' }));
    await user.type(await screen.findByRole('textbox'), 'My own words.');
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'My own words.' }));
  });

  it('keeps the variant that filled the text when you switch person during a later pick', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await screen.findByRole('textbox');
    variantAnswers.var_m2 = () => new Promise<VariantDraftResult>(() => undefined);
    await user.click(screen.getByRole('radio', { name: /M2/ }));
    await waitFor(() => expect(posts.filter((post) => post.url.endsWith('/variant-draft')).length).toBe(2));
    await user.click(screen.getByRole('button', { name: /Bo Low/ }));
    await screen.findByRole('heading', { level: 2, name: 'Bo Low' });
    await user.click(screen.getByRole('button', { name: /Dana Reed/ }));
    await screen.findByRole('heading', { level: 2, name: 'Dana Reed' });
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme.');
    expect((await screen.findByRole('radio', { name: /M1/ })).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: /M2/ }).getAttribute('aria-checked')).toBe('false');
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Hi Dana, I saw the role at Acme.', variantId: 'var_m1' }));
  });

  it('Review is off while a later pick is on its way, so a review never carries the pick that has not landed', async () => {
    const user = userEvent.setup();
    let release: (value: VariantDraftResult) => void = () => undefined;
    render(<Outreach payload={payload} initialPersonId="a1" triage />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    variantAnswers.var_m3 = () => new Promise<VariantDraftResult>((resolve) => { release = resolve; });
    await user.click(screen.getByRole('radio', { name: /M3/ }));
    await waitFor(() => expect(posts.filter((post) => post.url.endsWith('/variant-draft')).length).toBe(2));
    expect(button.disabled).toBe(true);
    expect(button.title).toBe('Browser is busy');
    await user.click(button);
    // The triage R key asks the same thing of the pane.
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard('r');
    expect(reviewBody()).toBeUndefined();
    release(result('var_m3', 'Hi Dana, could I ask your advice?'));
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Hi Dana, could I ask your advice?', variantId: 'var_m3' }));
  });

  it('Review is off while Personalize is on its way', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => { if (String(input).endsWith('/personalize')) await gate; return original(input as string, init); });
    await user.click(screen.getByRole('button', { name: /Personalize/ }));
    expect(await screen.findByRole('button', { name: 'Personalizing…' })).toBeTruthy();
    expect(button.disabled).toBe(true);
    release();
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, Claude wrote this for you.'));
  });

  it('Personalize sends the text in the editor, including what the owner typed', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await user.type(await screen.findByRole('textbox'), ' Sam says hi.');
    await user.click(screen.getByRole('button', { name: /Personalize/ }));
    await waitFor(() => expect(posts.find((post) => post.url.endsWith('/personalize'))?.body).toEqual({ variantId: 'var_m1', campaignId: 'c1', text: 'Hi Dana, I saw the role at Acme. Sam says hi.' }));
  });

  it('a pick that replaces edited text offers Undo, which brings back the text, the variant and the radio', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
    await user.type(box, ' Thanks!');
    await user.click(screen.getByRole('radio', { name: /M2/ }));
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, [Mutual Friend] suggested I write.'));
    expect(await screen.findByText('Replaced your text with M2')).toBeTruthy();
    // A plain click: Sonner's swipe handler calls setPointerCapture, which jsdom lacks.
    act(() => { screen.getByRole('button', { name: 'Undo' }).click(); });
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme. Thanks!'));
    expect(screen.getByRole('radio', { name: /M1/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: /M2/ }).getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText('Fill in [Mutual Friend] before sending')).toBeNull();
    const button = await reviewButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(reviewBody()).toEqual({ text: 'Hi Dana, I saw the role at Acme. Thanks!', variantId: 'var_m1' }));
  });

  it('a Personalize that replaces edited text offers Undo too', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await user.type(await screen.findByRole('textbox'), ' Thanks!');
    await user.click(screen.getByRole('button', { name: /Personalize/ }));
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, Claude wrote this for you.'));
    expect(await screen.findByText('Replaced your text with M1')).toBeTruthy();
    // A plain click: Sonner's swipe handler calls setPointerCapture, which jsdom lacks.
    act(() => { screen.getByRole('button', { name: 'Undo' }).click(); });
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, I saw the role at Acme. Thanks!'));
  });

  it('replacing text nobody touched shows no toast', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('radio', { name: /M1/ }));
    await screen.findByRole('textbox');
    await user.click(screen.getByRole('radio', { name: /M2/ }));
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, [Mutual Friend] suggested I write.'));
    await user.click(screen.getByRole('button', { name: /Personalize/ }));
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, Claude wrote this for you.'));
    expect(screen.queryByText(/Replaced your text/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});

describe('Outreach say-hi picker size', () => {
  it('clamps each variant preview to two lines (no block class overriding the clamp)', async () => {
    render(<Outreach payload={payload} initialPersonId="a1" />);
    const card = await screen.findByRole('radio', { name: /M1/ });
    const preview = card.querySelector('.line-clamp-2');
    expect(preview).not.toBeNull();
    expect(preview!.className).not.toMatch(/\bblock\b/);
  });

  it('does not show the empty-message line under an empty editor', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await screen.findByRole('radiogroup');
    await user.click(screen.getByRole('button', { name: 'Write my own' }));
    await screen.findByRole('textbox');
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByText(/message is empty/i)).toBeNull();
  });
});
