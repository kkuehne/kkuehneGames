import {
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';

export interface PlayerStateMessage {
  x: number;
  y: number;
  z: number;
  ry: number;
  /** Gleitschirm offen? (nur Paragleiter; schuetzt vor Fallschaden) */
  gliding?: boolean;
  /** true = gerade von einem Sprungpad abgesprungen (Fallschaden-Ausnahme) */
  pad?: boolean;
  /** Liege-Stellung (Taste C) */
  prone?: boolean;
  /** Sprint gehalten (Shift + Bewegung) - verbraucht Ausdauer */
  sprint?: boolean;
  /** Zielfernrohr aktiv - schwere Waffen kosten im Stehen Ausdauer */
  zoom?: boolean;
}

export interface ShootMessage {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  /** Zielfernrohr aktiv? Nur die Sniper unterscheidet Hüftschuss und Scope. */
  zoom?: boolean;
}

export interface SwitchWeaponMessage {
  weaponId: WeaponId;
}

export interface SwitchSlotMessage {
  index: number;
}

export interface CharacterSkillMessage {
  /** Anvisierter Bodenpunkt (Ranger-Luftschlag) */
  x?: number;
  y?: number;
  z?: number;
  /** Blickrichtung (EMP-Laser) */
  dx?: number;
  dy?: number;
  dz?: number;
}

export interface JoinOptions {
  name?: string;
  /** Wie viele KI-Gegner der Raum erzeugen soll (Standard 3) */
  bots?: number;
  /** Schwierigkeit der KI: 'easy' | 'normal' | 'hard' */
  difficulty?: string;
  /**
   * Nur fuer Tests und Werkzeuge: alle Waffen von Anfang an freischalten.
   * Im normalen Spiel kommen Sniper, Minigun und Rakete aus Truhen.
   */
  unlockAll?: boolean;
  /** Fester Karten-Seed (Tests, Wiederholung einer Karte); sonst zufaellig */
  seed?: number;
  /**
   * Nur fuer Tests und Werkzeuge: alle Bots rechnen, auch weit weg vom
   * Spieler (schaltet die Interessen-Zonen ab).
   */
  allBotsActive?: boolean;
  /** Ohne Zeitlimit spielen: kein Rundentimer, die Karte bleibt stehen */
  endless?: boolean;
  /** Teammodus: Freundschaden erlauben (Standard: aus) */
  friendlyFire?: boolean;
  /** Charakter-Skin: 'ranger' | 'cyber' | 'heavy' | 'scout' */
  skinId?: string;
  /** Akzentfarbe: 'cyan' | 'yellow' | 'magenta' | 'lime' | 'orange' | 'violet' */
  accentColor?: string;
  /** Rucksack: 'ammo_pack' | 'builder_pack' | 'medic_pack' | 'glider_pack' */
  backpackId?: string;
  /** Spielmodus: 'ffa' (Standard) oder 'team' */
  gameMode?: string;
  /** Team-Wahl im Teammodus: 'auto' | 'blue' | 'red' */
  team?: string;
  /** Anzeigename des Raums im Lobby-Browser (Standard: "Arena <id>") */
  roomName?: string;
  /**
   * Optionales Raum-Passwort. Es steht **nicht** in den Metadaten - dort
   * veroeffentlicht der Raum nur `hasPassword`.
   */
  password?: string;
}

export interface SetDifficultyMessage {
  difficulty: string;
}

export interface SetBotsMessage {
  count: number;
}

export interface SetEndlessMessage {
  endless: boolean;
}

export interface SetFriendlyFireMessage {
  friendlyFire: boolean;
}

export const ROOM_PASSWORD_ERROR_CODE = 4001;

export const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export const WORLD_ACTIVITY = {
  botRadius: 130,
  /** So oft wird die Naehe neu bestimmt (ms) */
  refreshMs: 100,
  /** Statistik-Log alle ... ms */
  statsMs: 10_000,
} as const;

export const ASSIST_WINDOW_MS = 8_000;

export const BUILD_INTERVAL_TOLERANCE_MS = 10;
