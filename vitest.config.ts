import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Tests must not depend on the machine's timezone or locale.
process.env.TZ = 'UTC';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src/web') }, extensions: ['.ts', '.tsx', '.js', '.jsx'] },
  test: { include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'], environment: 'node', restoreMocks: true, unstubGlobals: true, env: { TZ: 'UTC', LC_ALL: 'en_US.UTF-8' } },
});
