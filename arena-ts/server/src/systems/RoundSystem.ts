import type {
  Client,
} from '@colyseus/core';
import {
  PLAYER,
  ROUND,
} from '@arena/shared/config/GameConfig';
import {
  randomSpawnFrom,
} from '@arena/shared/utils/ArenaMath';
import {
  describeWorld,
} from '@arena/shared/world/WorldGenerator';
import {
  groundHeightAt,
} from '@arena/shared/terrain/TerrainGenerator';
import {
  ENDURANCE,
} from '@arena/shared/movement/Endurance';
import {
  isWeaponMounted,
} from '@arena/shared/weapons/WeaponMount';
import {
  CARRY_WEAPONS,
} from '@arena/shared/weapons/WeaponTypes';
import {
  skillForPlayer,
} from '@arena/shared/customization/SkinConfig';
import {
  backpackDefinition,
} from '@arena/shared/customization/BackpackConfig';
import {
  awardTeamKill,
  isFriendly,
  normalizeTeamId,
  pickBalancedTeam,
  type TeamChoice,
  type TeamId,
} from '@arena/shared/teams/TeamConfig';
import {
  Player,
} from '../schema/GameState.ts';
import {
  MATCH,
  killLimitFor,
  killsEndRound,
  nextWorldSeed,
  type MatchPlayerSnapshot,
  type MatchResult,
} from '../match/MatchManager.ts';
import {
  CharacterMotor,
} from '../rooms/CharacterMotor.ts';
import {
  NavGrid,
} from '../ai/NavGrid.ts';
import { ASSIST_WINDOW_MS } from './RoomContracts.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * RoundSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class RoundSystem extends RoomSystem {
  /** Wie viele Spieler stehen gerade in welchem Team? */
  public teamCounts(): { blue: number; red: number } {
    let blue = 0;
    let red = 0;

    this.state.players.forEach((player) => {
      if (player.team === 'blue') blue += 1;
      else if (player.team === 'red') red += 1;
    });

    return { blue, red };
  }

  /**
   * Team fuer einen neuen Spieler.
   *
   * Im FFA gibt es keine Teams. Im Teammodus gewinnt eine feste Wahl aus dem
   * Startmenue; "automatisch" nimmt das kleinere Team (bei Gleichstand Blau).
   */
  public chooseTeam(choice: TeamChoice): TeamId {
    if (this.gameMode !== 'team') return 'none';
    if (choice === 'blue' || choice === 'red') return choice;

    const counts = this.teamCounts();
    return pickBalancedTeam(counts.blue, counts.red);
  }

  /** Ist der Schuetze ein Teamkamerad des Opfers? (nur im Teammodus) */
  public isFriendlyFire(shooterId: string, victim: Player): boolean {
    if (this.gameMode !== 'team') return false;
    // Schalter aus dem HUD: true hebt den Freundschutz auf
    if (this.friendlyFire) return false;
    if (shooterId === victim.id) return false;

    const shooter = this.state.players.get(shooterId);
    if (!shooter) return false;

    return isFriendly(normalizeTeamId(shooter.team), normalizeTeamId(victim.team));
  }

  /**
   * Elimination fuer das Team des Schuetzen verbuchen.
   *
   * Der Sieg selbst wird danach in `checkMatchEnd()` entschieden - so gibt es
   * nur eine Stelle, an der ein Match endet (FFA und Teammodus gemeinsam).
   */
  public scoreTeamKill(killer: Player): void {
    if (this.gameMode !== 'team') return;
    if (!this.match.isPlaying()) return;

    const killerTeam = normalizeTeamId(killer.team);
    if (killerTeam === 'none') return;

    const next = awardTeamKill(
      { blue: this.state.blueScore, red: this.state.redScore },
      killerTeam
    );
    this.state.blueScore = next.blue;
    this.state.redScore = next.red;
  }

  /**
   * Merkt sich einen Treffer fuer die Assist-Wertung.
   *
   * Es bleibt nur der jeweils letzte Treffer je Angreifer, hoechstens
   * `ASSIST_WINDOW_MS` alt - so waechst die Map nicht unbegrenzt.
   */
  public noteDamageContributor(victimId: string, attackerId: string, now: number): void {
    let entry = this.damageContributors.get(victimId);
    if (!entry) {
      entry = new Map<string, number>();
      this.damageContributors.set(victimId, entry);
    }
    entry.set(attackerId, now);

    for (const [id, at] of entry) {
      if (now - at > ASSIST_WINDOW_MS) entry.delete(id);
    }
  }

  /**
   * Support-Punkte fuer Assists: jeder andere Schaediger der letzten Sekunden
   * bekommt einen Punkt. Der Killer selbst nicht - der hat seinen Kill.
   */
  public awardAssists(victimId: string, killerId: string, now: number): void {
    const entry = this.damageContributors.get(victimId);
    this.damageContributors.delete(victimId);
    if (!entry) return;

    for (const [attackerId, at] of entry) {
      if (attackerId === killerId) continue;
      if (now - at > ASSIST_WINDOW_MS) continue;
      const assistant = this.state.players.get(attackerId);
      if (assistant) assistant.support += 1;
    }
  }

  /**
   * Siegbedingung pruefen: 15 Kills im FFA, 25 Team-Kills im Teammodus.
   *
   * Bei einem Sieg wechselt das Match in die Phase `ended`, das Siegerpodest
   * laeuft 10 s, danach wuerfelt `resetArena()` eine neue Welt.
   */
  public checkMatchEnd(): void {
    if (!this.match.isPlaying()) return;
    // Endlosmodus: das Kill-Limit beendet die Runde nicht - nur `new-round`
    // oder der Rundentimer wuerfeln dann eine neue Welt.
    if (!killsEndRound(this.endless)) return;

    const now = Date.now();
    const players: MatchPlayerSnapshot[] = [];
    this.state.players.forEach((player) => {
      players.push({
        id: player.id,
        name: player.name,
        isBot: player.isBot,
        team: normalizeTeamId(player.team),
        score: player.score,
        deaths: player.deaths,
        support: player.support,
      });
    });

    const result = this.match.evaluate(now, this.gameMode, players, {
      blue: this.state.blueScore,
      red: this.state.redScore,
    });
    if (!result) return;

    this.match.begin(result);
    this.state.matchPhase = 'ended';
    this.state.winnerTitle = result.winnerTitle;
    this.state.resetCountdown = Math.ceil(MATCH.podiumMs / 1000);

    this.broadcast('match-ended', this.matchEndedPayload(result));

    console.log(
      `[GameRoom] ${result.winner.name} gewinnt (${result.winner.kills}/${result.target}) - ` +
        `Arena-Reset in ${MATCH.podiumMs / 1000} s`
    );
  }

  /** Nutzlast des Siegerpodests - auch fuer Nachzuegler waehrend der 10 s. */
  public matchEndedPayload(result: MatchResult) {
    return {
      mode: result.mode,
      winner: result.winner,
      winnerTitle: result.winnerTitle,
      standings: result.standings,
      target: result.target,
      endedAt: result.endedAt,
      restartAt: result.restartAt,
      durationMs: result.durationMs,
    };
  }

  /**
   * Rundenstart: neuer Seed, neue Karte, neue Collider, neue Truhen, alle
   * Spieler und Bots an die neuen Startpunkte.
   */
  public beginRound(seed: number, resetScores: boolean): void {
    const now = Date.now();

    this.room.world.rebuildWorld(seed);

    // Bauteile der alten Runde verschwinden mit ihrer Welt
    this.building.clear();
    for (const id of [...this.state.buildings.keys()]) this.state.buildings.delete(id);
    this.pieceCountByOwner.clear();

    for (const id of [...this.state.projectiles.keys()]) this.state.projectiles.delete(id);
    // Angekuendigte Luftschlaege gehoeren zur alten Welt
    this.skills.clear();

    // Truhen und Loot an die neuen Positionen
    this.loot.reset(this.map, this.terrain);

    // Abgeworfene Pakete, Cooldowns und Fall-Zustaende gehoeren zur alten Welt
    for (const id of [...this.state.teamPacks.keys()]) this.state.teamPacks.delete(id);
    this.lastBuildAt.clear();
    this.lastDamageAt.clear();
    this.selfHealAccumulator.clear();

    this.state.players.forEach((player) => {
      if (resetScores) {
        player.score = 0;
        player.deaths = 0;
        player.support = 0;
      }

      const spawn = randomSpawnFrom(player.isBot ? this.map.botSpawns : this.map.spawnPoints);
      // Plateau-Startpunkte bringen ihre Deckhoehe mit, Gelaende-Spawns nicht.
      const spawnY = spawn.y ?? groundHeightAt(this.terrain, spawn.x, spawn.z);

      player.x = spawn.x;
      player.y = spawnY;
      player.z = spawn.z;
      player.ry = Math.atan2(spawn.x, spawn.z);
      player.hp = PLAYER.maxHp;
      player.shield = 0;
      player.alive = true;
      player.respawnAt = 0;
      player.abilityCooldownEndsAt = 0;
      player.abilityCooldownMs = backpackDefinition(player.backpackId).ability.cooldownMs;
      player.characterSkillCooldownUntil = 0;
      player.characterSkillCooldownMs = skillForPlayer(player).cooldownMs;
      player.isGliding = false;
      player.buildBuffEndsAt = 0;
      player.isProne = false;
      player.isWeaponMounted = false;
      player.endurance = ENDURANCE.max;
      this.inputSprinting.delete(player.id);
      this.inputZoom.delete(player.id);
      this.lastHeavyShotAt.delete(player.id);
      this.motors.set(player.id, new CharacterMotor(spawnY));

      if (player.isBot) {
        this.bots.relocate(player.id, spawn.x, spawn.z, spawnY);
        this.bots.onRespawn(player.id);
        return;
      }

      const inventory = this.inventories.get(player.id);
      if (inventory) {
        inventory.reset();
        if (this.unlockAll) inventory.setLoadout(CARRY_WEAPONS, 'pistol');
        this.room.combat.syncWeaponState(player, inventory);
      }

      this.characterHandles.set(
        player.id,
        this.physics!.createCharacter({
          x: spawn.x,
          z: spawn.z,
          feetY: spawnY + 0.05,
          ownerId: player.id,
        })
      );
    });

    if (resetScores) {
      // Neuer Vergleich: Team-Punkte, Einzelpunkte und Match-Phase zurueck
      this.state.blueScore = 0;
      this.state.redScore = 0;
      this.state.winnerTitle = '';
      this.state.resetCountdown = 0;
      this.damageContributors.clear();
      this.match.reset();
      this.state.matchPhase = 'playing';
      this.state.killLimit = killLimitFor(this.gameMode);
    }

    // Teams nach dem Umbau neu ausgleichen (Bot-Zahl kann sich geaendert haben)
    this.bots.applyTeams(this.state, this.gameMode);

    this.state.round += 1;
    this.state.endless = this.endless;
    this.state.roundEndsAt = this.endless ? 0 : now + ROUND.lengthMs;

    this.broadcast('round-started', {
      seed: this.state.mapSeed,
      round: this.state.round,
    });

    console.log(`[GameRoom] Runde ${this.state.round} - ${describeWorld(this.openWorld)}`);
  }

  /**
   * Arena-Reset nach dem Siegerpodest.
   *
   * **Neue Welt, neue Runde.** Nach den 10 s Podest wird ein neuer `worldSeed`
   * gewuerfelt und die komplette Open World sauber neu aufgebaut
   * (`beginRound`): Gelaende, Festungen, Felsbogen, Truhen, NavGrid, Rapier-
   * Collider, Explosiv-Faesser - alles aus dem neuen Seed. Die alte Welt
   * inklusive ihrer Collider und Bauwerke verschwindet dabei vollstaendig.
   *
   * Clients erkennen den Wechsel an `state.worldSeed` und bauen Chunks,
   * Pflanzen, Schatten, Minimap und Entity-Caches ebenfalls neu auf.
   */
  public resetArena(): void {
    // Immer ein *anderer* Seed: sonst wuerde kein Client die Welt neu bauen.
    const seed = nextWorldSeed(this.state.worldSeed);
    this.state.winnerTitle = '';
    this.state.resetCountdown = 0;

    // Neue Welt + alle Spieler/Bots auf sichere Land-Positionen der neuen Map.
    // `beginRound` raeumt Bauteile, Projektile, Team-Pakete, Truhen und Punkte.
    this.beginRound(seed, true);

    this.broadcast('match-started', {
      round: this.state.round,
      seed: this.state.worldSeed,
      roundEndsAt: this.state.roundEndsAt,
    });

    console.log(
      `[GameRoom] Arena-Reset - Runde ${this.state.round} startet mit neuer Welt - ` +
        `${describeWorld(this.openWorld)}`
    );
  }
}
