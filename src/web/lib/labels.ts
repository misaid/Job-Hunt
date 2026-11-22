/** "not_reached_out" -> "Not reached out". The one way a raw status or enum value becomes UI text. */
export function statusLabel(value: string): string {
  const spaced = value.replace(/_/g, ' ').trim();
  return spaced === '' ? spaced : `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
}

/** A stored variant name as UI text: no dashes as punctuation, sentence-case first letter. */
export function variantLabel(name: string): string {
  const cleaned = name.replace(/\s*[—–]\s*/g, ', ').replace(/\s+-\s+/g, ', ').replace(/\s+/g, ' ').trim();
  return cleaned === '' ? cleaned : `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}`;
}
