import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

/** Ein Eintrag der kontextabhaengigen Aktionsleiste. */
export interface ActionHint {
  /** Tasten, die als Kbd-Chips dargestellt werden */
  keys: string[];
  label: string;
  /** true = gerade gewaehlt/aktiv (Bauteil, Zielfernrohr, Vorwaermen) */
  active?: boolean;
}

/** Ein Slot der Waffenleiste (1-5) im HUD. */
export interface WeaponSlotInfo {
  /** Waffen in den Slots; `null` = leer. Index 0 ist die Spitzhacke. */
  slots: Array<WeaponId | null>;
  /** Index des aktiven Slots */
  activeSlot: number;
  ammo: number;
  reserveAmmo: number;
  magazineSize: number;
}

/** Aktive Buff-Badges ueber den Status-Balken. */
export interface BuffState {
  buildBuff: boolean;
  gliding: boolean;
  teamGlider: boolean;
  medic: boolean;
}

/** Stand der Match-Steuerung oben links. */
export interface DebugState {
  bots: number;
  endless: boolean;
  friendlyFire: boolean;
  teamMode: boolean;
}
