/**
 * Aussehen der Spielfiguren: Skin, Akzentfarbe und Rucksack.
 *
 * Die Datei liegt in `shared/`, weil alle drei Seiten dieselben Werte brauchen:
 * der Client baut daraus das 3D-Rig, der Server prueft und speichert die Wahl,
 * die Bots bekommen ihre Looks aus derselben Tabelle.
 *
 * Nur Zeichenketten-IDs wandern durchs Netz - Farben und Masse bleiben lokal.
 */

import {
  BACKPACKS,
  BACKPACK_IDS,
  DEFAULT_BACKPACK_ID,
  isBackpackId,
  normalizeBackpackId,
  type BackpackDefinition,
  type BackpackId,
} from './BackpackConfig';

/**
 * Rucksaecke liegen in `BackpackConfig.ts` - dort stehen auch die Werte, mit
 * denen Server und HUD rechnen. Hier werden sie nur weitergereicht, damit
 * bestehende Importe (`SkinConfig`) weiter funktionieren.
 */
export {
  BACKPACKS,
  BACKPACK_IDS,
  isBackpackId,
  type BackpackDefinition,
  type BackpackId,
};

export type SkinId = 'ranger' | 'cyber' | 'heavy' | 'scout';
export type AccentColorId = 'cyan' | 'yellow' | 'magenta' | 'lime' | 'orange' | 'violet';

export const SKIN_IDS: readonly SkinId[] = ['ranger', 'cyber', 'heavy', 'scout'];
export const ACCENT_COLOR_IDS: readonly AccentColorId[] = [
  'cyan',
  'yellow',
  'magenta',
  'lime',
  'orange',
  'violet',
];

/**
 * Spezialangriff je Charakter (Taste **Q**).
 *
 * Jeder Skin bringt genau einen eigenen Angriff mit - die Werte stehen hier,
 * damit Server (Schaden, Radius, Abklingzeit) und Client (HUD, VFX, Audio)
 * dieselbe Wahrheit lesen. Wie beim Aussehen wandern nur IDs durchs Netz.
 */
export type SkillId =
  | 'tactical_air_strike'
  | 'neon_shuriken_fan'
  | 'seismic_slam'
  | 'emp_laser';

export interface SkillDefinition {
  id: SkillId;
  /** Taste im HUD */
  key: string;
  /** Name fuer HUD, Startmenue und Kill-Feed */
  label: string;
  /** Kurzform fuer die Charakter-Karte */
  short: string;
  /** Zeichen fuer das HUD-Widget */
  icon: string;
  /** Rolle des Charakters (Taktik, Ninja, Panzer, Tech) */
  role: string;
  /** Ein Satz Wirkung - steht auf den Charakter-Karten im Startmenue */
  description: string;
  cooldownMs: number;
  /** Reichweite in Metern (Zielpunkt bzw. Strahl/Flugbahn) */
  range: number;
  /** Wirkungsradius in Metern (0 = kein Radius) */
  radius: number;
  /** Schaden pro Treffer/Einschlag */
  damage: number;
  /** Anzahl Einschlaege (Ranger) bzw. Projektile (Cyber) */
  count: number;
  /** Strukturschaden je Treffer an gebauten Bauteilen */
  structureDamage: number;
  /** Fluggeschwindigkeit eigener Projektile in m/s (0 = keine) */
  projectileSpeed: number;
  /** Gesamtstreuung des Faechers im Bogenmass (nur Cyber) */
  spreadRad: number;
  /** Vorwarnzeit bis zum ersten Einschlag in ms */
  warningMs: number;
  /** Abstand zwischen zwei Einschlaegen in ms */
  staggerMs: number;
  /** Rueckstoss-Impuls in m/s */
  impulse: number;
  /** Wie lange ein Treffer markiert bleibt (ms) */
  revealMs: number;
  /** Schadensfaktor auf Schildpunkte (EMP-Laser: 2) */
  shieldMultiplier: number;
}

/**
 * Die vier Spezialangriffe.
 *
 * Alle Zahlen sind bewusst rund: 30/55/50 Schaden, 4/8 m Radius, 35/40 m
 * Reichweite. Ein Treffer im Radius macht vollen Schaden - kein Abfall, damit
 * ein Luftschlag auf ein 3x3-Feld verlaesslich trifft.
 */
export const SKILLS: Record<SkillId, SkillDefinition> = {
  tactical_air_strike: {
    id: 'tactical_air_strike',
    key: 'Q',
    label: 'Taktik-Luftschlag',
    short: 'Luftschlag',
    icon: '◎',
    role: 'Taktik',
    description:
      'Markiert den Bodenpunkt (bis 35 m) und ruft nach 0,8 s drei Mikro-Raketen herab: je 30 Schaden im 4-m-Radius.',
    cooldownMs: 22_000,
    range: 35,
    radius: 4,
    damage: 30,
    count: 3,
    structureDamage: 60,
    projectileSpeed: 0,
    spreadRad: 0,
    warningMs: 800,
    staggerMs: 130,
    impulse: 7,
    revealMs: 0,
    shieldMultiplier: 1,
  },
  neon_shuriken_fan: {
    id: 'neon_shuriken_fan',
    key: 'Q',
    label: 'Neon-Shuriken-Faecher',
    short: 'Shuriken',
    icon: '✳',
    role: 'Ninja',
    description:
      'Ninja-Ausfallschritt und drei rasende Neon-Wurfsterne im engen Faecher: je 30 Schaden, durchschlagen eine Holzwand.',
    cooldownMs: 16_000,
    range: 46,
    radius: 0,
    damage: 30,
    count: 3,
    structureDamage: 0,
    projectileSpeed: 88,
    spreadRad: 0.16,
    warningMs: 0,
    staggerMs: 0,
    impulse: 0,
    revealMs: 0,
    shieldMultiplier: 1,
  },
  seismic_slam: {
    id: 'seismic_slam',
    key: 'Q',
    label: 'Seismischer Bodenschlag',
    short: 'Bodenschlag',
    icon: '⬢',
    role: 'Panzer',
    description:
      'Schockwelle im 8-m-Radius: 55 Schaden, schleudert Gegner hoch und zertruemmmert Holzwandteile (180 Strukturschaden).',
    cooldownMs: 22_000,
    range: 8,
    radius: 8,
    damage: 55,
    count: 1,
    structureDamage: 180,
    projectileSpeed: 0,
    spreadRad: 0,
    warningMs: 250,
    staggerMs: 0,
    impulse: 15,
    revealMs: 0,
    shieldMultiplier: 1,
  },
  emp_laser: {
    id: 'emp_laser',
    key: 'Q',
    label: 'EMP-Laserstrahl',
    short: 'EMP-Laser',
    icon: '⌁',
    role: 'Tech',
    description:
      'Sofortiger, piercender Ionen-Strahl (40 m): 50 Schaden, doppelt gegen Schild und Ruestung, markiert Treffer 4 s fuer das Team.',
    cooldownMs: 20_000,
    range: 40,
    radius: 0,
    damage: 50,
    count: 1,
    structureDamage: 100,
    projectileSpeed: 0,
    spreadRad: 0,
    warningMs: 0,
    staggerMs: 0,
    impulse: 0,
    revealMs: 4000,
    shieldMultiplier: 2,
  },
};

export const SKILL_IDS: readonly SkillId[] = [
  'tactical_air_strike',
  'neon_shuriken_fan',
  'seismic_slam',
  'emp_laser',
];

/**
 * Waffen-Kennung der Shuriken-Projektile.
 *
 * Sie steht nicht in der Waffen-Tabelle (Shuriken sind kein Loot und haben
 * keine Munition), aber Server und Client muessen die Geschosse auseinander
 * halten koennen.
 */
export const SKILL_SHURIKEN_WEAPON_ID = 'skill_shuriken';

/** Ein Treffer eines Spezialangriffs (im Broadcast-Event). */
export interface SkillHitReport {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  /** Abgezogener Schaden */
  damage: number;
  hp: number;
  shield: number;
  /** Zeitstempel (ms), bis zu dem der Treffer markiert bleibt; 0 = nicht */
  markedUntil: number;
}

/** Stufe einer Spezialangriff-Meldung. */
export type SkillStage = 'warn' | 'cast' | 'impact' | 'beam' | 'hit';

/**
 * Broadcast `character_skill_fx`.
 *
 * Ein Ereignis, drei Aufgaben: Start (Werfer, Ort), Ziel (Punkt/Richtung) und
 * Treffer (wer wieviel abbekommen hat). Client-Effekte, Kamera-Shake und Audio
 * haengen allein an dieser Nachricht - der Server bleibt die Wahrheit.
 */
export interface CharacterSkillEvent {
  type: SkillId;
  stage: SkillStage;
  skinId: SkinId;
  byId: string;
  byName: string;
  /** Team des Werfers ('none' im FFA) - Marker sieht nur das eigene Team */
  team: string;
  /** Ursprung (Brusthoehe des Werfers) */
  x: number;
  y: number;
  z: number;
  /** Zielpunkt (Bodenmarkierung, Strahlende, Einschlag) */
  tx: number;
  ty: number;
  tz: number;
  /** Blickrichtung (Strahl/Shuriken) */
  dx?: number;
  dy?: number;
  dz?: number;
  radius: number;
  impulse: number;
  warningMs: number;
  markedUntil?: number;
  /** 1-basierender Einschlag bei mehrstufigen Angriffen */
  impactIndex?: number;
  hits?: SkillHitReport[];
  /** Richtungen der Shuriken (Cyber-Faecher) */
  rays?: Array<{ x: number; y: number; z: number }>;
  /** Zerstoerte Bauteile */
  pieces?: string[];
}
/** Helm- und Visierbauform je Skin (der Rig wertet das aus). */
export type VisorStyle = 'band' | 'slit' | 'goggles' | 'visor';
export type ShoulderStyle = 'plate' | 'fin' | 'pauldron' | 'pad';

/** Masse der Einzelteile - das Skelett (Gelenkpositionen) bleibt fuer alle gleich. */
export interface SkinBuild {
  /** Breite des Torsos in Metern */
  torsoWidth: number;
  /** Tiefe des Torsos in Metern */
  torsoDepth: number;
  /** Dicke von Ober- und Unterschenkeln */
  limbWidth: number;
  /** Groesse der Schulterpolster */
  shoulderScale: number;
  /** Kopfmasse */
  headScale: number;
}

export interface SkinDefinition {
  id: SkinId;
  /** Anzeigename im Startmenue */
  name: string;
  /** Kurzrolle fuer den Chip im Startmenue */
  role: string;
  /** Ein Satz zur Rolle */
  tagline: string;
  /** Spezialangriff auf Taste Q */
  skill: SkillId;
  /** Grundfarben der Ruestung */
  palette: {
    primary: number;
    secondary: number;
    trim: number;
    boots: number;
    metal: number;
  };
  build: SkinBuild;
  visor: VisorStyle;
  shoulders: ShoulderStyle;
  /** Zusaetzliche Platten und Riemen (0 = schlank, 1 = schwer) */
  armor: number;
}

/**
 * Vier Charaktere. Die Palette ist bewusst gedeckt - die einzige gesaettigte
 * Farbe am Koerper ist der gewaehlte Akzent (Visier, Zierleisten, Triebwerke).
 */
export const SKINS: Record<SkinId, SkinDefinition> = {
  ranger: {
    id: 'ranger',
    name: 'Ranger',
    role: 'Taktik',
    tagline: 'Taktik-Soldat · Plattenweste und Feldrucksack',
    skill: 'tactical_air_strike',
    palette: {
      primary: 0x53603f,
      secondary: 0x252b22,
      trim: 0x93a184,
      boots: 0x15181a,
      metal: 0x6d757c,
    },
    build: {
      torsoWidth: 0.44,
      torsoDepth: 0.26,
      limbWidth: 1,
      shoulderScale: 1,
      headScale: 1,
    },
    visor: 'band',
    shoulders: 'plate',
    armor: 0.55,
  },
  cyber: {
    id: 'cyber',
    name: 'Cyber',
    role: 'Ninja',
    tagline: 'Neon-Ninja · schlank, lautlos, leuchtende Kanten',
    skill: 'neon_shuriken_fan',
    palette: {
      primary: 0x151a2e,
      secondary: 0x0a0e1a,
      trim: 0x2f3f66,
      boots: 0x090c14,
      metal: 0x4c5875,
    },
    build: {
      torsoWidth: 0.4,
      torsoDepth: 0.23,
      limbWidth: 0.88,
      shoulderScale: 0.85,
      headScale: 0.95,
    },
    visor: 'visor',
    shoulders: 'fin',
    armor: 0.2,
  },
  heavy: {
    id: 'heavy',
    name: 'Heavy',
    role: 'Panzer',
    tagline: 'Juggernaut · Stahlplatten, breite Schultern, Visierschlitz',
    skill: 'seismic_slam',
    palette: {
      primary: 0x6b7078,
      secondary: 0x2f3338,
      trim: 0xa9b0b8,
      boots: 0x1b1e22,
      metal: 0x9aa2ab,
    },
    build: {
      torsoWidth: 0.54,
      torsoDepth: 0.32,
      limbWidth: 1.28,
      shoulderScale: 1.45,
      headScale: 1.05,
    },
    visor: 'slit',
    shoulders: 'pauldron',
    armor: 1,
  },
  scout: {
    id: 'scout',
    name: 'Scout',
    role: 'Tech',
    tagline: 'Tech-Aufklärer · leichtes Gerüst, Antenne, Datenbrille',
    skill: 'emp_laser',
    palette: {
      primary: 0x99a6b3,
      secondary: 0x36404a,
      trim: 0xd7e2ec,
      boots: 0x232b33,
      metal: 0x7f8b96,
    },
    build: {
      torsoWidth: 0.42,
      torsoDepth: 0.25,
      limbWidth: 0.94,
      shoulderScale: 0.8,
      headScale: 0.98,
    },
    visor: 'goggles',
    shoulders: 'pad',
    armor: 0.4,
  },
};

export interface AccentColorDefinition {
  id: AccentColorId;
  name: string;
  /** Farbe fuer Three.js-Materialien */
  hex: number;
  /** Dieselbe Farbe fuer CSS-Chips im Startmenue */
  css: string;
}

export const ACCENT_COLORS: Record<AccentColorId, AccentColorDefinition> = {
  cyan: { id: 'cyan', name: 'Cyan', hex: 0x38e8ff, css: '#38e8ff' },
  yellow: { id: 'yellow', name: 'Gelb', hex: 0xffd24a, css: '#ffd24a' },
  magenta: { id: 'magenta', name: 'Magenta', hex: 0xff4fd8, css: '#ff4fd8' },
  lime: { id: 'lime', name: 'Limette', hex: 0x9cff5a, css: '#9cff5a' },
  orange: { id: 'orange', name: 'Orange', hex: 0xff8a3d, css: '#ff8a3d' },
  violet: { id: 'violet', name: 'Violett', hex: 0xa98bff, css: '#a98bff' },
};

/** Vollstaendiger Look eines Spielers. */
export interface SkinConfig {
  skinId: SkinId;
  accentColor: AccentColorId;
  backpackId: BackpackId;
}

export const DEFAULT_SKIN_CONFIG: SkinConfig = {
  skinId: 'ranger',
  accentColor: 'cyan',
  backpackId: DEFAULT_BACKPACK_ID,
};

export function isSkinId(value: unknown): value is SkinId {
  return typeof value === 'string' && (SKIN_IDS as readonly string[]).includes(value);
}

export function isSkillId(value: unknown): value is SkillId {
  return typeof value === 'string' && (SKILL_IDS as readonly string[]).includes(value);
}

export function isAccentColorId(value: unknown): value is AccentColorId {
  return typeof value === 'string' && (ACCENT_COLOR_IDS as readonly string[]).includes(value);
}

/** Wie `isSkinId`, aber mit Rueckfall statt `null` - fuer Server und Client. */
export function normalizeSkinId(value: unknown, fallback: SkinId = DEFAULT_SKIN_CONFIG.skinId): SkinId {
  return isSkinId(value) ? value : fallback;
}

export function normalizeAccentColor(
  value: unknown,
  fallback: AccentColorId = DEFAULT_SKIN_CONFIG.accentColor
): AccentColorId {
  return isAccentColorId(value) ? value : fallback;
}

export function normalizeBackpack(
  value: unknown,
  fallback: BackpackId = DEFAULT_SKIN_CONFIG.backpackId
): BackpackId {
  return normalizeBackpackId(value, fallback);
}

/**
 * Prueft eine Auswahl, die vom Client kommt (Join, localStorage, URL).
 * Unbekannte oder fehlende Werte werden einzeln ersetzt, nicht komplett verworfen.
 */
export function normalizeSkinConfig(input: unknown): SkinConfig {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  return {
    skinId: normalizeSkinId(source.skinId ?? source.skin),
    accentColor: normalizeAccentColor(source.accentColor ?? source.accent),
    backpackId: normalizeBackpack(source.backpackId ?? source.backpack),
  };
}

export function skinDefinition(config: SkinConfig): SkinDefinition {
  return SKINS[config.skinId];
}

/** Spezialangriff eines Skins (unbekannte IDs fallen auf den Ranger zurueck). */
export function skillForSkinId(skinId: unknown): SkillDefinition {
  return SKILLS[SKINS[normalizeSkinId(skinId)].skill];
}

/** Spezialangriff eines Spielers - `skinId` im Schema ist nur ein String. */
export function skillForPlayer(player: { skinId?: string } | null | undefined): SkillDefinition {
  return skillForSkinId(player?.skinId);
}

export function accentColor(config: Pick<SkinConfig, 'accentColor'>): AccentColorDefinition {
  return ACCENT_COLORS[config.accentColor];
}

/**
 * Passender Look fuer einen Bot - nach Namen, damit auch eigene Bot-Listen
 * ohne weitere Angaben sinnvoll aussehen.
 */
export function skinForBotName(name: string): SkinConfig {
  const lower = name.toLowerCase();

  // Architekt baut Festungen: leicht, gelber Akzent (gut sichtbar auf der Karte)
  if (/architekt|builder|baumeister/.test(lower)) {
    return { skinId: 'scout', accentColor: 'yellow', backpackId: 'builder_pack' };
  }
  // Rusher geht nah ran: schwer gepanzert
  if (/rusher|sturm|heavy|juggernaut/.test(lower)) {
    return { skinId: 'heavy', accentColor: 'orange', backpackId: 'ammo_pack' };
  }
  // Schraeubchen: Neon-Ninja mit Gleitschirm
  if (/schr(ä|ae|a)ubchen/.test(lower) || /cyber|ninja/.test(lower)) {
    return { skinId: 'cyber', accentColor: 'cyan', backpackId: 'glider_pack' };
  }
  if (/scout|sp(ä|ae)h|kundschafter|aufkl/.test(lower)) {
    return { skinId: 'scout', accentColor: 'lime', backpackId: 'glider_pack' };
  }
  if (/medic|sani|arzt|sanit(ä|ae)ter/.test(lower)) {
    return { skinId: 'ranger', accentColor: 'lime', backpackId: 'medic_pack' };
  }
  if (/sniper|sch(ü|ue)tz|sch(ue|ut)tz/.test(lower)) {
    return { skinId: 'ranger', accentColor: 'violet', backpackId: 'ammo_pack' };
  }

  return { ...DEFAULT_SKIN_CONFIG };
}
