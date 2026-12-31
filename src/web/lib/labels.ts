import { formatCount } from './format.js';

export function statusLabel(value: string): string {
  const spaced = value.replace(/_/g, ' ').trim();
  return spaced === '' ? spaced : `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
}

export function variantLabel(name: string): string {
  const cleaned = name.replace(/\s*[—–]\s*/g, ', ').replace(/\s+-\s+/g, ', ').replace(/\s+/g, ' ').trim();
  return cleaned === '' ? cleaned : `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}`;
}

export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

export function degreeLabel(degree: number | null): string | null {
  return degree === null ? null : `${ordinal(degree)} degree`;
}

export function campaignNextStep({ replied, toGreet, accepted, contacted }: { replied: number; toGreet: number; accepted: number; contacted: number }): string {
  if (replied > 0) return `${formatCount(replied)} replied`;
  if (toGreet > 0) return `${formatCount(toGreet)} ${accepted === 0 ? 'connected' : 'accepted'}, say hi`;
  if (accepted > 0) return `${formatCount(accepted)} messaged`;
  return contacted > 0 ? `${formatCount(contacted)} waiting` : 'Ready to contact';
}
