/**
 * Noise - deterministisches Value-Noise fuer Landschaften.
 *
 * Ein 32-Bit-Hash statt eines Zufallsgenerators: derselbe Seed liefert an
 * derselben Weltposition **immer** denselben Wert. Server und Client rufen
 * dieselbe Funktion auf, deshalb koennen ihre Hoehen nicht auseinander laufen.
 *
 * Alles hier ist zustandslos und ohne Allokation - der Weltgenerator tastet
 * 241 x 241 Stuetzpunkte ab, das darf nichts kosten.
 */

/** Glatte Interpolation 0..1 (smoothstep). */
export function smoothStep(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

/** Weicher Uebergang zwischen zwei Grenzen: 0 unter `min`, 1 ueber `max`. */
export function smoothRange(value: number, min: number, max: number): number {
  if (max <= min) return value >= max ? 1 : 0;
  return smoothStep((value - min) / (max - min));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 32-Bit-Hash fuer das Value-Noise - deterministisch und ohne Allokation. */
export function hashLattice(seed: number, ix: number, iz: number): number {
  let hash = (seed ^ Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35) >>> 0;
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

/** Value-Noise in [-1, 1]. */
export function valueNoise(seed: number, x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothStep(x - ix);
  const fz = smoothStep(z - iz);

  const a = hashLattice(seed, ix, iz);
  const b = hashLattice(seed, ix + 1, iz);
  const c = hashLattice(seed, ix, iz + 1);
  const d = hashLattice(seed, ix + 1, iz + 1);

  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz) * 2 - 1;
}

/** Multi-Oktaven-Noise in [-1, 1]; jede Oktave ist halb so stark und doppelt so fein. */
export function fbm(seed: number, x: number, z: number, octaves = 4): number {
  let total = 0;
  let amplitude = 1;
  let frequency = 1;
  let norm = 0;

  for (let octave = 0; octave < octaves; octave += 1) {
    total += amplitude * valueNoise(seed + octave * 1013, x * frequency, z * frequency);
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.07;
  }

  return norm > 0 ? total / norm : 0;
}

/**
 * Ridget-Noise in [0, 1]: `1 - |noise|` erzeugt schmale Grate statt Kuppen.
 * Genau das unterscheidet ein Gebirge von einem Huegel.
 */
export function ridgedNoise(seed: number, x: number, z: number, octaves = 4): number {
  let total = 0;
  let amplitude = 1;
  let frequency = 1;
  let norm = 0;

  for (let octave = 0; octave < octaves; octave += 1) {
    const value = 1 - Math.abs(valueNoise(seed + octave * 7919, x * frequency, z * frequency));
    total += amplitude * value * value;
    norm += amplitude;
    amplitude *= 0.55;
    frequency *= 2.13;
  }

  return norm > 0 ? clamp01(total / norm) : 0;
}
