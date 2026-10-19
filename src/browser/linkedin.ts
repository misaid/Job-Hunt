export const LINKEDIN = {
  base: 'https://www.linkedin.com',
  feed: 'https://www.linkedin.com/feed/',
  login: 'https://www.linkedin.com/login',
  profile: (slug: string) => `https://www.linkedin.com/in/${encodeURIComponent(slug)}/`,
  searchPeople: (company: string, firstDegreeOnly: boolean) =>
    `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(company)}` +
    `&origin=FACETED_SEARCH${firstDegreeOnly ? '&network=%5B%22F%22%5D' : ''}`,
  invitationManager: 'https://www.linkedin.com/mynetwork/invitation-manager/',
} as const;
