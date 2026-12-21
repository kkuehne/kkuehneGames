/**
 * WeaponMount - wann eine Waffe "aufgelegt" ist.
 *
 * Server und Client muessen dieselbe Antwort auf dieselbe Frage bekommen:
 * Stuetzt sich Sniper oder LMG gerade ab? Deshalb steht die Regel hier in
 * `shared/` und wird von beiden Seiten mit denselben Zahlen aufgerufen.
 *
 * Aufgelegt ist eine Waffe, wenn
 *
 * - sie sich ueberhaupt auflegen laesst (`sniper`, `lmg`) **und**
 * - der Spieler liegt (`prone`) **oder**
 * - er im Zielfernrohr steht und hoechstens `maxWallDistance` vor sich eine
 *   Wand, eine Festungs-Bruestung oder eine Kiste auf Brusthoehe hat
 *   (`minWallHeight` .. `maxWallHeight`).
 *
 * Liegen ist damit immer eine Auflage (Zweibein auf dem Boden); im Stehen
 * braucht es die Kante auf Brusthoehe. Der Client schickt die Messung als
 * `WallProbe`, der Server macht dieselbe Messung mit seinem eigenen Raycast.
 */

import type { WeaponId } from './WeaponTypes.ts';

/** Koerperarten, auf denen sich ein Zweibein abstuetzen kann. */
export const MOUNT_SURFACES = ['arena', 'crate', 'piece'] as const;

export type MountSurface = (typeof MOUNT_SURFACES)[number];

export const WEAPON_MOUNT = {
  /** So nah muss die Kante im Stehen sein (m, strikt kleiner) */
  maxWallDistance: 1.1,
  /** Unterkante der Bruestung: niedriger ist keine Auflage (m ueber den Fuessen) */
  minWallHeight: 0.75,
  /** Oberkante: hoeher waere ueber Kopf (m ueber den Fuessen) */
  maxWallHeight: 1.55,
  /** Hoehe des Messstrahls ueber den Fuessen (Brust) */
  probeHeight: 1.2,
  /**
   * Messhoehen fuer die Kante: eine niedrige Bruestung wird von einem Strahl
   * auf Brusthoehe sonst uebersehen. Der naechste gueltige Treffer gewinnt.
   */
  probeHeights: [0.8, 1.15, 1.5] as const,
  /** Rueckstoss-Multiplikator fuer LMG mit Auflage (-65 %) */
  recoilMultiplier: 0.35,
  /** Streuungs-Multiplikator fuer LMG mit Auflage (-70 %) */
  spreadMultiplier: 0.3,
  /** Feuerraten-Bonus fuer LMG mit Auflage (+15 %) */
  fireRateBonus: 0.15,
  /** Sniper aufgelegt: One-Shot */
  sniperSupportedDamage: 105,
  /** Sniper freihaendig: kein One-Shot mehr */
  sniperUnsupportedDamage: 65,
  /** Streuung der Sniper im Scope ohne Auflage (rad) */
  sniperUnsupportedSpread: 0.012,
  /** Ausdauer leer: so viel mehr Streuung im Stehen */
  exhaustedSpreadMultiplier: 1.8,
} as const;

/** Waffen, die ein Zweibein haben. */
export const MOUNTABLE_WEAPONS = ['sniper', 'lmg'] as const;

export type MountableWeaponId = (typeof MOUNTABLE_WEAPONS)[number];

export function isMountableWeapon(id: unknown): id is MountableWeaponId {
  return typeof id === 'string' && (MOUNTABLE_WEAPONS as readonly string[]).includes(id);
}

/** Was ein Strahl vor der Brust getroffen hat. */
export interface WallProbe {
  /** Koerperart aus der Physik (`arena`, `crate`, `piece`, ...) */
  kind?: string | null;
  /** Entfernung bis zur Flaeche in Metern */
  distance: number;
  /** Trefferhoehe ueber den Fuessen in Metern */
  height: number;
}

export interface MountQuery {
  weaponId: WeaponId | string;
  /** Liegt der Spieler? */
  prone: boolean;
  /** Zielfernrohr aktiv? */
  zoomed?: boolean;
  /** Messung vor der Brust; `null`/fehlt = keine Kante in Reichweite */
  probe?: WallProbe | null;
}

/** Trifft die Messung eine begehbare Auflage auf Brusthoehe? */
export function isValidMountSurface(probe: WallProbe): boolean {
  if (!Number.isFinite(probe.distance) || !Number.isFinite(probe.height)) return false;
  if (probe.distance >= WEAPON_MOUNT.maxWallDistance) return false;
  if (probe.height < WEAPON_MOUNT.minWallHeight) return false;
  if (probe.height > WEAPON_MOUNT.maxWallHeight) return false;
  if (probe.kind && !(MOUNT_SURFACES as readonly string[]).includes(probe.kind)) return false;
  return true;
}

/**
 * Ist die Waffe gerade aufgelegt?
 *
 * Reine Funktion ohne Physik: die Messung kommt von aussen, damit Server,
 * Client und Tests exakt dieselbe Entscheidung treffen.
 */
export function isWeaponMounted(query: MountQuery): boolean {
  if (!isMountableWeapon(query.weaponId)) return false;
  if (query.prone) return true;
  if (query.zoomed !== true) return false;
  if (!query.probe) return false;
  return isValidMountSurface(query.probe);
}
