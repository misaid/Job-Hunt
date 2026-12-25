import { describe, expect, it } from 'vitest';
import { LOGIN_STEPS } from '../src/errors.js';

describe('login remedies', () => {
  it('point at the Chrome profile that has the extension, not a removed CLI command', () => {
    expect(LOGIN_STEPS).toContain('jobhunt extension');
    expect(LOGIN_STEPS).not.toContain('jobhunt login');
  });
});
