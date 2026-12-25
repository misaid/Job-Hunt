export function statusLabel(value: string): string {
  const spaced = value.replace(/_/g, ' ').trim();
  return spaced === '' ? spaced : `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
}

export function variantLabel(name: string): string {
  const cleaned = name.replace(/\s*[—–]\s*/g, ', ').replace(/\s+-\s+/g, ', ').replace(/\s+/g, ' ').trim();
  return cleaned === '' ? cleaned : `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}`;
}
