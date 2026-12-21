import { defineConfig } from 'vite';

/**
 * Wohin der Raum-Browser greift: derselbe Rechner, auf dem der Colyseus-Server
 * laeuft. `VITE_SERVER_URL` darf auf eine andere Maschine zeigen - dann muss
 * auch der Proxy mitziehen.
 */
const ROOM_API_TARGET = (process.env.VITE_SERVER_URL ?? 'ws://127.0.0.1:2567')
  .replace(/^ws(s?):\/\//i, 'http$1://')
  .replace(/\/+$/, '');

/**
 * `/rooms` ueber den Vite-Server weiterreichen.
 *
 * Die Raumliste kommt als HTTP-JSON vom Spielserver. Ueber den Proxy ist die
 * Anfrage **gleicher Herkunft** - damit kann weder CORS noch ein alter Server
 * ohne CORS-Kopfzeilen den Lobby-Browser blockieren (im Browser sah das sonst
 * aus wie "Failed to fetch"). `NetworkManager.getAvailableRooms()` fragt
 * zuerst diesen Weg und faellt sonst auf den Server direkt zurueck.
 */
const roomApiProxy = {
  '/rooms': { target: ROOM_API_TARGET, changeOrigin: true },
};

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
    proxy: roomApiProxy,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    proxy: roomApiProxy,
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
