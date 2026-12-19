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

/** Spielfeld */
export const ARENA = {
  halfSize: 28,
  get size(): number {
    return this.halfSize * 2;
  },
  gridDivisions: 28,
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

/** Startpunkte in der Arena */
export const SPAWN_POINTS: readonly SpawnPoint[] = [
  { x: 0, z: 0 },
  { x: 22, z: 22 },
  { x: -22, z: 22 },
  { x: 22, z: -22 },
  { x: -22, z: -22 },
  { x: 26, z: 0 },
  { x: -26, z: 0 },
  { x: 0, z: 26 },
  { x: 0, z: -26 },
];

/** Spielerfarben, der Reihe nach vergeben */
export const PLAYER_COLORS: readonly number[] = [
  0x38bdf8, 0xf97316, 0x4ade80, 0xf472b6, 0xfacc15, 0xa78bfa,
  0x2dd4bf, 0xfb7185, 0x60a5fa, 0xe879f9, 0x34d399, 0xfbbf24,
];

const CRATE_COLORS: readonly number[] = [
  0xef4444, 0x22d3ee, 0xa3e635, 0xf59e0b, 0xd946ef, 0x60a5fa, 0xfb7185, 0x14b8a6,
];

/** Positionen der Kisten (Mittelpunkt in X/Z) */
const CRATE_LAYOUT: readonly [number, number][] = [
  [-18, -18], [18, -18], [-18, 18], [18, 18],
  [-9, -15], [9, -15], [-9, 15], [9, 15],
  [-21, -6], [-21, 6], [21, -6], [21, 6],
  [-6, -6], [6, -6], [-6, 6], [6, 6],
  [-13, 2], [13, -2], [2, -12], [-2, 12],
  [-24, -14], [24, 14], [-15, 10], [15, -10],
];

/** Deterministischer Zufall, damit Server und Client identische Kisten bauen */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createCrates(seed = 20260819): CrateDefinition[] {
  const random = mulberry32(seed);

  return CRATE_LAYOUT.map(([x, z]) => {
    const w = 2 + Math.round(random() * 2.5);
    const d = 2 + Math.round(random() * 2.5);
    const h = 1.4 + random() * 2.6;

    return {
      x,
      z,
      w,
      d,
      h,
      y: h / 2,
      color: CRATE_COLORS[Math.floor(random() * CRATE_COLORS.length)] ?? CRATE_COLORS[0]!,
    };
  });
}

/** Die eine Wahrheit ueber die Kisten dieser Arena */
export const CRATES: readonly CrateDefinition[] = createCrates();
