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
 * Wird vom Spiel selbst **nicht** mehr benutzt: die Karte kommt aus dem
 * seed-basierten Generator (`shared/map/MapGenerator.ts`) und ist 120 x 120 m
 * gross (`WORLD`). Die feste Arena bleibt als Werkzeug- und Testkarte erhalten
 * (`pnpm test:map`, `pnpm test:arena-nav`).
 */
export const ARENA = {
  halfSize: 28,
  get size(): number {
    return this.halfSize * 2;
  },
  gridDivisions: 28,
} as const;

/**
 * Die gespielte Welt: 120 x 120 m, in 4 x 4 Sektoren zu je 30 m geteilt.
 *
 * `halfSize` ist die halbe Kantenlaenge in Metern - alles, was mit der Karte
 * zu tun hat (Boden, Collider, Klemmen, NavGrid), rechnet damit.
 */
export const WORLD = {
  halfSize: 60,
  get size(): number {
    return this.halfSize * 2;
  },
  /** Kantenlaenge eines Sektors fuer den Map-Generator (3 x 3 Sektoren) */
  sector: 40,
  /** Zellgroesse des Bot-Navigationsrasters */
  navCellSize: 2,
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
  maxHeight: 24,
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
  simulationHz: 60,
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
