/**
 * Aussehen der Spielfiguren: Skin, Akzentfarbe und Rucksack.
 *
 * Die Datei liegt in `shared/`, weil alle drei Seiten dieselben Werte brauchen:
 * der Client baut daraus das 3D-Rig, der Server prueft und speichert die Wahl,
 * die Bots bekommen ihre Looks aus derselben Tabelle.
 *
 * Nur Zeichenketten-IDs wandern durchs Netz - Farben und Masse bleiben lokal.
 */

export type SkinId = 'ranger' | 'cyber' | 'heavy' | 'scout';
export type AccentColorId = 'cyan' | 'yellow' | 'magenta' | 'lime' | 'orange' | 'violet';
export type BackpackId = 'jetpack' | 'ammo_pack' | 'none';

export const SKIN_IDS: readonly SkinId[] = ['ranger', 'cyber', 'heavy', 'scout'];
export const ACCENT_COLOR_IDS: readonly AccentColorId[] = [
  'cyan',
  'yellow',
  'magenta',
  'lime',
  'orange',
  'violet',
];
export const BACKPACK_IDS: readonly BackpackId[] = ['jetpack', 'ammo_pack', 'none'];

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

export interface BackpackDefinition {
  id: BackpackId;
  name: string;
  hint: string;
}

export const BACKPACKS: Record<BackpackId, BackpackDefinition> = {
  jetpack: { id: 'jetpack', name: 'Jetpack', hint: 'zwei Tanks, leuchtende Düsen' },
  ammo_pack: { id: 'ammo_pack', name: 'Munition', hint: 'Kiste, Gurte, Magazine' },
  none: { id: 'none', name: 'Ohne', hint: 'freier Rücken' },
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
  backpackId: 'ammo_pack',
};

export function isSkinId(value: unknown): value is SkinId {
  return typeof value === 'string' && (SKIN_IDS as readonly string[]).includes(value);
}

export function isAccentColorId(value: unknown): value is AccentColorId {
  return typeof value === 'string' && (ACCENT_COLOR_IDS as readonly string[]).includes(value);
}

export function isBackpackId(value: unknown): value is BackpackId {
  return typeof value === 'string' && (BACKPACK_IDS as readonly string[]).includes(value);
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
  return isBackpackId(value) ? value : fallback;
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
    return { skinId: 'scout', accentColor: 'yellow', backpackId: 'none' };
  }
  // Rusher geht nah ran: schwer gepanzert
  if (/rusher|sturm|heavy|juggernaut/.test(lower)) {
    return { skinId: 'heavy', accentColor: 'orange', backpackId: 'ammo_pack' };
  }
  // Schraeubchen: Neon-Ninja mit Jetpack
  if (/schr(ä|ae|a)ubchen/.test(lower) || /cyber|ninja/.test(lower)) {
    return { skinId: 'cyber', accentColor: 'cyan', backpackId: 'jetpack' };
  }
  if (/scout|sp(ä|ae)h|kundschafter|aufkl/.test(lower)) {
    return { skinId: 'scout', accentColor: 'lime', backpackId: 'jetpack' };
  }
  if (/sniper|sch(ü|ue)tz|sch(ue|ut)tz/.test(lower)) {
    return { skinId: 'ranger', accentColor: 'violet', backpackId: 'ammo_pack' };
  }

  return { ...DEFAULT_SKIN_CONFIG };
}
