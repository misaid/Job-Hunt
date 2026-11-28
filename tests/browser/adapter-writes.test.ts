import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

type Outcome = 'send' | 'pending-before' | 'connected-before' | 'no-confirmation' | 'no-composer';

/**
 * Models two facts of the real LinkedIn DOM that the old fake did not:
 *  - the profile's Message action is a LINK (getByRole('link')), never a button;
 *  - the composer editor lives in a CHILD FRAME, not the main document, so the
 *    main document's locator for it never resolves.
 */
function fakeSession(outcome: Outcome) {
  const clicks: string[] = [];
  const pageRoles: string[] = [];
  const frameRoles: string[] = [];
  let confirmed = false;

  const locator = (kind: string) => {
    const self = {
      first: () => self,
      filter: () => self,
      click: async () => { clicks.push(kind); if (outcome === 'send' && kind !== 'editor') confirmed = true; },
      fill: async () => undefined,
      waitFor: async () => { if (outcome === 'no-composer' || (outcome === 'no-confirmation' && !confirmed && kind === 'text')) throw new Error('timeout'); },
      count: async () => 1,
      isVisible: async () => true,
      getByText: () => self,
    };
    return self;
  };

  // The main document has no composer editor: count 0 and a waitFor that fails,
  // exactly as real profile HTML behaves (the editor is in a frame).
  const mainDocLocator = {
    first: () => mainDocLocator,
    filter: () => mainDocLocator,
    click: async () => { clicks.push('main'); },
    fill: async () => undefined,
    waitFor: async () => { throw new Error('not in the main document'); },
    count: async () => 0,
    isVisible: async () => false,
    getByText: () => mainDocLocator,
  };

  const editor = locator('editor');
  const send = locator('send');
  const text = locator('text');
  const action = locator('action');
  const link = locator('link');

  const composer = {
    locator: () => editor,
    getByRole: (role: string) => { frameRoles.push(role); return send; },
    getByText: () => text,
  };
  const mainFrame = {
    locator: () => mainDocLocator,
    getByRole: () => text,
    getByText: () => text,
  };

  const page = {
    goto: async () => null,
    url: () => 'https://www.linkedin.com/in/dana-reed/',
    content: async () => (
      outcome === 'pending-before'
        ? '<a href="https://www.linkedin.com/in/dana-reed/"><div aria-label="Dana Reed Verified Profile 2nd"><p>· 2nd</p><button>Pending</button></div></a>'
        : outcome === 'connected-before'
          ? '<a href="https://www.linkedin.com/in/dana-reed/"><div aria-label="Dana Reed Verified Profile 1st"><p>· 1st</p><button>Message</button></div></a>'
          : '<html></html>'
    ),
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    getByRole: (role: string) => { pageRoles.push(role); return role === 'link' ? link : action; },
    getByText: () => text,
    locator: () => mainDocLocator,
    frames: () => (outcome === 'no-composer' ? [mainFrame] : [mainFrame, composer]),
    mainFrame: () => mainFrame,
    screenshot: async () => undefined,
    keyboard: { press: async () => undefined },
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, clicks, pageRoles, frameRoles };
}

const STRANGER_CONNECT = 'Invite Leslie Morra, CRSP to connect';

/**
 * Models the profile's Connect rail and the invitation dialog:
 *  - the profile's own Connect control is an ANCHOR scoped to the person's vanity
 *    name, rendered twice: a sticky-header copy under the global nav that never
 *    becomes clickable, and the card copy that actually opens the dialog;
 *  - the only role=button + /connect/i matches are strangers in the rail;
 *  - a profile that leads with Follow has no Connect anchor at all: Connect is
 *    an item in the top card's More menu;
 *  - when the account is out of free custom notes, the note box never appears.
 */
function fakeInviteSession(slug: string, opts: { noteAvailable?: boolean; confirmed?: boolean; connectUnderMore?: boolean; noTopCard?: boolean; menuHref?: string } = {}) {
  const noteAvailable = opts.noteAvailable ?? true;
  const confirmed = opts.confirmed ?? true;
  const connectUnderMore = opts.connectUnderMore ?? false;
  // Newer markup has no .pvs-profile-actions row; the More button is found by name on the page.
  const noTopCard = opts.noTopCard ?? false;
  const clicks: string[] = [];
  let dialogOpen = false;
  let menuOpen = false;

  const locator = (id: string) => {
    const self = {
      first: () => self,
      last: () => self,
      filter: () => self,
      nth: () => self,
      count: async () => 1,
      click: async () => {
        clicks.push(id);
        if (id === 'sticky-connect') throw new Error('locator.click: Timeout 5000ms exceeded');
        if (id === 'card-connect' || id === 'menu-connect') dialogOpen = true;
        if (id === 'more-button') menuOpen = true;
      },
      fill: async () => undefined,
      getAttribute: async () => (id === 'menu-connect' ? opts.menuHref ?? null : null),
      isVisible: async () => {
        if (id === 'invite-dialog') return dialogOpen;
        if (id === 'note-textarea') return noteAvailable;
        return true;
      },
      waitFor: async () => { if (id === 'pending' && !confirmed) throw new Error('timeout'); },
      getByText: () => self,
    };
    return self;
  };

  const connectCandidates = {
    filter: () => connectCandidates,
    count: async () => (connectUnderMore ? 0 : 2),
    nth: (i: number) => locator(i === 0 ? 'sticky-connect' : 'card-connect'),
  };

  // The top card's More menu: the trigger opens it, the menu holds the Connect
  // item, and only a visible (open) menu is clickable.
  const menuItem = locator('menu-connect');
  const menu = {
    filter: () => menu,
    count: async () => (menuOpen ? 1 : 0),
    nth: () => menu,
    first: () => menu,
    locator: () => menuItem,
  };
  const moreButton = locator('more-button');
  const moreButtons = {
    filter: () => moreButtons,
    first: () => moreButton,
    count: async () => 1,
    nth: () => moreButton,
  };
  const topCard = {
    count: async () => (connectUnderMore && !noTopCard ? 1 : 0),
    getByRole: (role: string, o: { name?: RegExp } = {}) => {
      if (role === 'button' && o.name) return moreButtons;
      return locator('top-card-control');
    },
    locator: () => menu,
  };

  const page = {
    goto: async () => null,
    url: () => `https://www.linkedin.com/in/${slug}/`,
    content: async () => `<a href="https://www.linkedin.com/in/${slug}/">`
      + `<div aria-label="Dana Reed Verified Profile 2nd"><h1>Dana Reed</h1><p>· 2nd</p></div></a>`,
    waitForTimeout: async () => undefined,
    getByRole: (role: string, o: { name?: RegExp } = {}) => {
      if (role === 'button' && o.name && o.name.test('More') && !o.name.test(STRANGER_CONNECT)) return moreButtons;
      if (role === 'button' && o.name && o.name.test(STRANGER_CONNECT)) return locator('stranger-connect-button');
      if (role === 'button' && o.name && o.name.test('Add a note')) return locator('add-note');
      if (role === 'button' && o.name && o.name.test('Send without a note')) return locator('send');
      return locator(role);
    },
    getByText: () => locator('pending'),
    locator: (selector: string) => {
      if (selector === '.pvs-profile-actions') return topCard;
      if (selector.includes(slug)) return connectCandidates;
      if (selector.includes('artdeco-dropdown__content')) return menu;
      if (selector.includes('send-invite')) return locator('invite-dialog');
      if (selector.includes('textarea')) return locator('note-textarea');
      return locator('other');
    },
    frames: () => [],
    mainFrame: () => ({ locator: () => locator('main'), getByRole: () => locator('button'), getByText: () => locator('text') }),
    screenshot: async () => undefined,
    keyboard: { press: async () => undefined },
  };
  const handle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] },
    page,
    close: async () => undefined,
  } as unknown as SessionHandle;
  return { handle, clicks };
}

type FakeHistory = {
  /** Messages shown when the conversation opens, oldest first. */
  initial: Array<[direction: 'in' | 'out', text: string]>;
  /** Older batches, nearest first; each batch is oldest first and is prepended by one scroll to the top. */
  older: Array<Array<[direction: 'in' | 'out', text: string]>>;
  /** The scroll loads nothing even though older batches remain. */
  stuck?: boolean;
  /** Polls between a scroll to the top and its batch rendering (default 1). More than 8 outlasts one step's 2 s wait. */
  delayTicks?: number;
  /** Per scroll to the top, in order: whether it loads the next older batch. Scrolls past the end load nothing. */
  loads?: boolean[];
};

/**
 * A conversation bubble as LinkedIn renders it in the overlay, with scrollTop = 0 on its list loading the next older
 * batch one tick later. `tag` prefixes this bubble's scroll events, so a scroll that lands on another person's bubble
 * is visible in `events`.
 */
class FakeHistoryList {
  private shown: Array<[string, string]>;
  private nextOlder = 0;
  private ticksLeft = 0;
  scrolls = 0;
  constructor(private readonly h: FakeHistory, private readonly events: string[], private readonly tag = '') {
    this.shown = [...h.initial];
  }
  tick(): void {
    if (this.ticksLeft === 0) return;
    this.ticksLeft -= 1;
    if (this.ticksLeft > 0) return;
    const batch = this.h.older[this.nextOlder];
    if (this.h.stuck || !batch) return;
    this.nextOlder += 1;
    this.shown = [...batch, ...this.shown];
  }
  html(): string {
    const items = this.shown.map(([direction, text]) => `<li class="msg-s-message-list__event clearfix">`
      + `<div class="msg-s-event-listitem msg-s-event-listitem--${direction === 'in' ? 'other' : 'self'}">`
      + `<div class="msg-s-event__content"><p class="msg-s-event-listitem__body"> ${text} </p></div></div></li>`).join('');
    return `<div class="msg-overlay-conversation-bubble"><div class="msg-s-message-list"><ul class="msg-s-message-list-content">${items}</ul></div></div>`;
  }
  /** The message list element, with the scroller it sits in. */
  list(): unknown {
    const self = this;
    const scroller = {
      set scrollTop(value: number) {
        if (value !== 0) { self.events.push(`${self.tag}scroll-nudge`); return; }
        self.scrolls += 1;
        self.events.push(`${self.tag}scroll-top`);
        // A load already under way keeps its own timing; a later scroll does not restart it.
        if (self.ticksLeft === 0 && (self.h.loads ? self.h.loads[self.scrolls - 1] === true : true)) self.ticksLeft = self.h.delayTicks ?? 1;
      },
    };
    return {
      closest: (sel: string) => (sel === '.msg-s-message-list' ? scroller : null),
      parentElement: null,
      querySelectorAll: () => ({ length: self.shown.length }),
    };
  }
  /** The bubble element itself, as a locator's evaluate hands it to the in-page function. */
  element(): unknown {
    const list = this.list();
    return {
      outerHTML: this.html(),
      querySelector: (sel: string) => (sel === '.msg-s-message-list-content' ? list : null),
    };
  }
}

/** The page document: every bubble lives in the #interop-outlet shadow root, in order, so the first list may be anyone's. */
function fakeOverlayDocument(lists: FakeHistoryList[]): unknown {
  if (lists.length === 0) return { querySelector: () => null };
  const root = {
    innerHTML: lists.map((l) => l.html()).join(''),
    querySelector: (sel: string) => (sel === '.msg-s-message-list-content' ? lists[0]!.list() : null),
  };
  return { querySelector: (sel: string) => (sel === '#interop-outlet' ? { shadowRoot: root } : null) };
}

/**
 * Models the failure that sent two different messages into one thread: LinkedIn
 * briefly restores the previous conversation after the profile's Message action
 * is clicked, so the first editor on screen belongs to the previous recipient.
 *
 * `delivered` records the conversation each send actually landed in. Until the
 * adapter verifies the bubble header, a send lands in `leftover`.
 */
function fakeMessagingSession(opts: {
  slug: string;
  /** Slug of a conversation left open from an earlier send. */
  leftover?: string;
  overlayClosable?: boolean;
  /** Simulate LinkedIn restoring the leftover thread after the Message click. */
  staleOnMessageClick?: boolean;
  /** Polls before the stale thread switches to the target; omit to never switch. */
  switchAfterPolls?: number;
  /** What the page URL resolves to, when it differs from the requested slug. */
  landingSlug?: string;
  confirm?: boolean;
  /** Message bodies the thread already shows before this send. */
  priorBodies?: string[];
  /** Reading the delivered message bodies throws. */
  bodiesUnreadable?: boolean;
  noComposer?: boolean;
  /** Model a first-time message: header says "New message", recipient is a pill. */
  newCompose?: boolean;
  /** A scrollable message list in the overlay shadow root that loads one older batch per scroll to the top. */
  history?: FakeHistory;
  /**
   * Another person's conversation bubble left open in the same shadow root (a bubble holding an unsent draft is kept
   * open), rendered before the target's. Its scroll events are prefixed `other:`.
   */
  otherBubble?: FakeHistory;
  /** Reading the target bubble's own element throws (it detached). */
  bubbleUnreadable?: boolean;
  /**
   * LinkedIn restores `leftover` this many waits AFTER the profile loads (the real page showed it about a second after
   * navigation). Nothing is open at load. A Message click made while it is open leaves it open: the target never opens.
   */
  restoreLeftoverAfterNav?: number;
}) {
  const overlayClosable = opts.overlayClosable ?? true;
  const confirm = opts.confirm ?? true;
  const names: Record<string, string> = {
    'parinay-kapoor': 'Parinay Kapoor',
    abdxl: 'Abdul Rahman',
    'dana-reed': 'Dana Reed',
    kaevon: 'Kaevon Khoozani',
    kellyredinger: 'Kelly Redinger',
    nimi: 'Nimi Akinroye',
  };
  const displayName = (slug: string) => names[slug] ?? slug;
  const delivered: Array<{ to: string | null; text: string }> = [];
  const events: string[] = [];
  const bubbleRoles: string[] = [];
  const pageRoles: string[] = [];
  let open: string | null = opts.restoreLeftoverAfterNav === undefined ? opts.leftover ?? null : null;
  let restoreIn: number | null = null;
  let pollsUntilSwitch: number | null = null;
  let draft = '';
  let sentText = '';

  const headerText = (slug: string) => (opts.newCompose
    ? 'New message\nMinimize your conversation\nClose your draft conversation'
    : `Status is online\n${displayName(slug)}\nActive now`
      + `\nOpen the options list in your conversation with ${displayName(slug)} and Mohamed Said`
      + `\nMinimize your conversation with ${displayName(slug)}\nClose your conversation with ${displayName(slug)} and Mohamed Said`);

  const recipientPill = {
    allInnerTexts: async () => (opts.newCompose && open ? [displayName(open)] : []),
  };

  const headerLocator = (pattern?: RegExp) => {
    const self = {
      _pattern: pattern,
      first: () => self,
      innerText: async () => (open ? headerText(open) : ''),
    };
    return self;
  };

  const closeButton = {
    first: () => closeButton,
    isVisible: async () => open !== null,
    click: async () => {
      events.push('close-click');
      if (overlayClosable) open = null;
    },
  };

  const editor = {
    first: () => editor,
    count: async () => (open ? 1 : 0),
    waitFor: async () => { if (!open) throw new Error('no composer'); },
    fill: async (value: string) => { draft = value; events.push(`fill:${open ?? 'none'}`); },
  };

  const sendButton = {
    first: () => sendButton,
    click: async () => {
      delivered.push({ to: open, text: draft });
      events.push(`send:${open ?? 'none'}`);
      sentText = draft;
      draft = '';
    },
  };

  const sentBodies = {
    first: () => sentBodies,
    filter: () => sentBodies,
    waitFor: async (o: { timeout?: number } = {}) => {
      if (!confirm || sentText === '') throw new Error('timeout');
    },
    // The delivered bodies the thread shows: earlier messages, plus this one once it truly landed.
    allInnerTexts: async () => { if (opts.bodiesUnreadable) throw new Error('detached'); return [...(opts.priorBodies ?? []), ...(confirm && sentText !== '' ? [sentText] : [])]; },
  };

  const bubble = (pattern?: RegExp) => {
    const matches = () => open !== null && (pattern === undefined || pattern.test(displayName(open)));
    const self = {
      locator: (selector: string) => {
        if (selector.includes('header')) return headerLocator();
        if (selector.includes('artdeco-pill')) return recipientPill;
        if (selector.includes('contenteditable') || selector.includes('textbox')) return editor;
        if (selector.includes('msg-s-event-listitem__body')) return sentBodies;
        return sentBodies;
      },
      getByRole: (role: string, o: { name?: RegExp } = {}) => {
        bubbleRoles.push(role);
        if (o.name && o.name.test('Close your conversation with Test')) return closeButton;
        if (o.name && o.name.test('Send')) return sendButton;
        return sentBodies;
      },
      getByText: () => sentBodies,
      innerText: async () => (open ? headerText(open) : ''),
      // Runs the adapter's in-page function against this bubble's own element, as Playwright's locator.evaluate does.
      evaluate: async (fn: (el: unknown, arg?: unknown) => unknown, arg?: unknown) => {
        if (opts.bubbleUnreadable) throw new Error('element is not attached to the DOM');
        return fn(history ? history.element() : { outerHTML: '<div class="msg-overlay-conversation-bubble"></div>', querySelector: () => null }, arg);
      },
      count: async () => (matches() ? 1 : 0),
      isVisible: async () => matches(),
    };
    return self;
  };

  const bubbles = (pattern?: RegExp) => {
    const matches = () => open !== null && (pattern === undefined || pattern.test(displayName(open)));
    const self = {
      count: async () => (matches() ? 1 : 0),
      first: () => bubble(pattern),
      nth: () => bubble(pattern),
      filter: (o: { has?: { _pattern?: RegExp } } = {}) => bubbles(o.has?._pattern ?? pattern),
      isVisible: async () => matches(),
    };
    return self;
  };

  const mainFrame = {
    locator: (selector: string, o: { hasText?: RegExp } = {}) => {
      if (selector.includes('msg-overlay')) return bubbles();
      if (selector.includes('header')) return headerLocator(o.hasText);
      return bubbles();
    },
    getByRole: () => bubble(),
    getByText: () => sentBodies,
  };

  const history = opts.history ? new FakeHistoryList(opts.history, events) : undefined;
  const other = opts.otherBubble ? new FakeHistoryList(opts.otherBubble, events, 'other:') : undefined;
  const overlayLists = [...(other ? [other] : []), ...(history ? [history] : [])];

  const page = {
    goto: async (url: string) => {
      events.push(`goto:${url}`);
      if (opts.restoreLeftoverAfterNav !== undefined) restoreIn = opts.restoreLeftoverAfterNav;
      return null;
    },
    url: () => `https://www.linkedin.com/in/${opts.landingSlug ?? opts.slug}/`,
    content: async () => `<html data-open="${open ?? 'none'}"></html>`,
    waitForTimeout: async () => {
      if (restoreIn !== null) {
        restoreIn -= 1;
        if (restoreIn <= 0) { open = opts.leftover ?? null; restoreIn = null; }
      }
      history?.tick();
      other?.tick();
      if (pollsUntilSwitch !== null) {
        pollsUntilSwitch -= 1;
        if (pollsUntilSwitch <= 0) {
          open = opts.slug;
          pollsUntilSwitch = null;
        }
      }
    },
    keyboard: {
      press: async (key: string) => {
        // Real LinkedIn does not reliably close an open bubble on Escape, which
        // is why the adapter must click the bubble's own close control.
        if (key === 'Escape') events.push('escape');
      },
    },
    locator: (selector: string, o: { hasText?: RegExp } = {}) => {
      if (selector.includes('msg-overlay')) return bubbles();
      if (selector === 'header') return headerLocator(o.hasText);
      // readThread probes the first profile link on the page; a bare profile page has none worth reading.
      if (selector.startsWith('a[href')) return { first: () => ({ getAttribute: async () => null }) };
      return bubbles();
    },
    // Runs the adapter's real in-page function against a stand-in document, so selector use is exercised.
    evaluate: async (fn: (arg?: unknown) => unknown, arg?: unknown) => {
      const g = globalThis as { document?: unknown };
      const before = g.document;
      // Without any bubble the page has no #interop-outlet at all.
      g.document = fakeOverlayDocument(overlayLists);
      try { return fn(arg); } finally { g.document = before; }
    },
    getByRole: (role: string, o: { name?: RegExp } = {}) => {
      pageRoles.push(role);
      if (role === 'link' && o.name && o.name.test('Message')) {
        return {
          first: () => ({
            click: async () => {
              events.push('message-click');
              if (opts.noComposer) {
                open = null;
              } else if (opts.restoreLeftoverAfterNav !== undefined && open === opts.leftover) {
                // The restored thread is still open: LinkedIn keeps it and does not open the target.
              } else if (opts.staleOnMessageClick && opts.leftover) {
                open = opts.leftover;
                pollsUntilSwitch = opts.switchAfterPolls ?? Infinity;
              } else {
                open = opts.slug;
              }
            },
          }),
        };
      }
      return sentBodies;
    },
    getByText: () => sentBodies,
    frames: () => [mainFrame],
    mainFrame: () => mainFrame,
    screenshot: async () => undefined,
  };

  const handle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] },
    page,
    close: async () => undefined,
  } as unknown as SessionHandle;
  return { handle, delivered, events, bubbleRoles, pageRoles };
}

describe('PlaywrightBrowser readThread leaves no conversation in the way', () => {
  it('closes a conversation an earlier action left open before it clicks Message', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', leftover: 'abdxl' });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await browser.readThread('dana-reed', 'Dana Reed');
    expect(events.indexOf('close-click')).toBeGreaterThan(-1);
    expect(events.indexOf('close-click')).toBeLessThan(events.indexOf('message-click'));
  });

  it('closes the wrong conversation it ran into, so the next read does not meet it again', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', leftover: 'abdxl', staleOnMessageClick: true });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.readThread('dana-reed', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(events.lastIndexOf('close-click')).toBeGreaterThan(events.indexOf('message-click'));
  });
});

const msg = (n: number, direction: 'in' | 'out' = n % 2 ? 'in' : 'out'): ['in' | 'out', string] => [direction, `message ${n}`];
const batch = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));

describe('PlaywrightBrowser readThread after LinkedIn restores the previous conversation', () => {
  it('waits for the restore, closes it, and reads the right person\'s thread', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'parinay-kapoor', leftover: 'abdxl', restoreLeftoverAfterNav: 3 });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.readThreadFull('parinay-kapoor', 'Parinay Kapoor')).resolves.toMatchObject({ messages: expect.any(Array) });
    expect(events.indexOf('close-click')).toBeLessThan(events.indexOf('message-click'));
  });
});

describe('PlaywrightBrowser readThreadFull scrolls up until the stop condition holds', () => {
  const history = (): FakeHistory => ({ initial: batch(21, 30), older: [batch(11, 20), batch(1, 10)] });

  it('stops after the first parse when the stop condition already holds, and never scrolls', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    const browser = new PlaywrightBrowser(handle, tempDir());
    const seen: number[] = [];
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', { stopWhen: (m) => { seen.push(m.length); return true; } });
    expect(read.messages).toHaveLength(10);
    expect(read.reachedTop).toBe(false);
    expect(seen).toEqual([10]);
    expect(events).not.toContain('scroll-top');
  });

  it('loads older batches until the stop condition turns true', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    const browser = new PlaywrightBrowser(handle, tempDir());
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', { stopWhen: (m) => m.some((x) => x.text === 'message 12') });
    expect(read.messages).toHaveLength(20);
    expect(read.messages[0]?.text).toBe('message 11');
    expect(read.reachedTop).toBe(false);
    expect(events.filter((e) => e === 'scroll-top')).toHaveLength(1);
  });

  it('reports reachedTop when two scrolls in a row add nothing', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    const browser = new PlaywrightBrowser(handle, tempDir());
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(read.messages).toHaveLength(30);
    expect(read.reachedTop).toBe(true);
    // two scrolls load the two older batches, then two more add nothing.
    expect(events.filter((e) => e === 'scroll-top')).toHaveLength(4);
  });

  it('stops at the message cap with reachedTop false and returns what it has', async () => {
    const { handle } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    const browser = new PlaywrightBrowser(handle, tempDir());
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false, maxMessages: 20 });
    expect(read.messages).toHaveLength(20);
    expect(read.reachedTop).toBe(false);
  });

  it('stops at the step cap with reachedTop false and does not fail the read', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    const browser = new PlaywrightBrowser(handle, tempDir());
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false, maxSteps: 1 });
    expect(read.messages).toHaveLength(20);
    expect(read.reachedTop).toBe(false);
    expect(events.filter((e) => e === 'scroll-top')).toHaveLength(1);
  });

  it('stops at the default 200 message cap after the batch that crosses it', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: { initial: [msg(1)], older: [batch(1000, 1204), batch(2000, 2009)] } });
    const read = await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(read.messages).toHaveLength(206);
    expect(read.reachedTop).toBe(false);
    expect(events.filter((e) => e === 'scroll-top')).toHaveLength(1);
  });

  it('parses and evaluates a batch that renders after more than one wait, and does not call it the top', async () => {
    const seen: number[] = [];
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: { ...history(), delayTicks: 9 } });
    const read = await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', {
      stopWhen: (m) => { seen.push(m.length); return m.length >= 20; },
    });
    expect(read.messages).toHaveLength(20);
    expect(read.reachedTop).toBe(false);
    expect(seen).toEqual([10, 10, 20]);
    expect(events.filter((e) => e === 'scroll-top')).toHaveLength(2);
  });

  it('does not reach the top on idle, growth, idle: growth resets the idle count', async () => {
    const { handle } = fakeMessagingSession({ slug: 'dana-reed', history: { ...history(), loads: [false, true, false] } });
    const read = await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false, maxSteps: 3 });
    expect(read.messages).toHaveLength(20);
    expect(read.reachedTop).toBe(false);
  });

  it('reaches the top after idle, growth, idle, idle', async () => {
    const { handle } = fakeMessagingSession({ slug: 'dana-reed', history: { ...history(), loads: [false, true, false, false] } });
    const read = await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(read.messages).toHaveLength(20);
    expect(read.reachedTop).toBe(true);
  });

  it('nudges the list off the top before each scroll, so a list already at 0 still fires a scroll event', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false, maxSteps: 2 });
    expect(events.filter((e) => e === 'scroll-nudge')).toHaveLength(2);
    expect(events.indexOf('scroll-nudge')).toBeLessThan(events.indexOf('scroll-top'));
  });

  it('rethrows an error from stopWhen as it was, not as a LinkedIn page failure', async () => {
    const { handle } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    const boom = new Error('boom');
    await expect(new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => { throw boom; } })).rejects.toBe(boom);
  });

  it('defaults to a 200 message and 25 step cap', async () => {
    const older = Array.from({ length: 30 }, (_, i) => [msg(1000 + i)]);
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: { initial: [msg(1)], older } });
    const browser = new PlaywrightBrowser(handle, tempDir());
    const read = await browser.readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(read.reachedTop).toBe(false);
    expect(events.filter((e) => e === 'scroll-top')).toHaveLength(25);
    expect(read.messages).toHaveLength(26);
  });

  it('does not claim the top when the message list is not on the page', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed' });
    const read = await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(read.reachedTop).toBe(false);
    expect(events).not.toContain('scroll-top');
  });

  it('treats a list that stops loading as the top after two idle scrolls', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: { ...history(), stuck: true } });
    const read = await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(read.messages).toHaveLength(10);
    expect(read.reachedTop).toBe(true);
    expect(events.filter((e) => e === 'scroll-top')).toHaveLength(2);
  });

  it('reads only the visible window without opts, and never scrolls', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    const browser = new PlaywrightBrowser(handle, tempDir());
    const messages = await browser.readThread('dana-reed', 'Dana Reed');
    expect(messages).toHaveLength(10);
    expect(events).not.toContain('scroll-top');
    const full = await browser.readThreadFull('dana-reed', 'Dana Reed');
    expect(full.messages).toHaveLength(10);
    expect(events).not.toContain('scroll-top');
  });

  it('closes the open conversation afterward, and also when the stop condition throws mid-loop', async () => {
    const ok = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    await new PlaywrightBrowser(ok.handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(ok.events.lastIndexOf('close-click')).toBeGreaterThan(ok.events.lastIndexOf('scroll-top'));

    const bad = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    let calls = 0;
    await expect(new PlaywrightBrowser(bad.handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', {
      stopWhen: () => { calls += 1; if (calls > 1) throw new Error('boom'); return false; },
    })).rejects.toThrow('boom');
    expect(bad.events.lastIndexOf('close-click')).toBeGreaterThan(bad.events.lastIndexOf('scroll-top'));
  });

  it('never types or sends while scrolling', async () => {
    const { handle, events, delivered } = fakeMessagingSession({ slug: 'dana-reed', history: history() });
    await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(events.some((e) => e.startsWith('fill:') || e.startsWith('send:'))).toBe(false);
    expect(delivered).toEqual([]);
  });
});

describe('PlaywrightBrowser reads only the verified recipient\'s bubble', () => {
  // Another person's bubble kept open (it holds an unsent draft) sits first in the same shadow root.
  const someoneElse = (): FakeHistory => ({
    initial: [['in', 'Hey, great to connect with a fellow grad!'], ['out', 'Likewise, thanks for the note']],
    older: [[['in', 'older message from someone else'], ['out', 'older reply to someone else']]],
  });
  const target = (): FakeHistory => ({ initial: batch(21, 30), older: [batch(11, 20), batch(1, 10)] });
  const texts = (messages: Array<{ text: string }>) => messages.map((m) => m.text);

  it('reads the visible window from the target bubble only, without opts', async () => {
    const { handle } = fakeMessagingSession({ slug: 'dana-reed', history: target(), otherBubble: someoneElse() });
    const messages = await new PlaywrightBrowser(handle, tempDir()).readThread('dana-reed', 'Dana Reed');
    expect(texts(messages)).toEqual(batch(21, 30).map(([, t]) => t));
  });

  it('counts and scrolls the target bubble\'s own list, and never parses the other bubble', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed', history: target(), otherBubble: someoneElse() });
    const read = await new PlaywrightBrowser(handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false });
    expect(texts(read.messages)).toEqual(batch(1, 30).map(([, t]) => t));
    expect(read.reachedTop).toBe(true);
    expect(events.filter((e) => e === 'scroll-top')).toHaveLength(4);
    expect(events.some((e) => e.startsWith('other:'))).toBe(false);
  });

  it('fails closed when the target bubble cannot be read, instead of falling back to the whole page', async () => {
    const { handle } = fakeMessagingSession({ slug: 'dana-reed', history: target(), otherBubble: someoneElse(), bubbleUnreadable: true });
    await expect(new PlaywrightBrowser(handle, tempDir()).readThread('dana-reed', 'Dana Reed')).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
    const again = fakeMessagingSession({ slug: 'dana-reed', history: target(), otherBubble: someoneElse(), bubbleUnreadable: true });
    await expect(new PlaywrightBrowser(again.handle, tempDir()).readThreadFull('dana-reed', 'Dana Reed', { stopWhen: () => false }))
      .rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });
});

describe('PlaywrightBrowser message targeting', () => {
  it('sends to the profile it opened, not a conversation left open by the previous send', async () => {
    const { handle, delivered, events } = fakeMessagingSession({ slug: 'parinay-kapoor', leftover: 'abdxl' });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await browser.sendMessage('parinay-kapoor', 'Hey Parinay', 'Parinay Kapoor');
    expect(events).toContain('close-click');
    expect(events).not.toContain('escape');
    expect(delivered).toEqual([{ to: 'parinay-kapoor', text: 'Hey Parinay' }]);
  });

  it('refuses to type when the Message action leaves the previous thread open', async () => {
    const { handle, delivered, events } = fakeMessagingSession({
      slug: 'parinay-kapoor',
      leftover: 'abdxl',
      staleOnMessageClick: true,
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('parinay-kapoor', 'Hey Parinay', 'Parinay Kapoor'))
      .rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(events).toContain('message-click');
    expect(events.some((event) => event.startsWith('fill:'))).toBe(false);
    expect(delivered).toEqual([]);
  });

  it('waits out a stale thread, then sends to the intended recipient', async () => {
    const { handle, delivered, events } = fakeMessagingSession({
      slug: 'parinay-kapoor',
      leftover: 'abdxl',
      staleOnMessageClick: true,
      switchAfterPolls: 2,
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('parinay-kapoor', 'Hey Parinay', 'Parinay Kapoor'))
      .resolves.toMatchObject({ status: 'sent' });
    expect(events).toContain('fill:parinay-kapoor');
    expect(delivered).toEqual([{ to: 'parinay-kapoor', text: 'Hey Parinay' }]);
  });

  it('waits for LinkedIn to restore the previous conversation after the profile loads, closes it, then sends to the right person', async () => {
    const { handle, delivered, events } = fakeMessagingSession({ slug: 'parinay-kapoor', leftover: 'abdxl', restoreLeftoverAfterNav: 3 });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('parinay-kapoor', 'Hey Parinay', 'Parinay Kapoor')).resolves.toMatchObject({ status: 'sent' });
    expect(events).toContain('close-click');
    expect(events.indexOf('close-click')).toBeLessThan(events.indexOf('message-click'));
    expect(delivered).toEqual([{ to: 'parinay-kapoor', text: 'Hey Parinay' }]);
  });

  it('still sends nothing when the restored conversation cannot be closed', async () => {
    const { handle, delivered, events } = fakeMessagingSession({ slug: 'parinay-kapoor', leftover: 'abdxl', restoreLeftoverAfterNav: 3, overlayClosable: false });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('parinay-kapoor', 'Hey Parinay', 'Parinay Kapoor')).rejects.toMatchObject({ code: 'STALE_THREAD' });
    expect(events).not.toContain('message-click');
    expect(delivered).toEqual([]);
  });

  it('sends a first-time message when only the compose recipient pill names the person', async () => {
    const { handle, delivered } = fakeMessagingSession({ slug: 'nimi', newCompose: true });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('nimi', 'Hello Nimi', 'Nimi Akinroye'))
      .resolves.toMatchObject({ status: 'sent' });
    expect(delivered).toEqual([{ to: 'nimi', text: 'Hello Nimi' }]);
  });

  it('refuses a first-time compose whose recipient pill names someone else', async () => {
    const { handle, delivered, events } = fakeMessagingSession({
      slug: 'nimi',
      leftover: 'abdxl',
      staleOnMessageClick: true,
      newCompose: true,
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('nimi', 'Hello Nimi', 'Nimi Akinroye'))
      .rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(events.some((event) => event.startsWith('fill:'))).toBe(false);
    expect(delivered).toEqual([]);
  });

  it('refuses to send, and clicks nothing, when the old conversation will not close', async () => {
    const { handle, delivered, events } = fakeMessagingSession({ slug: 'parinay-kapoor', leftover: 'abdxl', overlayClosable: false });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('parinay-kapoor', 'Hey Parinay', 'Parinay Kapoor')).rejects.toMatchObject({ code: 'STALE_THREAD' });
    expect(events).toContain('close-click');
    expect(events).not.toContain('message-click');
    expect(delivered).toEqual([]);
  });

  it('refuses to send when LinkedIn lands on a different profile', async () => {
    const { handle, delivered } = fakeMessagingSession({ slug: 'parinay-kapoor', landingSlug: 'abdxl' });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('parinay-kapoor', 'Hey Parinay', 'Parinay Kapoor')).rejects.toMatchObject({ code: 'WRONG_PROFILE' });
    expect(delivered).toEqual([]);
  });

  it('keeps a screenshot of the delivered thread', async () => {
    const dir = tempDir();
    const { handle } = fakeMessagingSession({ slug: 'dana-reed' });
    const browser = new PlaywrightBrowser(handle, dir);
    await browser.sendMessage('dana-reed', 'Hello', 'Dana Reed');
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('-message-sent'))).toHaveLength(1);
  });
});

describe('PlaywrightBrowser closeOverlay', () => {
  it('closes a conversation left open by an earlier send and reports it cleared', async () => {
    const { handle, delivered, events } = fakeMessagingSession({ slug: 'dana-reed', leftover: 'abdxl' });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toEqual({
      closed: true, complete: true, remaining: 0, recipients: [], drafts: [],
    });
    expect(events).toContain('close-click');
    expect(events.some((event) => event.startsWith('goto:'))).toBe(false);
    expect(delivered).toEqual([]);
  });

  it('reports the recipient when a conversation refuses to close', async () => {
    const { handle, delivered } = fakeMessagingSession({
      slug: 'dana-reed',
      leftover: 'abdxl',
      overlayClosable: false,
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toEqual({
      closed: false,
      complete: true,
      remaining: 1,
      recipients: ['Abdul Rahman'],
      drafts: [],
    });
    expect(delivered).toEqual([]);
  });

  it('does nothing when no conversation is open', async () => {
    const { handle, events } = fakeMessagingSession({ slug: 'dana-reed' });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toEqual({
      closed: true, complete: true, remaining: 0, recipients: [], drafts: [],
    });
    expect(events).toEqual([]);
  });
});

interface FakeConversation {
  name: string;
  minimized?: boolean;
  draft?: string;
  disabled?: boolean;
}

/**
 * Models the overlay states the original single-bubble fake cannot express:
 * several conversations across two frames, a minimized bubble, a disabled close
 * control, an unsent draft, and a frame whose count fails.
 */
function fakeOverlaySession(opts: {
  main?: FakeConversation[];
  other?: FakeConversation[];
  countThrows?: boolean;
}) {
  const events: string[] = [];
  type Conv = { name: string; minimized: boolean; draft: string; disabled: boolean; open: boolean };
  const conv = (c: FakeConversation): Conv => ({
    name: c.name,
    minimized: c.minimized ?? false,
    draft: c.draft ?? '',
    disabled: c.disabled ?? false,
    open: true,
  });
  const main = (opts.main ?? []).map(conv);
  const other = (opts.other ?? []).map(conv);

  const collection = (list: Conv[]) => {
    const current = () => list.filter((c) => c.open);
    return {
      filter: () => collection(list),
      count: async () => {
        if (opts.countThrows) throw new Error('frame detached');
        return current().length;
      },
      nth: (i: number) => bubble(current()[i] as Conv),
    };
  };

  const bubble = (c: Conv) => ({
    getByRole: () => ({
      first: () => ({
        isVisible: async () => c.open,
        isEnabled: async () => !c.disabled,
        click: async () => {
          events.push(`close:${c.name}`);
          c.open = false;
        },
      }),
    }),
    locator: (selector: string) => {
      if (selector === 'header') {
        return { first: () => ({ innerText: async () => `${c.name}\nActive now` }) };
      }
      if (selector.includes('contenteditable') || selector.includes('textbox')) {
        return { first: () => ({ isVisible: async () => c.draft !== '', innerText: async () => c.draft }) };
      }
      return { allInnerTexts: async () => [] };
    },
  });

  const frame = (convs: Conv[]) => ({
    locator: (selector: string) => {
      const includeMinimized = !selector.includes(':not(');
      return collection(includeMinimized ? convs : convs.filter((c) => !c.minimized));
    },
  });

  const page = {
    frames: () => [frame(main), frame(other)],
    waitForTimeout: async () => undefined,
    keyboard: { press: async (key: string) => { events.push(`key:${key}`); } },
    screenshot: async () => undefined,
    content: async () => '<html></html>',
    url: () => 'https://www.linkedin.com/in/dana-reed/',
  };

  const handle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] },
    page,
    close: async () => undefined,
  } as unknown as SessionHandle;
  return { handle, events };
}

describe('PlaywrightBrowser closeOverlay across frames', () => {
  it('closes conversations in more than one frame', async () => {
    const { handle, events } = fakeOverlaySession({
      main: [{ name: 'Mason Bullock' }],
      other: [{ name: 'Dana Reed' }],
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toEqual({
      closed: true, complete: true, remaining: 0, recipients: [], drafts: [],
    });
    expect(events).toEqual(['close:Mason Bullock', 'close:Dana Reed']);
  });

  it('dismisses a minimized conversation instead of reporting a false success', async () => {
    const { handle, events } = fakeOverlaySession({
      main: [{ name: 'Mason Bullock', minimized: true }],
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toMatchObject({ closed: true, remaining: 0 });
    expect(events).toContain('close:Mason Bullock');
  });

  it('leaves a conversation with an unsent draft open and reports it', async () => {
    const { handle, events } = fakeOverlaySession({
      main: [{ name: 'Mason Bullock', draft: 'I wanted to follow up about' }],
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toEqual({
      closed: false,
      complete: true,
      remaining: 1,
      recipients: ['Mason Bullock'],
      drafts: ['Mason Bullock'],
    });
    expect(events).not.toContain('close:Mason Bullock');
  });

  it('still closes the other bubbles when one close control is disabled', async () => {
    const { handle, events } = fakeOverlaySession({
      main: [{ name: 'Mason Bullock', disabled: true }, { name: 'Dana Reed' }],
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toEqual({
      closed: false,
      complete: true,
      remaining: 1,
      recipients: ['Mason Bullock'],
      drafts: [],
    });
    expect(events).toContain('close:Dana Reed');
    expect(events).not.toContain('close:Mason Bullock');
    expect(events).toContain('key:Escape');
  });

  it('never presses Escape while preserving a draft', async () => {
    const { handle, events } = fakeOverlaySession({
      main: [{ name: 'Mason Bullock', draft: 'half-written' }, { name: 'Dana Reed', disabled: true }],
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toMatchObject({
      closed: false,
      drafts: ['Mason Bullock'],
    });
    expect(events).not.toContain('key:Escape');
  });

  it('never reports closed when a frame could not be counted', async () => {
    const { handle } = fakeOverlaySession({ main: [{ name: 'Mason Bullock' }], countThrows: true });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.closeOverlay()).resolves.toEqual({
      closed: false, complete: false, remaining: 0, recipients: [], drafts: [],
    });
  });
});

describe('PlaywrightBrowser writes', () => {
  it('reports already_pending without clicking when the profile is pending', async () => {
    const { handle, clicks } = fakeSession('pending-before');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'already_pending' });
    expect(clicks).toHaveLength(0);
  });

  it('reports already_connected when the profile is 1st degree', async () => {
    const { handle, clicks } = fakeSession('connected-before');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'already_connected' });
    expect(clicks).toHaveLength(0);
  });

  it('reports sent when the send click is confirmed', async () => {
    const { handle, clicks } = fakeInviteSession('dana-reed');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed', 'Hi Dana')).resolves.toEqual({ status: 'sent' });
    expect(clicks).toContain('add-note');
    expect(clicks).toContain('send');
  });

  it('reports ambiguous when the send is not confirmed', async () => {
    const { handle } = fakeInviteSession('dana-reed', { confirmed: false });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed', 'Hi Dana')).resolves.toEqual({ status: 'ambiguous' });
  });

  it('sends without a note when none is given', async () => {
    const { handle, clicks } = fakeInviteSession('dana-reed');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'sent' });
    expect(clicks).not.toContain('add-note');
    expect(clicks).toContain('send');
  });

  it("opens the dialog from the profile's own Connect control, not a stranger's carousel button", async () => {
    const { handle, clicks } = fakeInviteSession('dana-reed');
    const browser = new PlaywrightBrowser(handle, tempDir());
    await browser.sendInvite('dana-reed');
    expect(clicks).toContain('card-connect');
    expect(clicks).not.toContain('sticky-connect');
    expect(clicks).not.toContain('stranger-connect-button');
  });

  it('falls back to the top card More menu when the profile leads with Follow', async () => {
    const { handle, clicks } = fakeInviteSession('dana-reed', { connectUnderMore: true });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed', 'Hi Dana')).resolves.toEqual({ status: 'sent' });
    expect(clicks).toContain('more-button');
    expect(clicks).toContain('menu-connect');
    expect(clicks).not.toContain('stranger-connect-button');
  });

  it('finds the More button by name when the top card has no actions row (newer markup)', async () => {
    const { handle, clicks } = fakeInviteSession('dana-reed', { connectUnderMore: true, noTopCard: true });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).resolves.toEqual({ status: 'sent' });
    expect(clicks).toContain('more-button');
    expect(clicks).toContain('menu-connect');
    expect(clicks).not.toContain('stranger-connect-button');
  });

  it("never clicks a Connect item in the More menu that invites a different person", async () => {
    const { handle, clicks } = fakeInviteSession('dana-reed', {
      connectUnderMore: true, noTopCard: true, menuHref: '/preload/custom-invite/?vanityName=someone-else',
    });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed')).rejects.toMatchObject({ code: 'INVITE_UNAVAILABLE' });
    expect(clicks).not.toContain('menu-connect');
  });

  it('reports NOTE_UNAVAILABLE and sends nothing when the note box never appears', async () => {
    const { handle, clicks } = fakeInviteSession('dana-reed', { noteAvailable: false });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendInvite('dana-reed', 'Hi Dana')).rejects.toMatchObject({ code: 'NOTE_UNAVAILABLE' });
    expect(clicks).not.toContain('send');
  });

  it('raises a typed failure instead of ambiguous when the composer never opens', async () => {
    const { handle } = fakeMessagingSession({ slug: 'dana-reed', noComposer: true });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello', 'Dana Reed')).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
  });

  it('clicks the Message LINK and sends from the verified conversation bubble', async () => {
    const { handle, pageRoles, bubbleRoles } = fakeMessagingSession({ slug: 'dana-reed' });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello', 'Dana Reed')).resolves.toMatchObject({ status: 'sent' });
    expect(pageRoles).toContain('link');
    expect(pageRoles).not.toContain('button');
    expect(bubbleRoles).toContain('button');
  });

  it('does not confirm a send because an earlier message shares its first 40 characters', async () => {
    const earlier = 'Hi Dana, I saw the platform team posting and wanted to ask about the Staff role (v1).';
    const next = 'Hi Dana, I saw the platform team posting and wanted to ask about the Staff role (v2).';
    expect(earlier.slice(0, 40)).toBe(next.slice(0, 40));
    const unconfirmed = fakeMessagingSession({ slug: 'dana-reed', priorBodies: [earlier], confirm: false });
    await expect(new PlaywrightBrowser(unconfirmed.handle, tempDir()).sendMessage('dana-reed', next, 'Dana Reed'))
      .resolves.toMatchObject({ status: 'ambiguous' });
    const confirmed = fakeMessagingSession({ slug: 'dana-reed', priorBodies: [earlier] });
    await expect(new PlaywrightBrowser(confirmed.handle, tempDir()).sendMessage('dana-reed', next, 'Dana Reed'))
      .resolves.toMatchObject({ status: 'sent' });
  });

  it('does not confirm a send because the same text is already in the thread', async () => {
    const unconfirmed = fakeMessagingSession({ slug: 'dana-reed', priorBodies: ['Hello  Dana'], confirm: false });
    await expect(new PlaywrightBrowser(unconfirmed.handle, tempDir()).sendMessage('dana-reed', 'Hello Dana', 'Dana Reed'))
      .resolves.toMatchObject({ status: 'ambiguous' });
    // Delivered a second time: the count goes up, so it is confirmed.
    const confirmed = fakeMessagingSession({ slug: 'dana-reed', priorBodies: ['Hello Dana'] });
    await expect(new PlaywrightBrowser(confirmed.handle, tempDir()).sendMessage('dana-reed', 'Hello Dana', 'Dana Reed'))
      .resolves.toMatchObject({ status: 'sent' });
  });

  it('refuses to click when the thread cannot be read first', async () => {
    const { handle, delivered } = fakeMessagingSession({ slug: 'dana-reed', bodiesUnreadable: true });
    await expect(new PlaywrightBrowser(handle, tempDir()).sendMessage('dana-reed', 'Hello', 'Dana Reed'))
      .rejects.toMatchObject({ code: 'SELECTOR_FAILED', details: { step: 'message-precheck' } });
    expect(delivered).toEqual([]);
  });

  it('reports ambiguous when the message send is not confirmed', async () => {
    const { handle } = fakeMessagingSession({ slug: 'dana-reed', confirm: false });
    const browser = new PlaywrightBrowser(handle, tempDir());
    await expect(browser.sendMessage('dana-reed', 'Hello', 'Dana Reed')).resolves.toMatchObject({ status: 'ambiguous' });
  });
});
