/**
 * Alter Pfad, neuer Ort.
 *
 * Der Gelaende-Renderer ist mit der offenen Welt nach `client/src/world/`
 * umgezogen: `world/TerrainRenderer.ts` zeichnet einen 64-m-Chunk,
 * `world/ChunkManager.ts` laedt die Chunks um den Spieler. Diese Datei bleibt
 * nur, damit alte Importe weiter funktionieren.
 */
export { TerrainRenderer, terrainColorAt, type ChunkBounds } from '../world/TerrainRenderer.ts';
