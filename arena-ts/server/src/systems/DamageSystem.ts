import type {
  Client,
} from '@colyseus/core';
import {
  OPEN_WORLD,
  RESPAWN,
} from '@arena/shared/config/GameConfig';
import {
  eliminationDisplayName,
  type KillCause,
} from '@arena/shared/combat/KillCause';
import {
  CARRY_WEAPONS,
} from '@arena/shared/weapons/WeaponTypes';
import {
  STARTER_WEAPON_MASK,
} from '@arena/shared/loot/LootTypes';
import {
  resolveFallLanding,
  teamHasGliderCarrier,
} from '@arena/shared/customization/FallDamage';
import {
  Player,
} from '../schema/GameState.ts';
import {
  type FallEvent,
} from '../rooms/CharacterMotor.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * DamageSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class DamageSystem extends RoomSystem {
  /**
   * Steht die Figur auf festem Boden?
   *
   * Ein kurzer Strahl von der Huefte nach unten (0,5 m) beantwortet das mit
   * der echten Physik - Rampen, Treppen, gebaute Boeden und Plateaus inklusive.
   * Noetig, weil die Clientposition zwar sinkt, wenn man eine Rampe
   * herunterlaeuft, das aber kein Sturz ist.
   */
  public isOnGround(player: Player): boolean {
    if (!this.physics) return true;

    const hit = this.physics.raycast(
      { x: player.x, y: player.y + 0.25, z: player.z },
      { x: 0, y: -1, z: 0 },
      0.5,
      player.id
    );

    return hit !== null;
  }

  /**
   * Fallschaden anwenden - die Regeln stehen in `shared/customization/FallDamage.ts`.
   *
   * Team-Gleiter: traegt ein **anderes** lebendes Teammitglied einen
   * Paragleiter, steigt die sichere Hoehe auf 11 m und der Rest wird halbiert.
   */
  public applyFallDamage(player: Player, landing: FallEvent | null): void {
    if (!landing) return;

    const teamGlider =
      this.gameMode === 'team' &&
      teamHasGliderCarrier(this.state.players.values(), player.team, player.id);

    const result = resolveFallLanding({
      fallDistance: landing.fallDistance,
      gliderUsed: landing.gliderUsed,
      jumpPadFlight: landing.jumpPadFlight,
      landedInWater: landing.landingY <= OPEN_WORLD.waterLevel,
      floorBuiltBelow: landing.floorBuiltBelow,
      teamHasGlider: teamGlider,
    });

    if (result.damage <= 0) {
      // Sanft gelandet: der Client loest nur die Landestaub-Wolke aus
      if (result.exempt === 'glider' || result.exempt === 'built_floor') {
        this.broadcast('fall-landed', {
          id: player.id,
          fallDistance: Math.round(result.fallDistance * 10) / 10,
          exempt: result.exempt,
        });
      }
      return;
    }

    // Sturz ohne Schuetzen: die Ursache reist mit, damit nie "Unbekannt" steht
    this.applyDamage(player, '', result.damage, 'fall');
    this.broadcast('fall-damage', {
      id: player.id,
      damage: result.damage,
      fallDistance: Math.round(result.fallDistance * 10) / 10,
      safeHeight: result.safeHeight,
    });
  }

  public applyDamage(
    victim: Player,
    shooterId: string,
    damage: number,
    cause: KillCause = 'weapon'
  ): void {
    if (!victim.alive) return;
    if (damage <= 0) return;
    // Waehrend des Siegerpodests zaehlt kein Schaden mehr
    if (!this.match.isPlaying()) return;

    // Freundschutz: im Teammodus kein Schaden unter Teamkameraden.
    // Hier laufen Kugeln, Explosionen und Explosiv-Faesser zusammen - ein
    // eigener Schuss auf sich selbst (Rocket-Jump) bleibt erlaubt.
    if (this.room.rounds.isFriendlyFire(shooterId, victim)) return;

    // Schild zuerst: erst was uebrig bleibt, geht an die Lebenspunkte
    const absorbed = Math.min(victim.shield, damage);
    victim.shield = Math.max(0, victim.shield - absorbed);
    victim.hp = Math.max(0, victim.hp - (damage - absorbed));
    // Sani-Selbstheilung wird durch jeden Treffer (auch Sturz) zurueckgesetzt
    this.lastDamageAt.set(victim.id, Date.now());
    this.selfHealAccumulator.set(victim.id, 0);

    if (victim.isBot) this.bots.notifyDamage(victim.id, Date.now());

    const shooter = this.state.players.get(shooterId);

    // Assist-Buchhaltung: wer das Opfer zuletzt getroffen hat, bekommt beim
    // Abschuss einen Support-Punkt (auch wenn ein anderer den Rest macht).
    if (shooter && shooter.id !== victim.id) {
      this.room.rounds.noteDamageContributor(victim.id, shooter.id, Date.now());
    }

    const byName = eliminationDisplayName({
      cause,
      victimId: victim.id,
      shooterId,
      shooterName: shooter?.name,
    });

    this.broadcast('player-hit', {
      id: victim.id,
      hp: victim.hp,
      shield: victim.shield,
      byId: shooterId,
      cause,
      // Ohne fremden Schuetzen steht hier die Ursache im Klartext ("Fallschaden")
      byName,
    });

    if (victim.hp > 0) return;

    victim.alive = false;
    victim.deaths += 1;
    victim.respawnAt = Date.now() + RESPAWN.delayMs;
    // Waffen gehen beim Tod verloren: zurueck bleibt nur die Spitzhacke.
    // Die Waffe in der Hand faellt vor dem Gefallenen auf den Boden - so kommt
    // eine Waffe auch ohne Truhe in die Runde ("bei besiegten Gegnern").
    const victimInventory = this.room.combat.inventoryFor(victim.id);
    const now = Date.now();
    if (victimInventory) {
      const dropped = victimInventory.dropActive(now);
      if (dropped) {
        this.loot.dropWeapon(
          { x: victim.x, y: victim.y, z: victim.z, ry: victim.ry },
          dropped,
          now
        );
      }
      victimInventory.reset();
      if (this.unlockAll) victimInventory.setLoadout(CARRY_WEAPONS, 'pistol');
      this.room.combat.syncWeaponState(victim, victimInventory);
    } else {
      victim.weaponMask = STARTER_WEAPON_MASK;
    }
    this.room.combat.cancelAutoSwitch(victim.id);

    // Kleines Munitionspaket am Sterbeort: Nachschub nach langen Gefechten.
    this.loot.dropKillAmmo(victim.x, victim.y, victim.z, now);

    // Genau ein Punkt pro Elimination, nie fuer Eigenbeschuss
    if (shooter && shooter.id !== victim.id) {
      shooter.score += 1;
      this.room.rounds.scoreTeamKill(shooter);
      this.room.rounds.awardAssists(victim.id, shooter.id, Date.now());
    }

    // Siegbedingung: 15 Kills (FFA) bzw. 25 Team-Kills
    this.room.rounds.checkMatchEnd();

    this.broadcast('player-eliminated', {
      id: victim.id,
      name: victim.name,
      byId: shooterId,
      cause,
      // Nie "Unbekannt": entweder der Name oder die Ursache
      byName,
      respawnIn: RESPAWN.delayMs / 1000,
    });
  }
}
