import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(__dirname, 'src/web'),
  base: '/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src/web') } },
  esbuild: { jsx: 'automatic' },
  build: { outDir: path.resolve(__dirname, 'dist/web'), emptyOutDir: true },
  // The dashboard checks Host and Origin, so the dev proxy presents itself as the dashboard's own origin.
  server: { port: 5173, proxy: Object.fromEntries(['/api', '/media'].map((route) => [route, {
    target: 'http://127.0.0.1:8787',
    changeOrigin: true,
    configure: (proxy: { on: (event: 'proxyReq', handler: (req: { setHeader(name: string, value: string): void }) => void) => void }) => {
      proxy.on('proxyReq', (req) => req.setHeader('origin', 'http://127.0.0.1:8787'));
    },
  }])) },
});
