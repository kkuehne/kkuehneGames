/**
 * TerrainGenerator - deterministische Hoehenkarte fuer die 120-m-Arena.
 *
 * Der flache Boden ist weg: die Arena liegt jetzt in einer sanften 3D-Landschaft
 * aus Huegeln, Senken und flachen Plateaus. Alles kommt aus **einem** Seed -
 * derselbe `mapSeed` liefert auf Server und Client exakt dieselben Hoehen, weil
 * beide dieselbe Funktion mit denselben Stuetzwerten aufrufen.
 *
 * Aufbau:
 *
 * 1. **Rauschen**: Multi-Oktaven-Value-Noise (4 Oktaven, smoothstep-geglaettet)
 *    auf einem 65 x 65 Raster ueber die ganze Karte (Zellweite 1,875 m).
 * 2. **Rand**: die aeusseren Meter laufen weich auf 0 aus - der Startring und
 *    die Kartenkante bleiben flach und begehbar.
 * 3. **Plateaus**: `flattenArea()` / `flattenRect()` ziehen die Hoehen unter
 *    Bauwerken, Truhen, Spawnpunkten und Laufwegen auf 0. Dadurch steht kein
 *    Turm im Hang und keine Rampe beginnt in der Luft.
 *
 * `getHeightAt()` interpoliert bilinear zwischen den Stuetzwerten und ist damit
 * die eine Wahrheit fuer Client-Mesh, Rapier-Heightfield, Bau-System und
 * Bot-Navigation.
 */

import { WORLD } from '../config/GameConfig';
import {
  GRID_SIZE,
  gridCenter,
  normalizeRotation,
  type BuildPieceType,
} from '../building/BuildingConfig';
import type { ArenaMap, MapLane } from '../map/MapTemplates';
import { fbm, lerp, smoothStep } from '../world/Noise';

/** Stuetzpunkte je Kante: 64 Zellen = 65 x 65 Hoehen. */
export const TERRAIN_RESOLUTION = 64;

/** Eckdaten der Landschaft. */
export const TERRAIN = {
  /** Stuetzpunkte je Kante (65 x 65) */
  samples: TERRAIN_RESOLUTION + 1,
  /** Hoechster Huegel ueber dem Nullniveau */
  maxHeight: 2.3,
  /** Tiefste Senke unter dem Nullniveau */
  minHeight: -1.4,
  /**
   * Abstand zur Kartenkante, ab dem das Gelaende flach auslaeuft.
   * Der aeussere Ring (Startpunkte, Kartenkante) liegt damit auf 0.
   */
  rimFadeStart: 6,
  rimFadeEnd: 11,
  /** Standard-Radius des weichen Uebergangs beim Einebnen */
  flattenFalloff: 2.4,
  /** Ab dieser Steigung (tan des Winkels) gilt eine Kante als Felswand */
  cliffSlope: 1,
} as const;

const DEG = Math.PI / 180;

/** Abstand eines Punktes zu einer Strecke in der XZ-Ebene. */
function distanceToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq < 1e-9 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / lengthSq));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export interface TerrainOptions {
  halfSize?: number;
  resolution?: number;
  maxHeight?: number;
  minHeight?: number;
  /** Felsruecken sofort erzeugen (aus = erst nach dem Einebnen) */
  cliffs?: boolean;
  /**
   * Eigene Hoehenfunktion (offene Welt).
   *
   * Ohne Angabe entsteht die sanfte Werkzeug-Landschaft der 120-m-Karte. Der
   * Weltgenerator setzt hier sein Gebirgsmodell ein - Sampling, Einebnung,
   * Steigungsmessung und Rapier-Reihenfolge bleiben dieselben.
   */
  shaper?: (x: number, z: number) => number;
  /** Abstand zur Kante, ab dem auf `edgeHeight` ausgelaufen wird */
  rimFadeStart?: number;
  rimFadeEnd?: number;
  /** Hoehe am Kartenrand (0 = Wasserspiegel) */
  edgeHeight?: number;
}

/**
 * Die Hoehenkarte einer Runde.
 *
 * Alle Zugriffe sind rein rechnend - kein Zustand aendert sich beim Lesen.
 */
export class TerrainGenerator {
  public readonly seed: number;
  public readonly halfSize: number;
  public readonly resolution: number;
  public readonly samples: number;
  /** Weite einer Rasterzelle in Metern */
  public readonly cellSize: number;
  public readonly maxHeight: number;
  public readonly minHeight: number;
  /** Eigene Hoehenfunktion der offenen Welt (null = Werkzeugkarte) */
  private readonly shaper: ((x: number, z: number) => number) | null;
  private readonly rimFadeStart: number;
  private readonly rimFadeEnd: number;
  private readonly edgeHeight: number;

  /** Stuetzwerte, Index = iz * samples + ix (ix entlang X, iz entlang Z) */
  private readonly heights: Float32Array;
  /** 1 = Stuetzpunkt wurde eingeebnet (dort keine Felsruecken) */
  private readonly flattened: Uint8Array;
  /** Zwischengespeicherte, fuer Rapier umsortierte Stuetzdaten */
  private rapierSamples: Float32Array | null = null;

  constructor(seed: number, options: TerrainOptions = {}) {
    this.seed = seed >>> 0;
    this.halfSize = options.halfSize ?? WORLD.halfSize;
    this.resolution = Math.max(4, Math.floor(options.resolution ?? TERRAIN_RESOLUTION));
    this.samples = this.resolution + 1;
    this.cellSize = (this.halfSize * 2) / this.resolution;
    this.maxHeight = options.maxHeight ?? TERRAIN.maxHeight;
    this.minHeight = options.minHeight ?? TERRAIN.minHeight;
    this.shaper = options.shaper ?? null;
    this.rimFadeStart = options.rimFadeStart ?? TERRAIN.rimFadeStart;
    this.rimFadeEnd = options.rimFadeEnd ?? TERRAIN.rimFadeEnd;
    this.edgeHeight = options.edgeHeight ?? 0;

    this.heights = new Float32Array(this.samples * this.samples);
    this.flattened = new Uint8Array(this.samples * this.samples);
    this.bakeBaseHeight();

    if (options.cliffs !== false) this.addRockRidges();
  }

  // --- Aufbau ------------------------------------------------------------

  /**
   * Grundform aus dem Seed: weiche Huegel, flache Senken und ein Rand, der
   * zum Kartenrand hin auf 0 auslaeuft.
   */
  private bakeBaseHeight(): void {
    // Offene Welt: die Hoehenfunktion des Weltgenerators liefert bereits Meter.
    // Nur der Rand wird weich auf `edgeHeight` gezogen, damit die Karte nicht
    // als Wand in der Luft endet.
    if (this.shaper) {
      const shaper = this.shaper;
      const fadeSpan = Math.max(0.01, this.rimFadeEnd - this.rimFadeStart);

      for (let iz = 0; iz < this.samples; iz += 1) {
        const z = -this.halfSize + iz * this.cellSize;

        for (let ix = 0; ix < this.samples; ix += 1) {
          const x = -this.halfSize + ix * this.cellSize;
          const edge = Math.min(this.halfSize - Math.abs(x), this.halfSize - Math.abs(z));
          const rim = smoothStep((edge - this.rimFadeStart) / fadeSpan);

          const height = shaper(x, z);
          const faded = this.edgeHeight + (height - this.edgeHeight) * rim;

          this.heights[iz * this.samples + ix] = Math.min(
            this.maxHeight,
            Math.max(this.minHeight, faded)
          );
        }
      }
      return;
    }

    // Grundwellenlaenge: ~30 m. Vier Oktaven ergeben grosse Huegel plus
    // kleinere Kuppen - feiner als ~4 m waere auf dem 1,875-m-Raster nur Rauschen.
    const baseScale = 1 / 30;
    const hillSpan = this.maxHeight;
    const valleySpan = Math.abs(this.minHeight);

    for (let iz = 0; iz < this.samples; iz += 1) {
      const z = -this.halfSize + iz * this.cellSize;

      for (let ix = 0; ix < this.samples; ix += 1) {
        const x = -this.halfSize + ix * this.cellSize;

        // Zwei Rauschfelder: das zweite formt die Senken etwas grober.
        // `tanh` gibt dem gefilterten Rauschen die volle Amplitude, ohne an den
        // Raendern harte Plateaus zu erzeugen (fBm allein bleibt bei ~0,45).
        const rolling = Math.tanh(fbm(this.seed, x * baseScale, z * baseScale, 4) * 2.6);
        const shaping = Math.tanh(
          fbm(this.seed ^ 0x9e3779b9, x * baseScale * 0.55 + 11.7, z * baseScale * 0.55 - 5.3, 3) * 2.2
        );

        // Asymmetrisch: Huegel duerfen hoeher werden als Senken tief.
        let height = rolling >= 0 ? rolling * hillSpan * 0.9 : rolling * valleySpan * 0.9;

        // Das zweite Feld hebt oder senkt die Gegend zusaetzlich um bis zu 0.35 m
        height += shaping * 0.32;

        // Rand: Startring und Kartenkante bleiben flach
        const edge = Math.min(this.halfSize - Math.abs(x), this.halfSize - Math.abs(z));
        const rim = smoothStep(
          (edge - this.rimFadeStart) / Math.max(0.01, this.rimFadeEnd - this.rimFadeStart)
        );

        height *= rim;
        this.heights[iz * this.samples + ix] = Math.min(
          this.maxHeight,
          Math.max(this.minHeight, height)
        );
      }
    }
  }

  /**
   * Ein paar kurze Felsruecken mit steilen Flanken.
   *
   * Reines Multi-Oktaven-Noise bleibt auf dem 1,875-m-Raster bei etwa 40 Grad
   * stehen - Huegel, aber keine Kanten. Diese Riegel heben eine schmale Kuppe
   * deutlich ueber ihre Umgebung; zwischen zwei Stuetzpunkten liegt damit ein
   * Sprung von rund 2 m, also eine echte Kante ueber 45 Grad. Genau dort sperrt
   * die Bot-Navigation, und der Spieler muss klettern.
   *
   * Der Fuss eines Riegels liegt bewusst auf flachem Grund - sonst frisst ihn
   * die Hoehenbegrenzung auf und die Kante verschwindet.
   */
  public addRockRidges(count = 9): void {
    let state = (this.seed ^ 0x51ed270b) >>> 0;
    const next = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const range = (min: number, max: number): number => min + next() * (max - min);

    // Nur im Inneren: der Rand bleibt flach und die Laufwege werden spaeter
    // ohnehin eingeebnet.
    const limit = this.halfSize - 14;

    let placed = 0;
    let attempts = 0;

    while (placed < count && attempts < count * 14) {
      attempts += 1;
      const centerX = range(-limit, limit);
      const centerZ = range(-limit, limit);
      const angle = range(0, Math.PI * 2);
      const length = range(5, 13);
      const width = range(2.4, 3.0);

      // Nur auf flachem Grund: sonst ist der Sprung zur Umgebung zu klein
      const foot = this.getHeightAt(centerX, centerZ);
      if (foot > 0.15) continue;

      const top = Math.min(this.maxHeight, foot + range(2.2, 2.35));

      // Nicht auf eingeebnete Plateaus setzen - dort steht ein Bauwerk.
      if (this.hasFlattenedSample(centerX, centerZ, width)) {
        continue;
      }

      placed += 1;

      const halfX = (Math.cos(angle) * length) / 2;
      const halfZ = (Math.sin(angle) * length) / 2;
      const minX = Math.min(centerX - halfX, centerX + halfX) - width;
      const maxX = Math.max(centerX - halfX, centerX + halfX) + width;
      const minZ = Math.min(centerZ - halfZ, centerZ + halfZ) - width;
      const maxZ = Math.max(centerZ - halfZ, centerZ + halfZ) + width;

      const startIx = this.indexFor(minX);
      const endIx = this.indexFor(maxX);
      const startIz = this.indexFor(minZ);
      const endIz = this.indexFor(maxZ);

      for (let iz = startIz; iz <= endIz; iz += 1) {
        const pz = -this.halfSize + iz * this.cellSize;

        for (let ix = startIx; ix <= endIx; ix += 1) {
          const px = -this.halfSize + ix * this.cellSize;
          const distance = distanceToSegment(
            px,
            pz,
            centerX - halfX,
            centerZ - halfZ,
            centerX + halfX,
            centerZ + halfZ
          );
          if (distance >= width) continue;

          // Harte Kante: die Kuppe wird gesetzt, nicht weich eingeblendet.
          // Zwischen zwei Stuetzpunkten (1,875 m) liegt damit ein Sprung von
          // gut 2 m - das sind die Felswaende ueber 45 Grad.
          const index = iz * this.samples + ix;
          this.heights[index] = top;
        }
      }
    }
  }

  // --- Abfragen ----------------------------------------------------------

  /** Bilinear interpolierte Hoehe an einer Weltposition. */
  public getHeightAt(x: number, z: number): number {
    const fx = (x + this.halfSize) / this.cellSize;
    const fz = (z + this.halfSize) / this.cellSize;

    const maxIndex = this.samples - 1;
    const clampedX = Math.min(maxIndex, Math.max(0, fx));
    const clampedZ = Math.min(maxIndex, Math.max(0, fz));

    const ix = Math.min(maxIndex - 1, Math.floor(clampedX));
    const iz = Math.min(maxIndex - 1, Math.floor(clampedZ));
    const tx = clampedX - ix;
    const tz = clampedZ - iz;

    const h00 = this.heights[iz * this.samples + ix]!;
    const h10 = this.heights[iz * this.samples + ix + 1]!;
    const h01 = this.heights[(iz + 1) * this.samples + ix]!;
    const h11 = this.heights[(iz + 1) * this.samples + ix + 1]!;

    return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
  }

  /**
   * Steigung an einer Position als tan(Winkel): 1 = 45 Grad.
   *
   * Gemessen wird die steilste Kante der **Rasterzelle**, nicht ein weicher
   * Mittelwert: das Heightfield besteht aus Dreiecken zwischen den
   * Stuetzpunkten, und genau diese Dreieckskante ist die Wand, an der Figur
   * und Bot haengen bleiben. Ein Mittelwert ueber zwei Zellen wuerde eine
   * echte Felskante systematisch zu flach rechnen.
   */
  public getSlopeAt(x: number, z: number): number {
    const ix = Math.min(this.samples - 1, Math.max(0, Math.round((x + this.halfSize) / this.cellSize)));
    const iz = Math.min(this.samples - 1, Math.max(0, Math.round((z + this.halfSize) / this.cellSize)));

    const row = iz * this.samples;
    const center = this.heights[row + ix]!;

    let steepest = 0;
    const left = ix > 0 ? this.heights[row + ix - 1]! : center;
    const right = ix < this.samples - 1 ? this.heights[row + ix + 1]! : center;
    const back = iz > 0 ? this.heights[row - this.samples + ix]! : center;
    const front = iz < this.samples - 1 ? this.heights[row + this.samples + ix]! : center;

    steepest = Math.max(steepest, Math.abs(center - left), Math.abs(right - center));
    steepest = Math.max(steepest, Math.abs(center - back), Math.abs(front - center));

    return steepest / this.cellSize;
  }

  /** Steigung als Gradzahl (0 = flach, 90 = senkrecht). */
  public getSlopeAngleAt(x: number, z: number): number {
    return Math.atan(this.getSlopeAt(x, z)) / DEG;
  }

  /** true, wenn die Kante steiler als 45 Grad ist und als Felswand gilt. */
  public isCliffAt(x: number, z: number): boolean {
    return this.getSlopeAt(x, z) > TERRAIN.cliffSlope;
  }

  /**
   * Hoechster Stuetzwert in einem Rechteck. Das Bau-System setzt Bauteile auf
   * diesen Wert, damit eine Wand am oberen Hangende aufliegt statt zu schweben.
   */
  public maxHeightIn(minX: number, maxX: number, minZ: number, maxZ: number): number {
    let highest = -Infinity;

    const startIx = this.indexFor(minX);
    const endIx = this.indexFor(maxX);
    const startIz = this.indexFor(minZ);
    const endIz = this.indexFor(maxZ);

    for (let iz = startIz; iz <= endIz; iz += 1) {
      for (let ix = startIx; ix <= endIx; ix += 1) {
        const value = this.heights[iz * this.samples + ix]!;
        if (value > highest) highest = value;
      }
    }

    return highest === -Infinity ? 0 : highest;
  }

  /** Rohe Stuetzdaten fuer Rapier (Index = ix + iz * samples). */
  public get heightSamples(): Float32Array {
    return this.heights;
  }

  /**
   * Stuetzdaten in der Reihenfolge, die Rapiers Heightfield erwartet.
   *
   * Rapier liest die Matrix spaltenweise: der erste Index laeuft entlang Z,
   * der zweite entlang X (`index = iz + ix * samples`). Unsere Hoehenkarte ist
   * zeilenweise in X abgelegt - ohne diese Umsortierung stuende die Landschaft
   * in der Physik an der Diagonale gespiegelt.
   */
  public getHeightfieldSamples(): Float32Array {
    if (this.rapierSamples) return this.rapierSamples;

    const out = new Float32Array(this.samples * this.samples);
    for (let iz = 0; iz < this.samples; iz += 1) {
      for (let ix = 0; ix < this.samples; ix += 1) {
        out[iz + ix * this.samples] = this.heights[iz * this.samples + ix]!;
      }
    }

    this.rapierSamples = out;
    return out;
  }

  // --- Plateaus ----------------------------------------------------------

  /**
   * Bereich einebnen: innerhalb von `radius` wird auf 0 gezogen, danach laeuft
   * die Hoehe ueber `falloff` Meter weich in die Landschaft zurueck.
   *
   * Der Nullpunkt ist die Standhoehe, mit der der Kartengenerator rechnet -
   * Bauwerke, Truhen und Spawnpunkte stehen deshalb exakt so, wie sie gebaut
   * wurden.
   */
  public flattenArea(
    x: number,
    z: number,
    radius: number,
    falloff: number = TERRAIN.flattenFalloff,
    targetY = 0
  ): number {
    const inner = Math.max(0.5, radius);
    const blend = Math.max(0.01, falloff);
    const outer = inner + blend;

    const startIx = this.indexFor(x - outer);
    const endIx = this.indexFor(x + outer);
    const startIz = this.indexFor(z - outer);
    const endIz = this.indexFor(z + outer);

    let touched = 0;

    for (let iz = startIz; iz <= endIz; iz += 1) {
      const pz = -this.halfSize + iz * this.cellSize;

      for (let ix = startIx; ix <= endIx; ix += 1) {
        const px = -this.halfSize + ix * this.cellSize;
        const distance = Math.hypot(px - x, pz - z);
        if (distance >= outer) continue;

        const weight = distance <= inner ? 1 : smoothStep((outer - distance) / blend);
        const index = iz * this.samples + ix;
        this.heights[index] = lerp(this.heights[index]!, targetY, weight);
        if (weight >= 0.5) this.flattened[index] = 1;
        touched += 1;
      }
    }

    // Die Einebnung selbst steht exakt auf der Zielhoehe - die Interpolation
    // allein laesst an den Stuetzpunkten Rundungsreste stehen.
    this.snapToTarget(x - inner, x + inner, z - inner, z + inner, targetY);

    return touched;
  }

  /** Rechteck einebnen (Laufwege und gerade Kanten). */
  public flattenRect(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    falloff: number = TERRAIN.flattenFalloff,
    targetY = 0
  ): number {
    const blend = Math.max(0.01, falloff);

    const startIx = this.indexFor(minX - blend);
    const endIx = this.indexFor(maxX + blend);
    const startIz = this.indexFor(minZ - blend);
    const endIz = this.indexFor(maxZ + blend);

    let touched = 0;

    for (let iz = startIz; iz <= endIz; iz += 1) {
      const pz = -this.halfSize + iz * this.cellSize;
      const dz = pz < minZ ? minZ - pz : pz > maxZ ? pz - maxZ : 0;

      for (let ix = startIx; ix <= endIx; ix += 1) {
        const px = -this.halfSize + ix * this.cellSize;
        const dx = px < minX ? minX - px : px > maxX ? px - maxX : 0;
        const distance = Math.hypot(dx, dz);
        if (distance >= blend) continue;

        const weight = distance <= 0 ? 1 : smoothStep((blend - distance) / blend);
        const index = iz * this.samples + ix;
        this.heights[index] = lerp(this.heights[index]!, targetY, weight);
        if (weight >= 0.5) this.flattened[index] = 1;
        touched += 1;
      }
    }

    this.snapToTarget(minX, maxX, minZ, maxZ, targetY);

    return touched;
  }

  /** Stuetzpunkte innerhalb eines Rechtecks exakt auf eine Hoehe setzen. */
  private snapToTarget(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    targetY: number
  ): void {
    const startIx = this.indexFor(minX);
    const endIx = this.indexFor(maxX);
    const startIz = this.indexFor(minZ);
    const endIz = this.indexFor(maxZ);

    for (let iz = startIz; iz <= endIz; iz += 1) {
      const pz = -this.halfSize + iz * this.cellSize;
      if (pz < minZ || pz > maxZ) continue;

      for (let ix = startIx; ix <= endIx; ix += 1) {
        const px = -this.halfSize + ix * this.cellSize;
        if (px < minX || px > maxX) continue;

        this.heights[iz * this.samples + ix] = targetY;
        this.flattened[iz * this.samples + ix] = 1;
      }
    }
  }

  // --- Intern ------------------------------------------------------------

  private indexFor(value: number): number {
    const raw = Math.floor((value + this.halfSize) / this.cellSize);
    return Math.min(this.samples - 1, Math.max(0, raw));
  }

  /** Liegt im Umkreis ein eingeebneter Stuetzpunkt? */
  private hasFlattenedSample(x: number, z: number, radius: number): boolean {
    const startIx = this.indexFor(x - radius);
    const endIx = this.indexFor(x + radius);
    const startIz = this.indexFor(z - radius);
    const endIz = this.indexFor(z + radius);

    for (let iz = startIz; iz <= endIz; iz += 1) {
      const pz = -this.halfSize + iz * this.cellSize;
      for (let ix = startIx; ix <= endIx; ix += 1) {
        const px = -this.halfSize + ix * this.cellSize;
        if (Math.hypot(px - x, pz - z) > radius) continue;
        if (this.flattened[iz * this.samples + ix] === 1) return true;
      }
    }

    return false;
  }

  // --- Aus der Karte -----------------------------------------------------

  /**
   * Terrain zu einer fertigen Karte: gleiche Hoehen fuer Server und Client.
   *
   * Die Einebnung folgt genau den Daten, aus denen beide Seiten ihre Welt
   * bauen - Bauwerke (Boxen), Landmarks, Props, Truhen, Waffen-Spawns,
   * Startpunkte und Laufwege.
   */
  public static fromMap(map: ArenaMap): TerrainGenerator {
    // Erst die Grundform, dann die Plateaus der Karte, zuletzt die Felsruecken -
    // so bleibt eine Kante stehen, wo kein Bauwerk sie einebnet.
    const terrain = new TerrainGenerator(map.seed, { halfSize: map.halfSize, cliffs: false });
    terrain.flattenMap(map);
    terrain.addRockRidges();
    return terrain;
  }

  /** Plateaus fuer alle Bauwerke und Anker einer Karte eintragen. */
  public flattenMap(map: ArenaMap): void {
    // Laufwege sind die sandigen Pfade: flach und frei
    for (const lane of map.lanes) {
      terrainFlattenLane(this, lane);
    }

    // Bauwerke: Umkreis der Grundflaeche plus Polster
    for (const box of map.boxes) {
      if (box.role === 'decor') continue;
      const radius = Math.hypot(box.hx, box.hz) + 1.2;
      this.flattenArea(box.x, box.z, radius, 2.6);
    }

    // Rampenfuesse bekommen einen flachen Apron - sonst steht vor der Rampe
    // eine Geladekante und niemand kommt hinauf.
    for (const ramp of map.ramps) {
      this.flattenArea(ramp.low.x, ramp.low.z, ramp.width / 2 + 1.6, 3);
    }

    // Truhen, Waffen-Spawns und Startpunkte
    for (const chest of map.chests) this.flattenArea(chest.x, chest.z, 1.8, 2);
    for (const spot of map.lootSpawns) this.flattenArea(spot.x, spot.z, 1.8, 2);
    for (const spawn of map.spawnPoints) this.flattenArea(spawn.x, spawn.z, 3.6, 3.5);
    for (const spawn of map.botSpawns) this.flattenArea(spawn.x, spawn.z, 3.2, 3.5);
  }
}

function terrainFlattenLane(terrain: TerrainGenerator, lane: MapLane): void {
  // Breiter Uebergang: neben einem Pfad soll keine Felswand stehen.
  terrain.flattenRect(lane.minX, lane.maxX, lane.minZ, lane.maxZ, 3.5);
}

/**
 * Standhoehe eines Bauteils: der hoechste Punkt des Rasterfeldes.
 *
 * Ein 4 x 4 m grosses Bauteil liegt damit an der hoechsten Ecke auf und
 * schwebt nie ueber dem Hang (es steckt hoechstens ein Stueck im Erdreich,
 * was optisch wie ein Fundament wirkt).
 */
export function cellGroundHeight(terrain: TerrainGenerator, gridX: number, gridZ: number): number {
  const cx = gridCenter(gridX);
  const cz = gridCenter(gridZ);
  const inset = GRID_SIZE / 2 - 0.25;

  let highest = terrain.getHeightAt(cx, cz);
  for (const ox of [-inset, inset] as const) {
    for (const oz of [-inset, inset] as const) {
      const value = terrain.getHeightAt(cx + ox, cz + oz);
      if (value > highest) highest = value;
    }
  }

  return Math.round(highest * 1000) / 1000;
}

/** Richtung der hohen Rampenkante (wie im Bau-System: 0 = -Z). */
function rampHighDirection(rotationY: number): { x: number; z: number } {
  switch (normalizeRotation(rotationY)) {
    case 90:
      return { x: -1, z: 0 };
    case 180:
      return { x: 0, z: 1 };
    case 270:
      return { x: 1, z: 0 };
    default:
      return { x: 0, z: -1 };
  }
}

/**
 * Standhoehe eines Bauteils.
 *
 * Waende und Boeden nehmen den **hoechsten** Punkt des Feldes auf - so schwebt
 * keine Wand ueber dem Hang. Rampen nehmen dagegen die Hoehe an ihrer
 * **Fusskante**: dort steigt man auf, und genau dort muss die Rampe den Boden
 * beruehren. Mit dem hoechsten Punkt des Feldes haengt der Rampenfuss sonst
 * sichtbar in der Luft.
 */
export function pieceGroundHeight(
  terrain: TerrainGenerator,
  type: BuildPieceType,
  gridX: number,
  gridZ: number,
  rotationY = 0
): number {
  if (type !== 'ramp') return cellGroundHeight(terrain, gridX, gridZ);

  const direction = rampHighDirection(rotationY);
  const footX = gridCenter(gridX) - direction.x * (GRID_SIZE / 2 - 0.2);
  const footZ = gridCenter(gridZ) - direction.z * (GRID_SIZE / 2 - 0.2);

  return Math.round(terrain.getHeightAt(footX, footZ) * 1000) / 1000;
}

/** Standhoehe eines Punktes (Startpunkte, Bots, Truhen). */
export function groundHeightAt(terrain: TerrainGenerator, x: number, z: number): number {
  return Math.round(terrain.getHeightAt(x, z) * 1000) / 1000;
}
