/** Apply Profile answers about identity and status; they stay out of tool results, exports and the change log. */
export const PRIVATE_PROFILE_KEYS = [
  'citizenship', 'nationality', 'securityClearance', 'gender', 'race', 'veteran', 'disability', 'sexualOrientation', 'transgender', 'pronouns',
] as const;

const PRIVATE_KEY_SET: ReadonlySet<string> = new Set(PRIVATE_PROFILE_KEYS);

/** Copy of a JSON-like value with the private answers replaced by a marker, at any depth. */
export function hideInRecord(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideInRecord);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, PRIVATE_KEY_SET.has(key) ? '[private]' : hideInRecord(item)]));
}

/** The same for a JSON string such as a tool call's arguments; text that is not JSON is returned unchanged unless it names a private key. */
export function hideInJsonText(text: string): string {
  try {
    return JSON.stringify(hideInRecord(JSON.parse(text)));
  } catch {
    return PRIVATE_PROFILE_KEYS.some((key) => text.includes(key)) ? '[private]' : text;
  }
}
