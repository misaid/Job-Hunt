# Mobile Layout and Spacing Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove phone-width overflow and raise small touch targets across the dashboard without changing behavior or visual identity.

**Architecture:** Refine existing components in place. One shared pattern (`pointer-coarse:min-h-11`) supplies 44px hit areas; `FilterBar` gets a wrapping actions row so its trailing controls stop forcing document overflow. No new layout system or mobile-only component tree.

**Tech Stack:** React 19, TypeScript, Tailwind utilities, Vite, Vitest + Testing Library, Playwright for bounded visual confirmation.

**Spec:** `docs/superpowers/specs/2026-11-27-mobile-layout-pass-design.md`

## Global Constraints

- Keep every `/api/chat/**` request mocked in tests and visual checks; no real chat traffic, no OpenRouter key in state, DOM, or tests.
- Preserve existing copy, routing, filtering, sorting, archive/restore, keyboard focus, and reduced-motion behavior.
- Use the existing 4px spacing scale and tokens; no new colors, fonts, or breakpoints.
- Desktop layout must not regress; coarse-pointer rules are additive.
- End the UI turn with `npm run build && npx jobhunt service stop && npx jobhunt service start`.
- Do not push or create a PR unless asked.

## Review Focus

- **Narrow viewport 320px with archived campaigns:** the actions row wraps instead of forcing horizontal overflow — covered by Task 1's class contract and the confirming Playwright round.
- **Phone touch on 60-person People list:** every name button has a 44px hit area — covered by Task 2.
- **Campaign detail with many targets:** profile icon links and name buttons remain usable at 44px — covered by Task 3.
- **Collapsed Company link disclosure:** its inputs use the shared 44px coarse height — covered by Task 3.
- **Person detail header links:** campaign, Profile, and Add note stay reachable by thumb — covered by Task 4.

---

### Task 1: Wrap FilterBar actions on phones

**Files:**
- Modify: `src/web/components/FilterBar.tsx:80`
- Test: `tests/web/filter-bar.test.tsx`

**Interfaces:**
- Consumes: `actions?: ReactNode` from `FilterBarProps`.
- Produces: `data-filter-actions` wrapper with `basis-full flex-wrap` on phones and `sm:basis-auto sm:flex-nowrap` from `sm` up.

- [ ] **Step 1: Write the failing test**

Add to `tests/web/filter-bar.test.tsx`:

```tsx
  it('lets trailing actions wrap onto their own row on a phone', () => {
    const html = renderToStaticMarkup(
      <FilterBar
        search=""
        onSearchChange={() => {}}
        searchPlaceholder="Search…"
        matched={1}
        total={1}
        noun="thing"
        onClear={() => {}}
        actions={<button type="button">Export CSV</button>}
      />
    );
    const actions = /<div[^>]*data-filter-actions[^>]*>/.exec(html)?.[0] ?? '';
    expect(actions).toContain('basis-full');
    expect(actions).toContain('flex-wrap');
    expect(actions).toContain('sm:basis-auto');
    expect(actions).not.toContain('shrink-0');
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/web/filter-bar.test.tsx`
Expected: FAIL because `data-filter-actions` is absent.

- [ ] **Step 3: Replace the actions wrapper**

In `src/web/components/FilterBar.tsx`, replace:

```tsx
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
```

with:

```tsx
        {actions ? <div data-filter-actions className="flex basis-full flex-wrap items-center gap-1.5 sm:basis-auto sm:flex-nowrap">{actions}</div> : null}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/web/filter-bar.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/web/components/FilterBar.tsx tests/web/filter-bar.test.tsx
git commit -m "fix(web): wrap filter actions on phones"
```

### Task 2: Enlarge People name buttons on touch devices

**Files:**
- Modify: `src/web/views/People.tsx:273`
- Test: `tests/web/people-paging.test.tsx`

**Interfaces:**
- Consumes: `onOpen` from `PeopleProps`.
- Produces: person-name buttons carry `pointer-coarse:min-h-11`.

- [ ] **Step 1: Write the failing test**

Add to `tests/web/people-paging.test.tsx` inside `describe('People paging')`:

```tsx
  it('gives each person name button a 44px touch target', () => {
    render(<People payload={payload} onOpen={() => {}} />);
    const name = screen.getByRole('button', { name: 'Person 000' });
    expect(name.className).toContain('pointer-coarse:min-h-11');
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/web/people-paging.test.tsx -t "44px touch target"`
Expected: FAIL with class assertion.

- [ ] **Step 3: Add the coarse height**

In `src/web/views/People.tsx`, change the name button class from:

```tsx
                       className="flex w-full min-w-0 max-w-full items-center gap-2 rounded-lg text-left font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
```

to:

```tsx
                       className="flex w-full min-w-0 max-w-full items-center gap-2 rounded-lg text-left font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas pointer-coarse:min-h-11"
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/web/people-paging.test.tsx -t "44px touch target"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/web/views/People.tsx tests/web/people-paging.test.tsx
git commit -m "fix(web): enlarge People name targets on touch"
```

### Task 3: Enlarge Campaign Detail touch targets

**Files:**
- Modify: `src/web/views/CampaignDetail.tsx:81`, `:85`, `:297`, `:334`
- Test: `tests/web/campaign-jobs.test.tsx`

**Interfaces:**
- Consumes: `CampaignDetailPayload`, `onOpenPerson`.
- Produces: Company link inputs and target-row controls carry `pointer-coarse:min-h-11`.

- [ ] **Step 1: Write the failing test**

Add to `tests/web/campaign-jobs.test.tsx`:

```tsx
  it('gives the company inputs and target links a 44px touch target', () => {
    const html = render(detail([], [target(1, null)]));
    expect(html).toMatch(/<input[^>]*pointer-coarse:h-11/);
    expect(html).toContain('pointer-coarse:min-h-11');
    expect(html).toContain('aria-label="Open LinkedIn profile"');
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/web/campaign-jobs.test.tsx -t "44px touch target"`
Expected: FAIL on the input height assertion.

- [ ] **Step 3: Add the coarse heights**

In `src/web/views/CampaignDetail.tsx`:
- Change both `Input` class strings containing `className="h-7 ..."` to include `pointer-coarse:h-11`.
- Change the person-name button class to include `pointer-coarse:min-h-11`.
- Change the LinkedIn profile `<a>` class to include `pointer-coarse:-m-3 pointer-coarse:p-3`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/web/campaign-jobs.test.tsx -t "44px touch target"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/web/views/CampaignDetail.tsx tests/web/campaign-jobs.test.tsx
git commit -m "fix(web): enlarge campaign detail touch targets"
```

### Task 4: Enlarge Person Detail header and note links

**Files:**
- Modify: `src/web/views/PersonDetail.tsx:252`, `:271`, `:396`
- Test: `tests/web/person-detail.test.tsx`

**Interfaces:**
- Consumes: `PersonDetailPayload`, `onOpenCampaign`, `actions`.
- Produces: header links and Add note button carry `pointer-coarse:min-h-11`.

- [ ] **Step 1: Write the failing test**

Add to `tests/web/person-detail.test.tsx`:

```tsx
  it('gives the campaign, profile and add-note links a 44px touch target', () => {
    const html = render(payload);
    const campaign = /<button[^>]*title="Open campaign"[^>]*>/.exec(html)?.[0] ?? '';
    const profile = /<a[^>]*>Profile/.exec(html)?.[0] ?? '';
    const addNote = /<button[^>]*>Add note<\/button>/.exec(html)?.[0] ?? '';
    for (const control of [campaign, profile, addNote]) expect(control).toContain('pointer-coarse:min-h-11');
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/web/person-detail.test.tsx -t "44px touch target"`
Expected: FAIL on the first control assertion.

- [ ] **Step 3: Add the coarse heights**

In `src/web/views/PersonDetail.tsx`, append `pointer-coarse:min-h-11` to the class strings of:
- the campaign link button at line 252,
- the Profile anchor at line 271,
- the Add note button at line 396.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/web/person-detail.test.tsx -t "44px touch target"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/web/views/PersonDetail.tsx tests/web/person-detail.test.tsx
git commit -m "fix(web): enlarge person detail touch targets"
```

### Task 5: Enlarge the chat composer on touch devices

**Files:**
- Modify: `src/web/components/ChatThread.tsx:415`
- Test: `tests/web/chat-view.test.tsx`

**Interfaces:**
- Consumes: existing `composer()` test helper from `chat-view.test.tsx`.
- Produces: chat textarea carries `pointer-coarse:min-h-11`.

- [ ] **Step 1: Write the failing test**

Add to `tests/web/chat-view.test.tsx`:

```tsx
  it('gives the composer a 44px touch target', async () => {
    render(<App />);
    await waitFor(() => expect(composer().disabled).toBe(false));
    expect(composer().className).toContain('pointer-coarse:min-h-11');
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/web/chat-view.test.tsx -t "44px touch target"`
Expected: FAIL on the class assertion.

- [ ] **Step 3: Add the coarse height**

In `src/web/components/ChatThread.tsx`, change the textarea class from:

```tsx
        className="block w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-6 text-ink outline-none placeholder:text-ink-muted disabled:cursor-not-allowed"
```

to:

```tsx
        className="block w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-6 text-ink outline-none placeholder:text-ink-muted disabled:cursor-not-allowed pointer-coarse:min-h-11"
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/web/chat-view.test.tsx -t "44px touch target"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/web/components/ChatThread.tsx tests/web/chat-view.test.tsx
git commit -m "fix(web): enlarge chat composer on touch"
```

### Task 6: Verify the full pass

**Files:**
- Modify: `.superpowers/sdd/2026-11-27-mobile-pass/audit.json` (generated evidence only; not committed)

**Interfaces:**
- Consumes: the built dashboard at `http://127.0.0.1:8787/`.
- Produces: a confirming audit report and a clean full test/typecheck/build run.

- [ ] **Step 1: Run the full suite**

Run: `npm test`
Expected: all tests pass.

- [ ] **Step 2: Run typecheck**

Run: `npm run typecheck`
Expected: clean.

- [ ] **Step 3: Build and restart the dashboard**

Run: `npm run build && npx jobhunt service stop && npx jobhunt service start`
Expected: build succeeds and service restarts.

- [ ] **Step 4: Run one confirming visual round**

Run: `node .superpowers/sdd/2026-11-27-mobile-pass/audit.mjs > .superpowers/sdd/2026-11-27-mobile-pass/confirm.json`
Expected: `overflow` is `0` for every `320-*`, `390-*`, and `430-*` row; tiny-target lists exclude real controls (screen-reader-only skip link and wrapped checkbox are known false positives); no errors.

- [ ] **Step 5: Report**

Report the health of all seven tabs and the two detail pages, named remaining nits, and the physical-device verification gap. Do not push or create a PR.
