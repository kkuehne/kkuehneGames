import * as THREE from 'three';

import type { ArenaMap, MapLane } from '@arena/shared/map/MapTemplates';
import { TERRAIN_RESOLUTION, type TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

/** Farbpalette der Landschaft. */
const COLORS = {
  grass: new THREE.Color(0x4e7a3c),
  grassDry: new THREE.Color(0x7f8a48),
  grassDark: new THREE.Color(0x39602f),
  sand: new THREE.Color(0xc2a878),
  dirt: new THREE.Color(0x6a5a42),
  rock: new THREE.Color(0x737a82),
  rockDark: new THREE.Color(0x565d66),
} as const;

/** Abstand eines Punktes zu einem Rechteck (0 = innen). */
function distanceToRect(x: number, z: number, rect: MapLane): number {
  const dx = x < rect.minX ? rect.minX - x : x > rect.maxX ? x - rect.maxX : 0;
  const dz = z < rect.minZ ? rect.minZ - z : z > rect.maxZ ? z - rect.maxZ : 0;
  return Math.hypot(dx, dz);
}

/** Kleiner, deterministischer Helligkeitsversatz pro Stuetzpunkt. */
function shadeAt(ix: number, iz: number): number {
  let hash = Math.imul(ix + 1, 0x27d4eb2d) ^ Math.imul(iz + 1, 0x165667b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b) >>> 0;
  return ((hash >>> 8) & 0xff) / 255;
}

/**
 * TerrainRenderer - zeichnet die Landschaft der aktuellen Karte.
 *
 * Das Mesh ist eine `PlaneGeometry` mit 64 x 64 Feldern; jeder Stuetzpunkt
 * bekommt seine Hoehe aus dem `TerrainGenerator` - also aus **derselben**
 * Hoehenkarte, aus der auch das Rapier-Heightfield gebaut wird. Danach
 * berechnet `computeVertexNormals()` die Beleuchtung, und eine Vertex-Farbe
 * faerbt nach Hoehe und Neigung:
 *
 * - **Gras** in der Ebene (mit leichter Hoehenvariation),
 * - **Sand** auf den Laufwegen (die eingeebneten Pfade),
 * - **grauer Fels** an steilen Haengen ueber etwa 30 Grad,
 * - **feuchte Erde** in den Senken.
 *
 * Schatten: das Gelaende empfaengt die Schatten von Bauwerken und Baeumen und
 * wirft selbst welche - Huegel im Gegenlicht bleiben dadurch lesbar.
 */
export class TerrainRenderer {
  private mesh: THREE.Mesh | null = null;
  private geometry: THREE.BufferGeometry | null = null;
  private material: THREE.MeshStandardMaterial | null = null;
  private texture: THREE.CanvasTexture | null = null;
  private readonly skirt: THREE.Mesh[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly map: ArenaMap,
    private readonly terrain: TerrainGenerator
  ) {}

  public build(): void {
    const size = this.map.halfSize * 2;
    const segments = Math.max(8, Math.min(TERRAIN_RESOLUTION, this.terrain.resolution));

    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(position.count * 3);
    const color = new THREE.Color();
    const point = new THREE.Vector3();

    for (let index = 0; index < position.count; index += 1) {
      // PlaneGeometry liegt in der XY-Ebene; nach der Drehung um -90 Grad
      // zeigt +Y nach -Z. Die Hoehe wird auf die lokale Z-Achse geschrieben.
      const localX = position.getX(index);
      const localY = position.getY(index);
      const worldX = localX;
      const worldZ = -localY;

      const height = this.terrain.getHeightAt(worldX, worldZ);
      position.setZ(index, height);

      point.set(worldX, height, worldZ);
      this.colorAt(point, index, geometry.parameters.widthSegments + 1, color);
      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
    }

    position.needsUpdate = true;
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    this.texture = this.groundTexture();
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.texture,
      roughness: 0.96,
      metalness: 0.02,
    });

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.name = 'terrain';
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();

    this.geometry = geometry;
    this.mesh = mesh;
    this.scene.add(mesh);

    this.buildSkirt(size);
  }

  /**
   * Dunkler Rand unter der Kante: die Landschaft endet sonst im Nichts.
   * Die Wangen reichen von der tiefsten Senke bis auf Hoehe 0 und verstecken
   * nur den Blick unter die Karte - sie liegen nicht auf dem Gelaende.
   */
  private buildSkirt(size: number): void {
    const material = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 1, metalness: 0 });
    this.materials.push(material);

    const height = 2.6;
    const thickness = 0.6;
    const y = -height / 2;
    const edge = size / 2 + thickness / 2;

    const across = this.keep(new THREE.BoxGeometry(size + thickness * 2, height, thickness));
    const along = this.keep(new THREE.BoxGeometry(thickness, height, size + thickness * 2));

    const spots: Array<[THREE.BufferGeometry, number, number]> = [
      [across, 0, -edge],
      [across, 0, edge],
      [along, -edge, 0],
      [along, edge, 0],
    ];

    for (const [geometry, x, z] of spots) {
      const wange = new THREE.Mesh(geometry, material);
      wange.position.set(x, y, z);
      wange.receiveShadow = true;
      wange.matrixAutoUpdate = false;
      wange.updateMatrix();
      this.scene.add(wange);
      this.skirt.push(wange);
    }
  }

  // --- Farben ------------------------------------------------------------

  private colorAt(point: THREE.Vector3, index: number, row: number, out: THREE.Color): void {
    const slope = this.terrain.getSlopeAt(point.x, point.z);
    const laneDistance = this.laneDistance(point.x, point.z);
    const variation = shadeAt(index % row, Math.floor(index / row)) - 0.5;

    // Grundfarbe: Gras, in der Hoehe etwas trockener
    const heightMix = THREE.MathUtils.clamp((point.y + 0.4) / 2.6, 0, 1);
    out.copy(COLORS.grass).lerp(COLORS.grassDry, heightMix * 0.55);

    // Senken sind feuchter und dunkler
    if (point.y < -0.35) {
      out.lerp(COLORS.dirt, THREE.MathUtils.clamp((-0.35 - point.y) / 1.0, 0, 0.55));
    }

    // Laufwege: sandige Pfade mit weichem Rand
    if (laneDistance < 2.6) {
      const blend = 1 - THREE.MathUtils.smoothstep(laneDistance, 0.6, 2.6);
      out.lerp(COLORS.sand, blend * 0.9);
    }

    // Steile Haenge: Fels, ab etwa 30 Grad zunehmend grau
    if (slope > 0.55) {
      const blend = THREE.MathUtils.clamp((slope - 0.55) / 0.55, 0, 1);
      out.lerp(COLORS.rock, blend);
      if (slope > 1.1) out.lerp(COLORS.rockDark, THREE.MathUtils.clamp((slope - 1.1) / 0.5, 0, 1));
    }

    // Feine Helligkeitsvariation, damit die grosse Flaeche nicht plastikartig wirkt
    const shimmer = 1 + variation * 0.12;
    out.multiplyScalar(shimmer);
  }

  private laneDistance(x: number, z: number): number {
    let best = Infinity;
    for (const lane of this.map.lanes) {
      const distance = distanceToRect(x, z, lane);
      if (distance < best) best = distance;
      if (best === 0) break;
    }
    return best;
  }

  private keep<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  /**
   * Gesprenkelte Bodenstruktur (Canvas, keine Bilddatei).
   * Sie liegt als `map` ueber den Vertex-Farben und gibt der Flaeche Korn.
   */
  private groundTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;

    const context = canvas.getContext('2d');
    if (!context) {
      const fallback = new THREE.CanvasTexture(canvas);
      return fallback;
    }

    context.fillStyle = '#d8d8d8';
    context.fillRect(0, 0, size, size);

    // Deterministische Sprenkel: helle und dunkle Koerner
    let seed = 0x1f2e3d4c;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let index = 0; index < 4200; index += 1) {
      const x = next() * size;
      const y = next() * size;
      const radius = 0.6 + next() * 1.8;
      const value = Math.floor(150 + next() * 90);
      context.fillStyle = `rgba(${value}, ${value}, ${value}, ${0.18 + next() * 0.3})`;
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fill();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(42, 42);
    texture.anisotropy = 4;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  public dispose(): void {
    if (this.mesh) this.scene.remove(this.mesh);
    for (const wange of this.skirt) this.scene.remove(wange);
    this.skirt.length = 0;
    this.geometry?.dispose();
    this.material?.dispose();
    this.texture?.dispose();
    for (const geometry of this.geometries) geometry.dispose();
    this.geometries.length = 0;
    for (const material of this.materials) material.dispose();
    this.materials.length = 0;
    this.geometry = null;
    this.material = null;
    this.texture = null;
    this.mesh = null;
  }
}
