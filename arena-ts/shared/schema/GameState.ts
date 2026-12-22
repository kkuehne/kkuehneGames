/**
 * Schema-Klassen fuer Colyseus (@colyseus/schema 3.x).
 *
 * Sie liegen in `shared/`, weil Server und Client dieselben Typen brauchen:
 * der Server schreibt sie, der Client liest sie typisiert.
 */

import { Schema, ArraySchema, MapSchema, type } from '@colyseus/schema';

import type { GameModeId, TeamId } from '../teams/TeamConfig';

/**
 * Ein fliegendes Projektil mit eigener Ballistik.
 *
 * Geschwindigkeit statt Richtung: so koennen Schwekraft, Beschleunigung und
 * Abbremsen pro Tick unabhaengig projektilweise gerechnet werden.
 */
export class Projectile extends Schema {
  @type('string') ownerId: string = '';
  @type('string') weaponId: string = '';
  @type('number') color: number = 0;
  /** Basisschaden am Anfang der Flugbahn */
  @type('number') damage: number = 0;
  @type('number') x: number = 0;
  @type('number') y: number = 0;
  @type('number') z: number = 0;
  /** Geschwindigkeit in Einheiten/s (nicht normiert) */
  @type('number') vx: number = 0;
  @type('number') vy: number = 0;
  @type('number') vz: number = 0;
  /** 'bullet' | 'pellet' | 'plasma' | 'tracer' | 'rocket' */
  @type('string') kind: string = 'bullet';
  /** Anteil der Erdanziehung auf dieses Projektil */
  @type('number') gravityScale: number = 0;
  /** Beschleunigung entlang der Flugrichtung in Einheiten/s² */
  @type('number') acceleration: number = 0;
  /** Hoechstgeschwindigkeit (0 = unbegrenzt) */
  @type('number') maxSpeed: number = 0;
  /** Schadensabfall: Beginn, Ende und Restmultiplikator in Metern */
  @type('number') damageFalloffStart: number = 0;
  @type('number') damageFalloffEnd: number = 0;
  @type('number') damageFalloffMin: number = 1;
  /** Zurueckgelegte Flugstrecke in Metern */
  @type('number') distance: number = 0;
  /** Explosionsradius in Metern (0 = keine Explosion) */
  @type('number') explosionRadius: number = 0;
  /** Wie viele Bauteile das Projektil noch durchschlaegt */
  @type('number') pierce: number = 0;
  /** Zeitstempel (ms), damit Clients die Restlaufzeit kennen */
  @type('number') bornAt: number = 0;
}

/**
 * Explosiv-Fass - server-autoritativer dynamischer Koerper.
 *
 * Position und Rotation kommen aus dem Rapier-Koerper; der Client
 * interpoliert sie nur. Faellt ein Fass aus der Welt oder explodiert es,
 * verschwindet der Eintrag aus der Map.
 */
export class Barrel extends Schema {
  @type('string') id: string = '';
  @type('number') x: number = 0;
  @type('number') y: number = 0;
  @type('number') z: number = 0;
  @type('number') qx: number = 0;
  @type('number') qy: number = 0;
  @type('number') qz: number = 0;
  @type('number') qw: number = 1;
}

/**
 * Ein Waffen-Slot des Spielers.
 *
 * Slot 0 startet mit der Spitzhacke, die Slots 1-4 nehmen Waffen auf; auch die
 * Spitzhacke ist ablegbar.
 * Dieselbe Waffe darf mehrfach liegen (zwei Schrotflinten mit eigener
 * Munition) - der Slot ist die Identitaet, nicht die Waffenart.
 * `weaponId === ''` heisst: Slot leer.
 */
export class WeaponSlot extends Schema {
  @type('string') weaponId: string = '';
}

/** Ein Spieler mit Position, Blickrichtung und Lebenspunkten. */
export class Player extends Schema {
  @type('string') id: string = '';
  @type('string') name: string = '';
  @type('number') color: number = 0;
  @type('number') x: number = 0;
  @type('number') y: number = 0;
  @type('number') z: number = 0;
  /** Blickrichtung um die Y-Achse (Radiant) */
  @type('number') ry: number = 0;
  @type('number') hp: number = 100;
  @type('number') score: number = 0;
  /** Eigene Eliminierungen (Statistik fuer Siegerpodest und Runden-Reset) */
  @type('number') deaths: number = 0;
  /**
   * Support-Punkte: Beihilfen (Assist am Abschuss, Team-Heilung, eigenes
   * Team-Paket, das ein Kamerad aufhebt). Stehen auf dem Siegerpodest.
   */
  @type('number') support: number = 0;
  @type('boolean') alive: boolean = true;
  /** true = KI-Gegner, false = menschlicher Spieler */
  @type('boolean') isBot: boolean = false;
  /** Zeitstempel (ms), ab dem wiederbelebt wird; 0 = lebt */
  @type('number') respawnAt: number = 0;
  /**
   * Steht die Figur in hohem Gras? Der Server prueft das jeden Tick gegen die
   * Gras-Zonen des `worldSeed` - dieselbe Antwort wie `isInTallGrass()` im
   * Client.
   */
  @type('boolean') inTallGrass: boolean = false;
  /**
   * Getarnt: im hohen Gras und seit mindestens 2 s kein Schuss. Clients
   * blenden Namensschild und Lebensbalken fuer Gegner aus, Bots sehen die
   * Figur nur noch auf unter 4 m.
   */
  @type('boolean') concealed: boolean = false;
  /**
   * Liegt die Figur? (Taste C)
   *
   * Im Liegen sinkt das Tempo auf 35 %, die Kapsel wird flacher und im hohen
   * Gras ist die Figur vollstaendig unsichtbar. Der Server fuehrt den Zustand
   * ueber den `CharacterMotor`.
   */
  @type('boolean') isProne: boolean = false;
  /**
   * Stuetzt sich die aktuelle Waffe ab? (Sniper/LMG, liegend oder an einer
   * Kante auf Brusthoehe) - der Server rechnet es pro Tick.
   */
  @type('boolean') isWeaponMounted: boolean = false;
  /** Ausdauer 0..100: Sprinten und schwere Waffen im Stehen verbrauchen sie */
  @type('number') endurance: number = 100;

  // --- Aussehen ---------------------------------------------------------
  /** Charakter-Skin: 'ranger' | 'cyber' | 'heavy' | 'scout' */
  @type('string') skinId: string = 'ranger';
  /** Akzentfarbe fuer Visier und Leisten: 'cyan' | 'yellow' | ... */
  @type('string') accentColor: string = 'cyan';
  /** Rucksack: 'ammo_pack' | 'builder_pack' | 'medic_pack' | 'glider_pack' */
  @type('string') backpackId: string = 'ammo_pack';
  /** Team im Teammodus: 'blue' | 'red' | 'none' (FFA) */
  @type('string') team: TeamId = 'none';

  // --- Rucksack-Faehigkeit ---------------------------------------------
  /** Zeitstempel (ms), ab dem [F] wieder bereit ist; 0 = sofort bereit */
  @type('number') abilityCooldownEndsAt: number = 0;
  /** Volle Abklingzeit des aktuellen Rucksacks (fuer den HUD-Balken) */
  @type('number') abilityCooldownMs: number = 22_000;

  // --- Charakter-Spezialangriff (Taste Q) -------------------------------
  /**
   * Zeitstempel (ms), ab dem [Q] wieder bereit ist; 0 = sofort bereit.
   *
   * Die Abklingzeit haengt am Charakter (Skin), nicht am Rucksack: der Server
   * setzt sie beim Beitritt und nach jedem Einsatz autoritativ.
   */
  @type('number') characterSkillCooldownUntil: number = 0;
  /** Volle Abklingzeit des Spezialangriffs (fuer den HUD-Balken) */
  @type('number') characterSkillCooldownMs: number = 22_000;

  /** Gleitschirm offen? (nur Optik und Fallschutz) */
  @type('boolean') isGliding: boolean = false;
  /** Zeitstempel (ms), bis zu dem der Baupaket-Buff laeuft; 0 = kein Buff */
  @type('number') buildBuffEndsAt: number = 0;

  // --- Waffen -----------------------------------------------------------
  /**
   * Vier Waffen-Slots (`WEAPON_SLOT_COUNT`): 0 = Spitzhacke, 1-3 Waffen.
   * Doppelte Waffen sind erlaubt - jede hat ihre eigene Munition.
   */
  @type([WeaponSlot]) weapons = new ArraySchema<WeaponSlot>();
  /** Index des aktiven Slots (0-3) */
  @type('number') activeSlot: number = 0;
  /** Aktive Waffe (Slot 1 = Spitzhacke) */
  @type('string') currentWeaponId: string = 'pickaxe';
  /** Schüsse im Magazin der aktiven Waffe */
  @type('number') ammo: number = 1;
  /** Reservemunition der aktiven Schusswaffe (Spitzhacke: 0) */
  @type('number') reserveAmmo: number = 0;
  /** Wird gerade nachgeladen? */
  @type('boolean') isReloading: boolean = false;
  /** Zeitstempel (ms), zu dem das Nachladen fertig ist; 0 = kein Nachladen */
  @type('number') reloadEndsAt: number = 0;
  /** Minigun-Hitze 0..1 (nur bei der Minigun relevant) */
  @type('number') heat: number = 0;
  /** Minigun ueberhitzt: sperrt den Abzug fuer 2,5 s */
  @type('boolean') isOverheated: boolean = false;
  /**
   * Zeitstempel (ms), bis zu dem die Figur brennt; 0 = kein Brand.
   *
   * Gesetzt vom Flammenwerfer (3 s), geloescht beim Sprung ins Wasser
   * (y <= 0). Clients zeichnen daraus kleine Flammen an der Figur.
   */
  @type('number') burningUntil: number = 0;
  /** Wer den Brand gelegt hat (fuer Kill-Feed und Support-Punkte) */
  @type('string') burnedBy: string = '';

  // --- Schild -----------------------------------------------------------
  /** Schildpunkte; Schaden geht zuerst hier weg */
  @type('number') shield: number = 0;
  @type('number') maxShield: number = 100;
  /** Freigeschaltete Waffen als Bitfeld (siehe LootTypes) */
  /** Beim Spawn nur die Spitzhacke (Bit 64) - Schusswaffen kommen aus Loot */
  @type('number') weaponMask: number = 64;
}

/** Ein Loot-Item in der Welt (Tropfen aus Truhen oder feste Spawns). */
export class LootItemSchema extends Schema {
  @type('string') id: string = '';
  /** 'health' | 'shield' | 'weapon' */
  @type('string') kind: string = 'health';
  /** 'common' | 'rare' | 'epic' | 'legendary' */
  @type('string') rarity: string = 'common';
  /** Nur bei kind = 'weapon' gefuellt */
  @type('string') weaponId: string = '';
  @type('number') x: number = 0;
  @type('number') y: number = 0;
  @type('number') z: number = 0;
  /** Farbe fuer den Bodenring */
  @type('number') color: number = 0;
  /** Ablaufzeitpunkt (ms); 0 = bleibt liegen */
  @type('number') expiresAt: number = 0;
  /** Menge (nur Munitionskisten: Schuss je Waffe) */
  @type('number') amount: number = 0;
}

/**
 * Ein abgeworfenes Team-Paket (Munition oder Bau).
 *
 * Der Server legt es ab, Verbündete laufen darueber und bekommen ihre Wirkung.
 * Clients zeichnen daraus eine leuchtende Team-Kiste in der Farbe des Werfers.
 */
export class TeamPack extends Schema {
  @type('string') id: string = '';
  /** 'ammo' | 'build' */
  @type('string') kind: string = 'ammo';
  @type('string') ownerId: string = '';
  /** 'blue' | 'red' | 'none' */
  @type('string') team: TeamId = 'none';
  @type('number') x: number = 0;
  @type('number') y: number = 0;
  @type('number') z: number = 0;
  /** Aufsammel-Radius in Metern */
  @type('number') radius: number = 1.9;
  /** Zeitstempel (ms), ab dem das Paket verschwindet */
  @type('number') expiresAt: number = 0;
  /** Zeitstempel (ms), ab dem es aufgehoben werden darf (kurze Sperre) */
  @type('number') armedAt: number = 0;
}

/** Eine interaktive Truhe. */
export class LootChestSchema extends Schema {
  @type('string') id: string = '';
  @type('number') x: number = 0;
  @type('number') y: number = 0;
  @type('number') z: number = 0;
  /** Blickrichtung des Deckels (Radiant) */
  @type('number') ry: number = 0;
  /** 'normal' | 'golden' - goldene Truhen sind groesser und spendabler */
  @type('string') tier: string = 'normal';
  /** true = offen (Loot liegt davor), false = geschlossen */
  @type('boolean') isOpened: boolean = false;
  /** Zeitpunkt (ms), zu dem die Truhe wieder schliesst */
  @type('number') reopensAt: number = 0;
}

/** Ein platziertes Bauteil im Raster. */
export class BuildingPieceSchema extends Schema {
  @type('string') id: string = '';
  /** 'wall' | 'floor' | 'ramp' */
  @type('string') type: string = 'wall';
  /** 'wood' | 'metal' | 'stone' - nur der Feuerschaden unterscheidet */
  @type('string') material: string = 'wood';
  @type('number') gridX: number = 0;
  @type('number') gridY: number = 0;
  @type('number') gridZ: number = 0;
  /** 0, 90, 180 oder 270 */
  @type('number') rotationY: number = 0;
  /** Gelaendehoehe unter dem Feld (0 auf flachem Grund) */
  @type('number') baseY: number = 0;
  @type('number') hp: number = 100;
  @type('number') maxHp: number = 100;
  @type('string') ownerId: string = '';
}

/** Kompletter Raumzustand. */
export class GameState extends Schema {
  @type({ map: Player }) players = new MapSchema<Player>();
  @type({ map: Projectile }) projectiles = new MapSchema<Projectile>();
  @type({ map: Barrel }) barrels = new MapSchema<Barrel>();
  @type({ map: BuildingPieceSchema }) buildings = new MapSchema<BuildingPieceSchema>();
  @type({ map: LootItemSchema }) loot = new MapSchema<LootItemSchema>();
  @type({ map: LootChestSchema }) chests = new MapSchema<LootChestSchema>();
  /** Abgeworfene Team-Pakete (Munition/Bau) der aktuellen Runde */
  @type({ map: TeamPack }) teamPacks = new MapSchema<TeamPack>();
  /** Schwierigkeit der KI-Gegner: 'easy' | 'normal' | 'hard' */
  @type('string') difficulty: string = 'normal';
  /** Wie viele KI-Gegner gerade im Raum sind (aenderbar zur Laufzeit) */
  @type('number') bots: number = 0;
  /**
   * Seed der aktuellen Open World. Aendert er sich, bauen alle Clients ihre
   * Welt vollstaendig neu auf (Runden-Reset). Der Server ist die einzige
   * Quelle dieses Werts.
   */
  @type('number') worldSeed: number = 0;
  /**
   * Altname von `worldSeed`. Bleibt im Schema, damit aeltere Clients und Tests
   * weiter funktionieren; der Server schreibt immer denselben Wert in beide.
   */
  @type('number') mapSeed: number = 0;
  /** Laufende Rundennummer, beginnt bei 1 */
  @type('number') round: number = 1;
  /** Zeitstempel (ms), zu dem die Runde endet; 0 = keine Runde aktiv */
  @type('number') roundEndsAt: number = 0;
  /** true = Endlosmodus: kein Rundentimer, die Karte bleibt stehen */
  @type('boolean') endless: boolean = false;
  /** Spielmodus: 'ffa' (jeder gegen jeden) oder 'team' (Blau gegen Rot) */
  @type('string') gameMode: GameModeId = 'ffa';
  /** Eliminierungen von Team Blau im Teammodus */
  @type('number') blueScore: number = 0;
  /** Eliminierungen von Team Rot im Teammodus */
  @type('number') redScore: number = 0;
  /**
   * true = Freundschaden im Teammodus erlaubt.
   * Im FFA ohne Bedeutung, weil dort niemand ein Team traegt.
   */
  @type('boolean') friendlyFire: boolean = false;
  /**
   * Phase des Matches: 'playing' oder 'ended'.
   * In `ended` steht das Siegerpodest, danach setzt der Server die Arena
   * zurueck (Bauteile weg, Truhen voll, Punkte und HP zurueck).
   */
  @type('string') matchPhase: MatchPhaseId = 'playing';
  /**
   * Kills, die die aktuelle Runde entscheiden: 15 im FFA, 25 im Teammodus.
   * Steht im Schema, damit HUD und Clients dasselbe Ziel anzeigen.
   */
  @type('number') killLimit: number = 15;
  /** Titel des Rundensiegers ("Anna gewinnt die Runde"); '' = keine Entscheidung */
  @type('string') winnerTitle: string = '';
  /**
   * Restzeit des Siegerpodests in ganzen Sekunden. 0 = kein Reset offen.
   * Der Client zeigt daraus "Neue Welt wird generiert in Xs ...".
   */
  @type('number') resetCountdown: number = 0;
}

/** Wie in `server/match/MatchManager.ts` - hier nur als Schema-Typ. */
export type MatchPhaseId = 'playing' | 'ended';
