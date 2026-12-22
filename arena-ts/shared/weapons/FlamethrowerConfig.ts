/**
 * Flammenwerfer - Kegel, Brand und Materialregeln.
 *
 * Alles hier ist reine Mathematik ohne Laufzeitabhaengigkeit: Server (Treffer,
 * Brandschaden), Client (Vorschau, HUD) und die Unit-Tests lesen dieselben
 * Zahlen. Die Waffe selbst steht in `WeaponCatalog.ts` (11 Schaden, 80 ms,
 * 100 Tank, 2400 ms Nachladen); hier stehen nur die Regeln drumherum.
 */

/** Reichweite des Feuerkegels in Metern. */
export const FLAME_RANGE = 8.5;

/** Halber Oeffnungswinkel des Kegels (22 Grad -> 44 Grad gesamt). */
export const FLAME_HALF_ANGLE = (22 * Math.PI) / 180;

/**
 * Treffer je Feuerstoss.
 *
 * Der Kegel ist absichtlich gedeckelt: ein Feuerstoss trifft hoechstens vier
 * Gegner, sonst waere eine Gruppe in einem engen Gang sofort ausgeloescht.
 */
export const FLAME_MAX_TARGETS = 4;

/** Branddauer nach dem letzten Flammenkontakt (ms). */
export const BURN_DURATION_MS = 3000;

/** Brandschaden pro Sekunde. */
export const BURN_DPS = 4;

/** Takt des Brandschadens (ms) - 4 HP/s ergeben 1 HP je 250 ms. */
export const BURN_TICK_MS = 250;

/**
 * Schadensmultiplikator je Bauteil-Material.
 *
 * Holzwand 2 (Feuer frisst Holz), Metall 1, Festungsstein 0 = immun. Der
 * Multiplikator gilt nur fuer Feuer, nicht fuer Kugeln.
 */
export const FLAME_STRUCTURE_MULTIPLIER = {
  wood: 2,
  metal: 1,
  stone: 0,
} as const;

export type FlameStructureMaterial = keyof typeof FLAME_STRUCTURE_MULTIPLIER;

/** Ein Punkt, gegen den der Kegel prueft (Spielerbrust oder Bauteilmitte). */
export interface FlameTargetPoint {
  x: number;
  y: number;
  z: number;
}

/** Vektor-Helfer ohne Three.js (shared bleibt umgebungsfrei). */
export function isInFlameCone(
  origin: FlameTargetPoint,
  direction: { x: number; y: number; z: number },
  target: FlameTargetPoint,
  range: number = FLAME_RANGE,
  halfAngle: number = FLAME_HALF_ANGLE
): boolean {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  const distanceSq = dx * dx + dy * dy + dz * dz;
  if (distanceSq > range * range || distanceSq < 1e-6) return false;

  const distance = Math.sqrt(distanceSq);
  const dirLength = Math.hypot(direction.x, direction.y, direction.z);
  if (dirLength < 1e-6) return false;

  const dot = (dx * direction.x + dy * direction.y + dz * direction.z) / (distance * dirLength);
  // Numerische Sicherheit an den Raendern
  const cosine = Math.max(-1, Math.min(1, dot));
  return Math.acos(cosine) <= halfAngle;
}

/** Schaden eines Brand-Ticks (4 HP/s bei 250 ms = 1 HP). */
export function burnTickDamage(dps: number = BURN_DPS, tickMs: number = BURN_TICK_MS): number {
  return (dps * tickMs) / 1000;
}

/**
 * Feuerschaden an einem Bauteil.
 *
 * `material` kommt aus dem Bauteil (Standard: Holz). Unbekannte Materialien
 * verhalten sich wie Metall - nie immun, nie doppelt.
 */
export function flameStructureDamage(
  damage: number,
  material: string | null | undefined
): number {
  const key = (material ?? 'wood') as FlameStructureMaterial;
  const multiplier =
    key in FLAME_STRUCTURE_MULTIPLIER ? FLAME_STRUCTURE_MULTIPLIER[key] : 1;
  return damage * multiplier;
}

/** Ist das Material feuerfest (Festungsstein)? */
export function isFireImmune(material: string | null | undefined): boolean {
  return flameStructureDamage(1, material) <= 0;
}
