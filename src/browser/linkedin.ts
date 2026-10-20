export const LINKEDIN = {
  base: 'https://www.linkedin.com',
  feed: 'https://www.linkedin.com/feed/',
  login: 'https://www.linkedin.com/login',
  profile: (slug: string) => `https://www.linkedin.com/in/${encodeURIComponent(slug)}/`,
  searchPeople: (companyId: string, firstDegreeOnly: boolean, page: number) =>
    `https://www.linkedin.com/search/results/people/?currentCompany=${encodeURIComponent(`["${companyId}"]`)}` +
    `&origin=FACETED_SEARCH${firstDegreeOnly ? '&network=%5B%22F%22%5D' : ''}${page > 1 ? `&page=${page}` : ''}`,
  companyLookup: (term: string) =>
    `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(term)}`,
  companyPage: (slug: string) => `https://www.linkedin.com/company/${encodeURIComponent(slug)}/`,
  jobsSearch: (keywords: string, location: string) =>
    `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(keywords)}` +
    `&location=${encodeURIComponent(location)}&f_WT=1%2C3&sortBy=DD`,
  invitationManager: 'https://www.linkedin.com/mynetwork/invitation-manager/',
} as const;

export const SELECTORS = {
  connectButton: /connect/i,
  pendingBadge: /pending/i,
  addNoteButton: /add a note/i,
  noteTextarea: 'textarea[name="message"], div[role="dialog"] textarea',
  sendButton: /^send$/i,
  messageButton: /^message$/i,
  messageEditor: 'div[contenteditable="true"][role="textbox"], div.msg-form__contenteditable[contenteditable="true"], [contenteditable="true"]',
  dialog: 'div[role="dialog"]',
  toast: '[role="alert"], .artdeco-toast-item',
} as const;
