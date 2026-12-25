/** Apply Profile answers about identity and status; they stay out of tool results, exports and the change log. */
export const PRIVATE_PROFILE_KEYS = [
  'citizenship', 'nationality', 'securityClearance', 'gender', 'race', 'veteran', 'disability', 'sexualOrientation', 'transgender', 'pronouns',
] as const;
