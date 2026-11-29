# All-tab thread sync and draft Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Outreach's All tab sync any selected person's LinkedIn history and seed a draft, and clean up the Outreach top bar.

**Architecture:** Widen `/read-and-draft` so its existing LinkedIn-authoritative `checkReplies` sync always runs, then choose `reply` or `follow_up` wording from the synced messages. Keep Focused mode unchanged; pass `readAlways` from All mode into the shared person pane. Keep the result contract and approval gate unchanged.

**Tech Stack:** TypeScript, React, Vitest, existing dashboard actions, existing Claude prompt builder and humanizer.

**Spec:** `docs/design/2026-11-28-all-tab-read-thread-design.md`

## Global Constraints

- One click syncs and drafts; no separate Sync button.
- LinkedIn remains the source of truth; the existing anchored merge with overlap is unchanged.
- No send, invite or approval is created until **Review and send**; an approval is never created by `read-and-draft`.
- Focused mode behavior is unchanged; only All gains the universal button.
- Sent / accepted / to-do stats remain in Insights, not Outreach.
- Preserve existing disabled states, quiet-hours/caps as `DraftCheck` problems, and the humanizer gate.

## Review Focus

- One-sided thread opened in All: must sync and return a follow-up draft, not `DRAFT_UNAVAILABLE` — Task 2 test.
- Empty LinkedIn thread: must return `DRAFT_UNAVAILABLE` with "nothing to sync yet" and create no approval — Task 2 test.
- Focused non-waiting person: must still hide the button — Task 4 existing `ux-polish` test.
- View-only or browser-busy dashboard: button must stay disabled and post nothing — Task 4 existing `view-only` and `browser-busy` tests.
- LinkedIn-authoritative merge with overlap: stored thread must be saved before Claude is called — Task 2 existing "saves the thread before Claude is called" test.

---

### Task 1: Selectable draft wording

**Files:**
- Modify: `src/agent/claude-draft.ts:59-67`, `src/agent/claude-draft.ts:79-108`, `src/agent/claude-draft.ts:227-240`
- Modify: `src/usage/log.ts:24`, `src/agent/claude-draft.ts:28`
- Test: `tests/agent/claude-draft.test.ts`

**Interfaces:**
- Consumes: `PromptTexts` with `reply`, `follow_up`, `style`.
- Produces: `DraftInput.promptId?: 'reply' | 'follow_up'`; `buildDraftPrompt` uses the selected editable wording; `ClaudePurpose` includes `follow_up_draft`.

- [ ] **Step 1: Write the failing test**

Add to `tests/agent/claude-draft.test.ts`:

```ts
it('uses the follow-up wording when promptId is follow_up', () => {
  const prompt = buildDraftPrompt({
    promptId: 'follow_up',
    person: { name: 'Dana', headline: 'Engineer', company: 'Acme' },
    campaign: null,
    profile: null,
    conversation: { messages: [{ direction: 'out', text: 'Hi Dana' }], sentiment: null },
    limits: { messageMaxChars: 300 },
  });
  expect(prompt).toContain('Write a short follow-up that adds one new piece of value.');
  expect(prompt).not.toContain('answer what the person last said');
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/agent/claude-draft.test.ts -t 'follow-up wording'`
Expected: FAIL — prompt contains reply wording, not follow-up wording.

- [ ] **Step 3: Implement the minimal code**

In `src/agent/claude-draft.ts`:

```ts
export interface DraftInput {
  // ...existing fields...
  promptId?: 'reply' | 'follow_up';
}

export function buildDraftPrompt(input: DraftInput): string {
  const { person, campaign, profile, conversation, limits } = input;
  const texts = input.prompts ?? defaultPromptTexts();
  const wording = input.promptId === 'follow_up' ? texts.follow_up : texts.reply;
  // ...replace wordingSections(texts.reply, texts.style) with wordingSections(wording, texts.style)
}
```

Add `'follow_up_draft'` to `ClaudePurpose` in `src/agent/claude-draft.ts` and to the `claude_cli` purpose union in `src/usage/log.ts`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/agent/claude-draft.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/agent/claude-draft.ts src/usage/log.ts tests/agent/claude-draft.test.ts
git commit -m "feat(draft): allow follow-up wording for synced threads"
```

### Task 2: Widen readAndDraft

**Files:**
- Modify: `src/dashboard/actions-impl.ts:155-199`
- Test: `tests/dashboard/actions-read-and-draft.test.ts:135-148`

**Interfaces:**
- Consumes: `draftReply(DraftInput, runner, opts)` with `promptId` from Task 1.
- Produces: `readAndDraft(personId)` resolves with `ReadAndDraftResult` for a one-sided thread; empty thread still throws `DRAFT_UNAVAILABLE`.

- [ ] **Step 1: Write the failing tests**

Replace the two old guard tests in `tests/dashboard/actions-read-and-draft.test.ts` with:

```ts
it('empty thread gives DRAFT_UNAVAILABLE and no approval', async () => {
  thread = [];
  await expect(make().readAndDraft(personId)).rejects.toMatchObject({
    code: 'DRAFT_UNAVAILABLE',
    message: 'the LinkedIn thread is empty, so there is nothing to sync yet',
  });
  expect(prompts).toEqual([]);
  expect(approvals()).toBe(0);
});

it('a thread with only outgoing messages still syncs and drafts a follow-up', async () => {
  thread = [{ direction: 'out', text: 'Hi Dana' }];
  const res = await make().readAndDraft(personId);
  expect(res.messages).toMatchObject(thread);
  expect(res.draft).toBe('Thanks Dana, happy to share more.');
  expect(prompts[0]).toContain('Write a short follow-up that adds one new piece of value.');
  expect(deps.store.getPerson(personId).thread?.messages).toMatchObject(thread);
  expect(approvals()).toBe(0);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run tests/dashboard/actions-read-and-draft.test.ts -t 'outgoing messages'`
Expected: FAIL — current code rejects with `DRAFT_UNAVAILABLE`.

- [ ] **Step 3: Implement the minimal code**

In `src/dashboard/actions-impl.ts`, inside `readAndDraft`:

```ts
if (messages.length === 0) {
  throw new AppError('DRAFT_UNAVAILABLE', 'the LinkedIn thread is empty, so there is nothing to sync yet', 'There are no messages to answer or follow up on. Nothing was sent.');
}
const hasInbound = messages.some((m) => m.direction === 'in');
const out = await draftReply({
  person: { name: person.name, headline: person.headline, company: person.company },
  campaign: ctx.campaign ? { /* unchanged */ } : null,
  profile: ctx.profile,
  conversation: { messages, sentiment: ctx.conversation?.sentiment ?? null },
  limits: { messageMaxChars: ctx.limits.messageMaxChars },
  prompts: loadPrompts(deps.config.dataDir),
  promptId: hasInbound ? 'reply' : 'follow_up',
}, opts.runClaude ?? runClaudeCli, {
  usage: { dataDir: deps.config.dataDir, purpose: hasInbound ? 'reply_draft' : 'follow_up_draft', personId, ...(campaignId ? { campaignId } : {}) },
});
```

Delete the old `if (!messages.some(...))` throw. Keep all other behavior unchanged.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/dashboard/actions-read-and-draft.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/dashboard/actions-impl.ts tests/dashboard/actions-read-and-draft.test.ts
git commit -m "feat(dashboard): sync and draft one-sided threads"
```

### Task 3: Clean up the Outreach top bar

**Files:**
- Modify: `src/web/views/Outreach.tsx:255-293`
- Test: `tests/web/outreach.test.tsx:44-49`

**Interfaces:**
- Consumes: existing `Segmented` and `mode` state.
- Produces: a single top bar with segment first and no sent/accepted/to-do counters.

- [ ] **Step 1: Write the failing test**

Replace `shows the stat strip` in `tests/web/outreach.test.tsx` with:

```ts
it('puts the Focused/All segment first and keeps Outreach stats out of the top bar', () => {
  const html = render(payload);
  expect(html).not.toMatch(/<b[^>]*>16<\/b>\s*sent/);
  expect(html).not.toMatch(/<b[^>]*>2<\/b>\s*to do/);
  expect(html.indexOf('aria-label="Outreach view"')).toBeLessThan(html.indexOf('Check inbox'));
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/web/outreach.test.tsx -t 'segment first'`
Expected: FAIL — stats still present and segment comes after them.

- [ ] **Step 3: Implement the minimal code**

In `src/web/views/Outreach.tsx`, delete the three stat spans and the second `page-bar` block containing `Segmented`. Put the segment and All count into the existing top action container, before the check buttons:

```tsx
<div className="grid w-full grid-cols-2 items-center gap-2 sm:ml-auto sm:flex sm:w-auto sm:flex-wrap sm:items-center">
  <Segmented label="Outreach view" value={mode} options={[['focused', 'Focused'], ['all', 'All']]} onChange={setMode} />
  {mode === 'all' ? <span className="text-sm tabular-nums text-ink-muted"><b className="mr-1 text-ink">{directory.length}</b> people</span> : null}
  {/* existing Check inbox / Check accepted / Triage mode buttons unchanged */}
</div>
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/web/outreach.test.tsx -t 'segment first'`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/web/views/Outreach.tsx tests/web/outreach.test.tsx
git commit -m "feat(outreach): move Focused/All into the top bar"
```

### Task 4: Universal button in All mode

**Files:**
- Modify: `src/web/views/Outreach.tsx:329`, `src/web/views/Outreach.tsx:487-495`
- Test: `tests/web/outreach-triage.test.tsx`

**Interfaces:**
- Consumes: `mode` from Outreach and `waiting` in `PersonPane`.
- Produces: `readAlways` boolean prop on `PersonPane`; `waiting = readAlways || rung === 'replied_awaiting'`.

- [ ] **Step 1: Write the failing test**

Add to `tests/web/outreach-triage.test.tsx`:

```tsx
it('All mode offers Read thread and draft for a person who is not waiting on a reply', async () => {
  const allPayload = {
    ...payload,
    rungs: { pendingApprovals: 0, groups: [{ rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('p9', 'Nia Park')] }] },
  } as unknown as SummaryPayload;
  render(<Outreach payload={allPayload} />);
  await userEvent.setup().click(await screen.findByRole('button', { name: 'All' }));
  expect(await screen.findByRole('button', { name: 'Read thread and draft' })).toBeTruthy();
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/web/outreach-triage.test.tsx -t 'All mode offers'`
Expected: FAIL — button absent for `accepted_not_messaged`.

- [ ] **Step 3: Implement the minimal code**

At the `PersonPane` call site in `src/web/views/Outreach.tsx`:

```tsx
<PersonPane
  // ...existing props...
  readAlways={mode === 'all'}
/>
```

In `PersonPane`:

```tsx
function PersonPane({ /* ... */ readAlways }: { /* ... */ readAlways: boolean }) {
  const waiting = readAlways || rung === 'replied_awaiting';
```

- [ ] **Step 4: Run the tests to verify they pass**

Run:
```bash
npx vitest run tests/web/outreach-triage.test.tsx tests/web/ux-polish.test.tsx tests/web/view-only.test.tsx tests/web/browser-busy.test.tsx
```
Expected: PASS, including Focused mode still hiding the button in `ux-polish`.

- [ ] **Step 5: Commit**

```bash
git add src/web/views/Outreach.tsx tests/web/outreach-triage.test.tsx
git commit -m "feat(outreach): offer read and draft for every All person"
```

### Task 5: Full verification and push

**Files:** none beyond previous tasks.

- [ ] **Step 1: Run focused tests**

Run:
```bash
npx vitest run tests/agent/claude-draft.test.ts tests/dashboard/actions-read-and-draft.test.ts tests/web/outreach.test.tsx tests/web/outreach-triage.test.tsx tests/web/ux-polish.test.tsx tests/web/view-only.test.tsx tests/web/browser-busy.test.tsx
```
Expected: PASS.

- [ ] **Step 2: Run full verification**

Run:
```bash
npm test && npm run typecheck && npm run build
```
Expected: PASS.

- [ ] **Step 3: Push**

Run: `git push origin feat/extension-bridge-pr`
Expected: PR #36 head updated; leave PR open.

## Self-review

- Spec coverage: top bar cleanup → Task 3; All universal button → Task 4; sync+follow-up draft → Task 2; prompt wording → Task 1; verification → Task 5.
- No placeholders or unresolved type names.
- `DraftInput.promptId`, `readAlways`, and `ReadAndDraftResult` are consistent across tasks.
- Every Review Focus line has a named test in its owning task.
