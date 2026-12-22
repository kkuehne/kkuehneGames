import type { BuildPieceType } from '@arena/shared/building/BuildingConfig';
import type { SpawnPoint } from '@arena/shared/config/GameConfig';
import {
  DEFAULT_DIFFICULTY,
  getBotDifficulty,
  type BotDifficultyId,
  type BotDifficultyPreset,
} from '@arena/shared/ai/BotDifficulty';
import type { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';
import {
  normalizeSkinConfig,
  skinForBotName,
  type SkinConfig,
} from '@arena/shared/customization/SkinConfig';
import { planBotTeams, type GameModeId, type TeamId } from '@arena/shared/teams/TeamConfig';

import type { GameState, Player } from '../schema/GameState.ts';
import type { ShotSpec } from '../weapons/BaseWeapon.ts';
import type { WeaponInventory } from '../weapons/WeaponInventory.ts';
import { BotController } from './BotController.ts';
import type { NavGrid } from './NavGrid.ts';

export interface BotSpawnConfig {
  name: string;
  weaponId: WeaponId;
  /** Ohne Angabe entscheidet der Name (siehe `skinForBotName`) */
  look?: Partial<SkinConfig>;
}

/**
 * Die drei Standard-Bots. Der Look passt zur Rolle: Rusher schwer gepanzert,
 * Architekt leicht mit gelbem Akzent, Schraeubchen als Neon-Ninja.
 */
const DEFAULT_BOTS: readonly BotSpawnConfig[] = [
  { name: '[BOT] Architekt', weaponId: 'pistol' },
  { name: '[BOT] Rusher', weaponId: 'shotgun' },
  { name: '[BOT] Schräubchen', weaponId: 'blaster' },
];

export interface BotWorldUpdate {
  state: GameState;
  physics: PhysicsWorld | null;
  /** Begehbares Raster fuer A*-Wegfindung */
  nav?: NavGrid | null;
  /** Wie viele Bauteile ein Bot gerade in der Welt hat (Bau-Deckel) */
  ownedPieces?: (botId: string) => number;
  /** Team eines Spielers (fuer Freundschutz und Deckung von Teamkameraden) */
  teamOf?: (playerId: string) => TeamId;
  spawnProjectile: (ownerId: string, owner: Player, shot: ShotSpec) => void;
  /** Bot baut ein Bauteil (ueber das BuildingSystem des Raums) */
  requestBuild: (
    botId: string,
    type: BuildPieceType,
    gridX: number,
    gridY: number,
    gridZ: number,
    rotationY: number
  ) => boolean;
  /**
   * Interessen-Zone: nur Bots, fuer die das `true` liefert, werden gerechnet.
   * Ohne Angabe rechnen alle (Werkzeuge und Tests).
   */
  awake?: (botId: string) => boolean;
}

/**
 * BotManager - haelt die KI-Gegner des Raums.
 *
 * Er legt die Bots als normale Spieler in den Zustand (deshalb sehen Clients sie
 * wie Mitspieler) und ruft in jedem Simulationsschritt ihre Steuerung auf.
 */
export class BotManager {
  private readonly bots = new Map<string, BotController>();
  private readonly configs: readonly BotSpawnConfig[];
  private difficultyId: BotDifficultyId;
  /** Wie viele Bots insgesamt erzeugt wurden - IDs werden nie wiederverwendet */
  private spawned = 0;

  constructor(
    configs: readonly BotSpawnConfig[] = DEFAULT_BOTS,
    difficulty: BotDifficultyId = DEFAULT_DIFFICULTY
  ) {
    this.configs = configs;
    this.difficultyId = difficulty;
  }

  public get count(): number {
    return this.bots.size;
  }

  public get difficulty(): BotDifficultyPreset {
    return getBotDifficulty(this.difficultyId);
  }

  /** Schwierigkeit wechseln - gilt sofort fuer alle vorhandenen Bots. */
  public setDifficulty(difficulty: BotDifficultyId): boolean {
    if (difficulty === this.difficultyId) return false;

    this.difficultyId = difficulty;
    for (const bot of this.bots.values()) bot.setDifficulty(difficulty);
    return true;
  }

  public get controllers(): BotController[] {
    return [...this.bots.values()];
  }

  /** Erzeugt die Bots und traegt sie in den Zustand ein. */
  public spawnAll(
    state: GameState,
    count = this.configs.length,
    spawns: readonly SpawnPoint[] = []
  ): void {
    const wanted = Math.max(0, Math.floor(count));

    for (let index = 0; index < wanted; index += 1) {
      const id = `bot-${index + 1}`;
      if (this.bots.has(id)) continue;
      this.spawnOne(state, index, spawns);
    }

    this.spawned = Math.max(this.spawned, wanted);
  }

  /**
   * Bot-Zahl zur Laufzeit setzen.
   *
   * Fehlende Bots kommen dazu (mit versetztem Startpunkt), ueberzaehlige
   * verlassen den Raum inklusive Kapsel. Damit wirkt `?bots=` auch dann, wenn
   * der Raum schon von jemand anderem erstellt wurde.
   */
  public setCount(
    state: GameState,
    count: number,
    spawns: readonly SpawnPoint[],
    physics: PhysicsWorld | null
  ): number {
    const wanted = Math.max(0, Math.min(24, Math.floor(count)));

    // Ueberzaehlige zuerst - die zuletzt erzeugten fliegen raus
    const ids = [...this.bots.keys()].sort((a, b) => numberSuffix(b) - numberSuffix(a));
    while (this.bots.size > wanted && ids.length > 0) {
      const id = ids.shift()!;
      this.bots.get(id)?.detach(physics);
      this.bots.delete(id);
      state.players.delete(id);
    }

    while (this.bots.size < wanted) {
      this.spawnOne(state, this.spawned, spawns);
      this.spawned += 1;
    }

    return this.bots.size;
  }

  /** Einen einzelnen Bot erzeugen und in den Zustand eintragen. */
  private spawnOne(state: GameState, index: number, spawns: readonly SpawnPoint[]): void {
    const id = `bot-${index + 1}`;
    if (this.bots.has(id)) return;

    const config = this.configs[index % this.configs.length]!;
    const spawn = this.spawnFor(spawns, index);

    const bot = new BotController({
      id,
      name: index >= this.configs.length ? `${config.name} ${index + 1}` : config.name,
      spawnX: spawn.x,
      spawnY: spawn.y,
      spawnZ: spawn.z,
      weaponId: config.weaponId,
      difficulty: this.difficultyId,
      // Reihenfolge: Name zuerst, dann die Angaben der Bot-Liste
      look: normalizeSkinConfig({ ...skinForBotName(config.name), ...config.look }),
    });

    this.bots.set(id, bot);
    state.players.set(id, bot.player);

    console.log(
      `[BotManager] ${bot.player.name} betritt die Arena (${bot.weaponName}, Skin ${bot.player.skinId})`
    );
  }

  public update(now: number, deltaSeconds: number, world: BotWorldUpdate): void {
    for (const bot of this.bots.values()) {
      if (world.awake && !world.awake(bot.player.id)) continue;

      bot.update(now, deltaSeconds, {
        players: () => [...world.state.players.values()],
        physics: world.physics,
        nav: world.nav ?? null,
        ownedPieces: world.ownedPieces ?? (() => 0),
        teamOf: world.teamOf,
        spawnProjectile: world.spawnProjectile,
        requestBuild: world.requestBuild,
      });
    }
  }

  /**
   * Teams der Bots fair verteilen.
   *
   * Menschen zaehlen vor: bot-1 bekommt das kleinere Team, bot-2 das andere
   * und so weiter. Im Modus "Jeder gegen jeden" traegt kein Bot ein Team.
   * Der Raum ruft das nach jedem Beitritt, jedem Verlassen und jeder
   * Aenderung der Bot-Zahl auf - so bleibt es auch dann fair, wenn jemand
   * mitten in der Runde dazukommt.
   */
  public applyTeams(state: GameState, mode: GameModeId): void {
    if (mode !== 'team') {
      for (const bot of this.bots.values()) bot.player.team = 'none';
      return;
    }

    let blue = 0;
    let red = 0;
    state.players.forEach((player) => {
      if (player.isBot) return;
      if (player.team === 'blue') blue += 1;
      else if (player.team === 'red') red += 1;
    });

    // Feste Reihenfolge (bot-1, bot-2, ...), damit die Verteilung reproduzierbar ist
    const ids = [...this.bots.keys()].sort((a, b) => numberSuffix(a) - numberSuffix(b));
    const plan = planBotTeams(ids.length, blue, red);

    ids.forEach((id, index) => {
      const bot = this.bots.get(id);
      if (!bot) return;
      bot.player.team = plan[index] ?? 'blue';
    });
  }

  /** Ein Bot wurde getroffen - das kann TURTLE ausloesen. */
  public notifyDamage(botId: string, now: number): void {
    this.bots.get(botId)?.notifyDamage(now);
  }

  /** Druckwelle auf alle Bots im Radius (Raketen und Explosiv-Faesser). */
  public applyExplosionImpulse(
    center: { x: number; y: number; z: number },
    radius: number,
    power: number
  ): void {
    for (const bot of this.bots.values()) {
      bot.applyExplosionImpulse(center, radius, power);
    }
  }

  /**
   * Nach dem Respawn: Kapsel des Bots beim naechsten Update neu aufsetzen.
   * Ohne das bleibt eine weit entfernte oder abgestuerzte Kapsel liegen.
   */
  public resetPosition(botId: string): void {
    this.bots.get(botId)?.resetPosition();
  }

  /**
   * Neue Physikwelt (Rundenwechsel): alle Bots werfen Kapsel und Sensorik weg.
   * Die Sensoren halten sonst eine Referenz auf die entsorgte Rapier-Welt.
   */
  public resetWorld(): void {
    for (const bot of this.bots.values()) bot.resetWorld();
  }

  /** Bot an eine neue Stelle setzen (Rundenstart). */
  public relocate(botId: string, x: number, z: number, y = 0): void {
    this.bots.get(botId)?.relocate(x, z, y);
  }

  /** Startpunkt aus der Karte; ohne Liste in der Mitte. */
  private spawnFor(spawns: readonly SpawnPoint[], index: number): SpawnPoint {
    if (spawns.length === 0) return { x: 0, z: 0 };

    // Reihum: zwei Bots auf demselben Punkt wuerden sich gegenseitig
    // blockieren (kinematische Kapseln schieben sich nicht weg).
    const base = spawns[index % spawns.length] ?? spawns[0]!;
    const round = Math.floor(index / spawns.length);
    if (round === 0) return base;

    // Mehr Bots als Startpunkte: den zweiten Kreis versetzt drumherum setzen.
    // Goldener Winkel, damit sich die Ringe nicht ueberlagern.
    const angle = round * 2.399963 + index * 0.7;
    const distance = 2.6 * round;

    return {
      x: Math.round(base.x + Math.cos(angle) * distance),
      z: Math.round(base.z + Math.sin(angle) * distance),
    };
  }

  /** Aktueller Zustand eines Bots (fuer Tests und Diagnose). */
  public getState(botId: string): string | undefined {
    return this.bots.get(botId)?.state;
  }

  /** Munition und Waffe eines Bots (der Raum braucht sie beim Respawn). */
  public getInventory(playerId: string): WeaponInventory | undefined {
    return this.bots.get(playerId)?.inventory;
  }

  public getBot(playerId: string): BotController | undefined {
    return this.bots.get(playerId);
  }

  /** Nach einem Respawn durch den Raum: Waffe und Munition zuruecksetzen. */
  public onRespawn(playerId: string): boolean {
    const bot = this.bots.get(playerId);
    if (!bot) return false;

    bot.resetAfterRespawn();
    return true;
  }

  public removeAll(state: GameState): void {
    for (const [id] of this.bots) state.players.delete(id);
    this.bots.clear();
  }
}

/** Zahl am Ende einer Bot-ID ("bot-7" -> 7) fuer die Reihenfolge. */
function numberSuffix(id: string): number {
  const value = Number(id.split('-').pop());
  return Number.isFinite(value) ? value : 0;
}
