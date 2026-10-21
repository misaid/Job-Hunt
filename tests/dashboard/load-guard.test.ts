import { describe, it, expect } from 'vitest';

describe('runtime load guard', () => {
  it('loads the server module without a SyntaxError', async () => {
    const { startDashboardServer } = await import('../../src/dashboard/server.js');
    expect(typeof startDashboardServer).toBe('function');
  });
});
