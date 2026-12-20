/**
 * ArenaBuilder - Platzhalter fuer die fruehere, feste Arena.
 *
 * Die sichtbare Welt kommt seit der seed-basierten 120-m-Karte aus
 * `client/src/map/WorldRenderer.ts`. Statt zwei Builder zu pflegen, reicht
 * diese Datei den neuen Namen weiter: bestehende Importe bleiben gueltig, und
 * es gibt weiterhin nur **eine** Stelle, die Meshes aus der Karte baut.
 *
 * Die alte Arena selbst (`shared/map/ArenaLayout.ts`) bleibt fuer Werkzeuge und
 * Tests erhalten (`pnpm test:map`, `pnpm test:arena-nav`).
 */

export { WorldRenderer as ArenaBuilder } from '../map/WorldRenderer.ts';
