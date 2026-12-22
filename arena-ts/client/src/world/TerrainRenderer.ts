import * as THREE from 'three';

import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import { OPEN_WORLD } from '@arena/shared/config/GameConfig';

/**
 * Farbpalette der offenen Welt.
 *
 * Die Grenzen kommen aus `OPEN_WORLD`: dieselben Zahlen, mit denen der
 * Generator Seen, Huegel und Gipfel baut. Dadurch liegt Sand genau am Ufer und
 * Schnee genau auf den Gipfeln - Farbe und Form koennen nicht auseinander
 * laufen.
 */
const BIOME = {
  sand: new THREE.Color(0xd9c48c),
  sandWet: new THREE.Color(0x9c8f63),
  mud: new THREE.Color(0x4a5540),
  grass: new THREE.Color(0x5aa83a),
  grassDry: new THREE.Color(0x86a34a),
  grassDark: new THREE.Color(0x2f7a2c),
  /** Leuchtende Rasenkante auf der Klippenkrone */
  grassEdge: new THREE.Color(0xa8ff5e),
  rock: new THREE.Color(0x767d86),
  rockDark: new THREE.Color(0x4e545c),
  /** Schachbrett-Fels: helle und dunkle Erdschicht */
  // Warme Erde statt kaltem Grau: dieselbe Schachbrett-Stilisierung wie die
  // Plateau-Klippen, damit Gelaende und Arena wie eine Landschaft wirken.
  cliffRock: new THREE.Color(0xa17a56),
  cliffEarth: new THREE.Color(0x6f4c34),
  snow: new THREE.Color(0xf3f7fc),
} as const;

/** Ab dieser Hoehe wird es felsig (Huegelgrenze). */
const ROCK_LINE = OPEN_WORLD.hillHeight;
/** Ab dieser Hoehe liegt Schnee. */
const SNOW_LINE = 36;
const SNOW_FULL = 44;
/** Sandstrand: so hoch ueber dem Wasser liegt der trockene Streifen. */
const BEACH_LINE = 1.8;

/** Kleiner, deterministischer Helligkeitsversatz pro Stuetzpunkt. */
function shadeAt(ix: number, iz: number): number {
  let hash = Math.imul(ix + 1, 0x27d4eb2d) ^ Math.imul(iz + 1, 0x165667b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b) >>> 0;
  return ((hash >>> 8) & 0xff) / 255;
}

/**
 * Biompfarbe eines Gelaendepunkts.
 *
 * Reihenfolge ist Absicht: Wasser schlaegt alles (Seegrund), dann kommt die
 * Steilheit (Fels haelt keinen Schnee), dann die Hoehenbaender. So entstehen
 * Sandstraende am Ufer, saftiges Gras in den Huegeln, grauer Fels an den
 * Haengen und weisser Schnee auf den Gipfeln.
 */
export function terrainColorAt(
  height: number,
  slope: number,
  variation: number,
  out: THREE.Color,
  x = 0,
  z = 0
): THREE.Color {
  const waterLevel = OPEN_WORLD.waterLevel;

  // --- Seegrund ---
  if (height < waterLevel + 0.35) {
    const depth = THREE.MathUtils.clamp((waterLevel - height) / 6, 0, 1);
    out.copy(BIOME.sandWet).lerp(BIOME.mud, depth);
    return out.multiplyScalar(1 + variation * 0.08);
  }

  // --- Strand ---
  if (height < BEACH_LINE) {
    const blend = THREE.MathUtils.smoothstep(height, waterLevel + 0.35, BEACH_LINE);
    out.copy(BIOME.sand).lerp(BIOME.grass, blend * 0.45);
    // Steile Uferboeschung ist Fels, nicht Sand
    if (slope > 0.9) out.lerp(BIOME.rock, THREE.MathUtils.clamp((slope - 0.9) / 0.7, 0, 0.8));
    return out.multiplyScalar(1 + variation * 0.1);
  }

  // --- Gras (Huegel) ---
  if (height < ROCK_LINE) {
    const dry = THREE.MathUtils.clamp((height - 3) / (ROCK_LINE - 3), 0, 1);
    out.copy(BIOME.grass).lerp(BIOME.grassDry, dry * 0.35);
    out.lerp(BIOME.grassDark, (1 - dry) * 0.18 * (0.5 + variation));

    // Leuchtende Rasenkante: direkt auf der Klippenkrone sitzt ein heller
    // Streifen. Er markiert begehbare Plateaus und Kanten von weitem.
    if (slope > 0.5 && slope <= 1.05) {
      const rim = THREE.MathUtils.smoothstep(slope, 0.5, 1.05);
      out.lerp(BIOME.grassEdge, rim * 0.7);
    }

    // Echte Klippe: Schachbrett aus Fels und Erde statt glattem Grau
    if (slope > 1.05) {
      const checker = ((Math.floor(x / 4) + Math.floor(z / 4)) & 1) === 0;
      out.copy(checker ? BIOME.cliffRock : BIOME.cliffEarth);
      return out.multiplyScalar(1 + variation * 0.14);
    }

    if (slope > 0.55) {
      out.lerp(BIOME.rock, THREE.MathUtils.clamp((slope - 0.55) / 0.75, 0, 0.85));
    }
    return out.multiplyScalar(1 + variation * 0.12);
  }

  // --- Fels und Schnee (Berge) ---
  const rockMix = THREE.MathUtils.clamp((height - ROCK_LINE) / 10, 0, 1);
  out.copy(BIOME.rock).lerp(BIOME.rockDark, rockMix * 0.6 + variation * 0.15);

  // Steile Bergwand: dieselbe Schachbrett-Stilisierung wie an den Huegelklippen
  if (slope > 1.05) {
    const checker = ((Math.floor(x / 4) + Math.floor(z / 4)) & 1) === 0;
    out.copy(checker ? BIOME.cliffRock : BIOME.cliffEarth);
    return out.multiplyScalar(1 + variation * 0.12);
  }

  // Schnee ab der Schneegrenze, aber nicht an senkrechten Waenden
  if (height > SNOW_LINE) {
    const snow = THREE.MathUtils.clamp((height - SNOW_LINE) / (SNOW_FULL - SNOW_LINE), 0, 1);
    const stick = THREE.MathUtils.clamp(1 - (slope - 0.85) / 0.8, 0, 1);
    out.lerp(BIOME.snow, snow * stick);
  }

  return out.multiplyScalar(1 + variation * 0.08);
}

/** Ein Rechteck in Weltkoordinaten (eine Chunk-Flaeche). */
export interface ChunkBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/**
 * TerrainRenderer - die Geometrie eines Gelaende-Chunks.
 *
 * Jeder Chunk bekommt seine eigene `PlaneGeometry` mit Stuetzpunkten im
 * 2-m-Raster. Die Hoehen kommen aus **derselben** `TerrainGenerator`-Karte, aus
 * der auch die Rapier-Heightfields gebaut werden - Client-Darstellung und
 * Physik koennen deshalb nicht auseinander laufen.
 *
 * Die Klasse liefert nur die fertige, bereits in Weltkoordinaten gebackene
 * Geometrie. Gezeichnet wird sie vom `TerrainBatch`, der die Chunks einer
 * Reihe zu **einem** Mesh verschmilzt: 25 Chunks waeren sonst 25 Draw-Calls
 * fuer dasselbe Material (siehe `world/TerrainBatch.ts`).
 */
export class TerrainRenderer {
  private geometry: THREE.BufferGeometry | null = null;

  constructor(
    private readonly terrain: TerrainGenerator,
    private readonly bounds: ChunkBounds,
    /** Rasterweite der Stuetzpunkte in Metern */
    private readonly cellSize = 2
  ) {}

  /**
   * Geometrie des Chunks in Weltkoordinaten.
   *
   * `null`, wenn die Flaeche zu klein ist. Der Aufrufer besitzt die Geometrie
   * und raeumt sie mit `dispose()` wieder weg.
   */
  public build(): THREE.BufferGeometry | null {
    const width = this.bounds.maxX - this.bounds.minX;
    const depth = this.bounds.maxZ - this.bounds.minZ;
    if (width <= 0.5 || depth <= 0.5) return null;

    const segmentsX = Math.max(2, Math.round(width / this.cellSize));
    const segmentsZ = Math.max(2, Math.round(depth / this.cellSize));
    const centerX = (this.bounds.minX + this.bounds.maxX) / 2;
    const centerZ = (this.bounds.minZ + this.bounds.maxZ) / 2;

    const geometry = new THREE.PlaneGeometry(width, depth, segmentsX, segmentsZ);
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(position.count * 3);
    const color = new THREE.Color();
    const column = segmentsX + 1;

    for (let index = 0; index < position.count; index += 1) {
      // PlaneGeometry liegt in der XY-Ebene; nach der Drehung um -90 Grad zeigt
      // +Y nach -Z. Die Hoehe wird auf die lokale Z-Achse geschrieben.
      const localX = position.getX(index);
      const localY = position.getY(index);
      const worldX = localX + centerX;
      const worldZ = -localY + centerZ;

      const height = this.terrain.getHeightAt(worldX, worldZ);
      position.setZ(index, height);

      const ix = index % column;
      const iz = Math.floor(index / column);
      terrainColorAt(
        height,
        this.terrain.getSlopeAt(worldX, worldZ),
        shadeAt(ix + Math.round(this.bounds.minX), iz + Math.round(this.bounds.minZ)) - 0.5,
        color,
        worldX,
        worldZ
      );

      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
    }

    position.needsUpdate = true;
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();

    // Weltkoordinaten einbacken: dieselbe Lage, die vorher das Mesh ueber
    // `position` und `rotation.x = -90 Grad` hatte. Damit lassen sich die
    // Chunks ohne Zwischen-Objekte verschmelzen.
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(centerX, 0, centerZ);
    geometry.computeBoundingSphere();

    this.geometry = geometry;
    return geometry;
  }

  public get boundsOfChunk(): ChunkBounds {
    return this.bounds;
  }

  public dispose(): void {
    this.geometry?.dispose();
    this.geometry = null;
  }
}
