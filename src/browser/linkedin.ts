export const LINKEDIN = {
  base: 'https://www.linkedin.com',
  feed: 'https://www.linkedin.com/feed/',
  login: 'https://www.linkedin.com/login',
  profile: (slug: string) => `https://www.linkedin.com/in/${encodeURIComponent(slug)}/`,
  profileActivity: (slug: string) => `https://www.linkedin.com/in/${encodeURIComponent(slug)}/recent-activity/all/`,
  searchPeople: (companyId: string, firstDegreeOnly: boolean, page: number) =>
    `https://www.linkedin.com/search/results/people/?currentCompany=${encodeURIComponent(`["${companyId}"]`)}` +
    `&origin=FACETED_SEARCH${firstDegreeOnly ? '&network=%5B%22F%22%5D' : ''}${page > 1 ? `&page=${page}` : ''}`,
  companyLookup: (term: string) =>
    `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(term)}`,
  companyPage: (slug: string) => `https://www.linkedin.com/company/${encodeURIComponent(slug)}/`,
  /**
   * LinkedIn's job search ignores a free-text `location` (it redirects to /jobs/search-results/ and falls back
   * to the account's saved city), so the place is passed as the `geoId` that `geoLookup` returns. `distance` is
   * in miles. LinkedIn no longer sorts by most recent, so recency comes from `f_TPR` (posted within N days, in
   * seconds) and `start` pages through the results. `f_WT` and `f_TPR` may still be dropped by a redirect, so the
   * caller enforces both itself and orders the cards itself.
   */
  jobsSearch: (keywords: string, geoId: string, postedWithinDays: number, start = 0) =>
    `https://www.linkedin.com/jobs/search-results/?keywords=${encodeURIComponent(keywords)}` +
    `&geoId=${encodeURIComponent(geoId)}&distance=25&f_WT=1%2C3&f_TPR=r${postedWithinDays * 86_400}` +
    (start > 0 ? `&start=${start}` : ''),
  /** LinkedIn's own place lookup (the one behind the location box): a JSON list of { id, displayName }. */
  geoLookup: (query: string) =>
    `https://www.linkedin.com/jobs-guest/api/typeaheadHits?origin=jserp&typeaheadType=GEO&query=${encodeURIComponent(query)}`,
  invitationManager: 'https://www.linkedin.com/mynetwork/invitation-manager/',
  connections: 'https://www.linkedin.com/mynetwork/invite-connect/connections/',
} as const;

export const SELECTORS = {
  /**
   * The profile's own Connect control is an ANCHOR scoped to the person's vanity
   * name, not a button. Matching `role=button` + `/connect/i` instead finds the
   * "People also viewed" rail, i.e. a stranger's button.
   */
  connectControl: (slug: string) =>
    `a[href*="custom-invite"][href*="vanityName=${slug}"], ` +
    // Current markup: an anchor named "Invite NAME to connect" whose href is the profile itself.
    `a[aria-label^="Invite "][aria-label$=" to connect" i][href*="/in/${slug}/"], ` +
    `a[aria-label^="Invite "][aria-label$=" to connect" i][href*="/in/${slug}?"], ` +
    `a[aria-label^="Invite "][aria-label$=" to connect" i][href$="/in/${slug}"]`,
  /**
   * The profile top card's action row, when LinkedIn still renders it with this
   * class. A profile that leads with Follow has no Connect anchor at all:
   * Connect is an item in the More menu. Newer markup has obfuscated class
   * names and no such row, so the More trigger is then found by its exact name.
   */
  profileActions: '.pvs-profile-actions',
  /**
   * The More trigger, by its exact accessible name ("More" or "More actions").
   * "More options" and "… more" buttons on posts and other people's cards never
   * match.
   */
  moreButton: /^more(\s+actions)?$/i,
  /** The dropdown a More trigger opens. */
  dropdownMenu: '.artdeco-dropdown__content, [role="menu"]',
  /** A clickable entry inside that dropdown. */
  dropdownItem: '[role="menuitem"], [role="button"], a, .artdeco-dropdown__item',
  /** The Connect entry inside the More dropdown. */
  connectMenuItem: /^\s*(?:connect|invite\b.*\bto connect)\s*$/i,
  /** The invitation dialog the Connect control opens. */
  inviteDialog: 'div.send-invite, div[aria-labelledby="send-invite-modal"], dialog[open][aria-labelledby="dialog-header"]',
  /** The dialog LinkedIn shows instead of "Add a note" when it wants the person's email to connect. */
  inviteEmailGate: /enter their email|verify this member knows you|email address needed/i,
  pendingBadge: /pending/i,
  addNoteButton: /add a note/i,
  noteTextarea: 'textarea[name="message"], div[role="dialog"] textarea',
  /** Matches both "Send" (with a note) and "Send without a note". */
  sendButton: /^send/i,
  messageButton: /^message$/i,
  messageEditor: 'div[contenteditable="true"][role="textbox"], div.msg-form__contenteditable[contenteditable="true"], [contenteditable="true"]',
  /**
   * A conversation that is open right now. LinkedIn keeps this overlay mounted
   * after a send, so a composer found after navigating to a new profile may still
   * belong to the previous recipient. Minimised bubbles are excluded: they hold
   * no editor and are normal between sends.
   */
  conversationBubble: '.msg-overlay-conversation-bubble:not(.msg-overlay-conversation-bubble--is-minimized)',
  /**
   * Every conversation bubble, minimized included. `closeOverlay` uses this so a
   * minimized thread is dismissed and reported instead of being silently left
   * behind; the send precheck keeps the narrower selector above.
   */
  allConversationBubble: '.msg-overlay-conversation-bubble',
  /** The header control that dismisses a whole conversation, not just the draft. */
  closeConversationButton: /close your .*conversation/i,
  /** A delivered message body. Drafts live in the editor, never here. */
  sentMessageBody: '.msg-s-event-listitem__body',
  /**
   * The open conversation's message list inside the #interop-outlet shadow root (see tests/fixtures/thread-overlay.html),
   * the scrollable wrapper that holds it, and one entry of it. Older messages load when the wrapper is scrolled to the top.
   * Unverified against live LinkedIn: the wrapper class is assumed from the page's naming, the fixture has only the list.
   */
  messageList: '.msg-s-message-list-content',
  messageListScroller: '.msg-s-message-list',
  messageListItem: '.msg-s-message-list__event',
  /** Recipient pills inside a brand-new compose (the header only says "New message"). */
  composeRecipients: '.msg-connections-typeahead__added-recipients button.artdeco-pill',
  dialog: 'div[role="dialog"]',
  toast: '[role="alert"], .artdeco-toast-item',
} as const;
