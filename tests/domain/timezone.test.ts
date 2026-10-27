import { describe, expect, it } from 'vitest';
import { assertTimeZone, hourInZone } from '../../src/domain/timezone.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import { isQuietHours } from '../../src/domain/pacing.js';

describe('hourInZone', () => {
  it('uses the requested zone, not the host zone', () => {
    expect(hourInZone(new Date('2026-10-26T02:00:00Z'), 'America/Vancouver')).toBe(19);
    expect(hourInZone(new Date('2026-10-26T02:00:00Z'), 'UTC')).toBe(2);
  });

  it('falls back to the host zone for an empty setting', () => {
    expect(hourInZone(new Date('2026-10-26T02:00:00Z'), '')).toBe(new Date('2026-10-26T02:00:00Z').getHours());
  });
});

describe('assertTimeZone', () => {
  it('accepts a real IANA zone and an empty host setting', () => {
    expect(() => assertTimeZone('America/Edmonton')).not.toThrow();
    expect(() => assertTimeZone('')).not.toThrow();
  });

  it('rejects an unknown zone with INVALID_INPUT', () => {
    expect(() => assertTimeZone('Mars/Olympus_Mons')).toThrow(/timezone/i);
  });
});

describe('timezone-aware quiet hours', () => {
  it('reads the hour in the configured zone', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      quietHoursEnabled: true,
      quietHoursStartHour: 22,
      quietHoursEndHour: 7,
      timezone: 'America/Vancouver',
    };
    // 02:00 UTC = 19:00 in Vancouver: outside the window.
    expect(isQuietHours(settings, new Date('2026-10-26T02:00:00Z'))).toBe(false);
    // 07:00 UTC = 00:00 in Vancouver: inside the window.
    expect(isQuietHours(settings, new Date('2026-10-26T07:00:00Z'))).toBe(true);
  });
});
