import { defineConfig } from 'vite';

/**
 * Vite-Konfiguration.
 *
 * `host: '0.0.0.0'` macht den Entwicklungsserver im LAN erreichbar, damit auch
 * das Handy oder der zweite PC mitspielen kann.
 */
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
  },
  // Die shared-Quellen liegen als TypeScript vor und werden mit transpiliert
  optimizeDeps: {
    exclude: ['@arena/shared'],
  },
});
