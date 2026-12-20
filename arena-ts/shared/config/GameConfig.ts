/**
 * GameConfig - alle gemeinsamen Zahlen an einem Ort.
 *
 * Diese Werte gelten fuer Server UND Client. Wer hier etwas aendert, aendert es
 * ueberall - genau deshalb liegt die Datei in `shared/` und wird von beiden
 * Paketen importiert.
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface SpawnPoint {
  readonly x: number;
  readonly z: number;
  /**
   * Standhoehe in Weltenheiten.
   *
   * Fehlt sie, kommt die Hoehe aus dem Gelaende. Plateau-Startpunkte tragen
   * ihre Deckhoehe dagegen direkt ein - sonst wuerde der Server sie unter die
   * Klippe setzen, weil dort nur die eingeebnete Basis liegt.
   */
  readonly y?: number;
}

export interface CrateDefinition {
  readonly x: number;
  readonly z: number;
  /** Kantenlaengen */
  readonly w: number;
  readonly h: number;
  readonly d: number;
  /** Mittelpunkt in der Hoehe */
  readonly y: number;
  readonly color: number;
}

/** Netzwerk und Raum */
export const NETWORK = {
  port: 2567,
  /** 0.0.0.0 = im gesamten LAN erreichbar */
  host: '0.0.0.0',
  roomName: 'arena',
  clientStateHz: 20,
} as const;

/**
 * Spielfeld der festen Alt-Arena (`shared/map/ArenaLayout.ts`).
 *
 * Wird vom Spiel selbst **nicht** mehr benutzt: die offene Welt kommt aus
 * `shared/world/WorldGenerator.ts` und ist 480 x 480 m gross (`WORLD`). Die
 * feste Arena bleibt als Werkzeug- und Testkarte erhalten (`pnpm test:map`,
 * `pnpm test:arena-nav`); der 120-m-Werkzeuggenerator liegt in
 * `shared/map/MapGenerator.ts` und hat seine eigenen Masse.
 */
export const ARENA = {
  halfSize: 28,
  get size(): number {
    return this.halfSize * 2;
  },
  gridDivisions: 28,
} as const;

/**
 * Die gespielte offene Welt: 480 x 480 m.
 *
 * `halfSize` ist die halbe Kantenlaenge in Metern - alles, was mit der Karte
 * zu tun hat (Boden, Collider, Klemmen, NavGrid), rechnet damit.
 *
 * Die Welt ist in 64-m-Chunks geteilt (`chunkSize`); der Client laedt nur die
 * Chunks um den Spieler. 480 / 64 = 7,5 - die Randchunks sind deshalb halb so
 * breit, der Chunk-Raster bleibt trotzdem quadratisch (`CHUNK_COUNT`).
 */
export const WORLD = {
  halfSize: 240,
  get size(): number {
    return this.halfSize * 2;
  },
  /** Kantenlaenge eines Sektors (4 x 4 Sektoren zu je 120 m) */
  sector: 120,
  /** Zellgroesse des Bot-Navigationsrasters */
  navCellSize: 2,
  /** Kantenlaenge eines Client-Chunks */
  chunkSize: 64,
} as const;

/**
 * Kennzahlen der Landschaft.
 *
 * Das sind bewusst **Hoehen** und keine Farben: der Weltgenerator erzeugt
 * Senken unter 0 (Seen), gruene Huegel bis 16 m und Fels/Schnee darueber. Der
 * Client faerbt nach genau diesen Grenzen, damit Farbe und Form zusammenpassen.
 */
export const OPEN_WORLD = {
  /** Wasserspiegel - Seen liegen darunter, Sandstraende knapp darueber */
  waterLevel: 0,
  /** Bis hierher gruene Huegel */
  hillHeight: 16,
  /** Hoechster Gipfel */
  mountainHeight: 58,
  /** Tiefster Seegrund */
  lakeDepth: -14,
  /** Anzahl der Festungs-Bauplaetze */
  fortresses: 4,
  /** Halbe Kantenlaenge eines eingeebneten Festungsplatzes */
  siteRadius: 30,
  /** Stuetzpunkte je Kante der Hoehenkarte (241 x 241, 2-m-Zellen) */
  terrainResolution: 240,
} as const;

/** Spieler */
export const PLAYER = {
  maxHp: 100,
  moveSpeed: 8.4,
  jumpSpeed: 9.6,
  gravity: -26,
  radius: 0.55,
  eyeHeight: 1.15,
  maxNameLength: 16,
  /** Sprint (Shift halten): Tempo-Multiplikator auf dem Boden */
  sprintMultiplier: 1.45,
} as const;

/** Projektile */
export const PROJECTILE = {
  speed: 34,
  damage: 25,
  lifetimeMs: 2600,
  cooldownMs: 190,
  radius: 0.18,
  /** Ueber den Gipfeln (58 m) und bis unter den tiefsten Seegrund (-14 m) */
  maxHeight: 120,
} as const;

/** Respawn */
export const RESPAWN = {
  delayMs: 3000,
} as const;

/** Kamera (First Person als Standard, Third Person umschaltbar) */
export const CAMERA = {
  distance: 6.2,
  targetHeight: 1.35,
  fov: 72,
  mouseSensitivity: 0.0022,
  /** Grenzen fuer die Third-Person-Kamera (Orbit) */
  pitchMin: -0.45,
  pitchMax: 0.85,
  smoothing: 16,
  /** First Person: Auge, Blickbereich, FOV */
  firstPerson: {
    eyeHeight: 1.6,
    pitchMin: -1.25,
    pitchMax: 1.25,
    fov: 80,
  },
} as const;

/** Raum-Timing */
export const ROOM = {
  maxClients: 12,
  /**
   * Simulationsrate des Servers.
   *
   * Die offene Welt ist 16-mal so gross wie die alte Arena. 30 Hz reichen fuer
   * Bewegung, Projektile und Physik - und lassen genug Zeit fuer die Bots in
   * der Naehe der Spieler (siehe `GameRoom.updateActivity`).
   */
  simulationHz: 30,
  patchRateHz: 30,
} as const;

/**
 * Runden: jede Runde wuerfelt einen neuen `mapSeed`, baut die Karte neu auf und
 * setzt Punkte, Truhen und Bauteile zurueck.
 */
export const ROUND = {
  /** Laenge einer Runde in ms (4 Minuten) */
  lengthMs: 240_000,
} as const;

/** Spielerfarben, der Reihe nach vergeben */
export const PLAYER_COLORS: readonly number[] = [
  0x38bdf8, 0xf97316, 0x4ade80, 0xf472b6, 0xfacc15, 0xa78bfa,
  0x2dd4bf, 0xfb7185, 0x60a5fa, 0xe879f9, 0x34d399, 0xfbbf24,
];
