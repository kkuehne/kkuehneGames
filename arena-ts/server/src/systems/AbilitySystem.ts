import type {
  Client,
} from '@colyseus/core';
import {
  PLAYER,
} from '@arena/shared/config/GameConfig';
import {
  PACK_DROP,
  MEDIC_HEAL,
  backpackDefinition,
} from '@arena/shared/customization/BackpackConfig';
import {
  isFriendly,
  normalizeTeamId,
} from '@arena/shared/teams/TeamConfig';
import {
  Player,
  TeamPack,
} from '../schema/GameState.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * AbilitySystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class AbilitySystem extends RoomSystem {
  /**
   * F-Taste: aktive Faehigkeit des gewaehlten Rucksacks.
   *
   * Der Server ist die Wahrheit fuer Abklingzeiten und Wirkung - der Client
   * zeigt nur den Countdown an. Der Paragleiter hat keine aktive Faehigkeit;
   * seine Leertaste liegt komplett in der Bewegung des Clients, der Server
   * bekommt nur das `gliding`-Flag fuer den Fallschutz.
   */
  public handleAbility(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;

    const now = Date.now();
    const definition = backpackDefinition(player.backpackId);
    const ability = definition.ability;
    player.abilityCooldownMs = ability.cooldownMs;

    if (ability.passiveOnly) {
      this.clients.getById(client.sessionId)?.send('ability-denied', {
        reason: 'passiv',
        label: ability.label,
      });
      return;
    }

    if (now < player.abilityCooldownEndsAt) {
      this.clients.getById(client.sessionId)?.send('ability-denied', {
        reason: 'cooldown',
        remainingMs: player.abilityCooldownEndsAt - now,
      });
      return;
    }

    switch (ability.kind) {
      case 'drop_ammo':
        this.dropTeamPack(player, 'ammo', now);
        player.abilityCooldownEndsAt = now + ability.cooldownMs;
        break;

      case 'drop_build':
        this.dropTeamPack(player, 'build', now);
        player.abilityCooldownEndsAt = now + ability.cooldownMs;
        break;

      case 'heal': {
        const ally = this.findHealTarget(player);
        if (ally) {
          const amount = MEDIC_HEAL.allyAmount;
          ally.hp = Math.min(PLAYER.maxHp, ally.hp + amount);
          player.abilityCooldownEndsAt = now + ability.cooldownMs;
          // Team-Heilung ist Support: sie steht auf dem Siegerpodest.
          player.support += 1;

          this.broadcast('player-heal', {
            id: ally.id,
            hp: ally.hp,
            amount,
            byId: player.id,
            byName: player.name,
          });
          this.broadcast('medic-heal', {
            fromId: player.id,
            toId: ally.id,
            x: player.x,
            y: player.y + 1,
            z: player.z,
            amount,
          });
        } else {
          // Niemand in Reichweite: kleiner Selbst-Heilimpuls, kuerzere Pause
          const amount = MEDIC_HEAL.selfAmount;
          player.hp = Math.min(PLAYER.maxHp, player.hp + amount);
          player.abilityCooldownEndsAt = now + ability.fallbackCooldownMs;

          this.broadcast('player-heal', {
            id: player.id,
            hp: player.hp,
            amount,
            byId: player.id,
            byName: player.name,
          });
        }
        break;
      }

      default:
        return;
    }

    this.broadcast('ability-used', {
      id: player.id,
      name: player.name,
      kind: ability.kind,
      label: ability.label,
      cooldownMs: player.abilityCooldownEndsAt - now,
      x: player.x,
      y: player.y,
      z: player.z,
    });
  }

  /** Naechster verletzter Teamkamerad im Sani-Radius (ohne sich selbst). */
  public findHealTarget(medic: Player): Player | null {
    if (this.gameMode !== 'team') return null;

    let best: Player | null = null;
    let bestDistance: number = MEDIC_HEAL.allyRadius;

    this.state.players.forEach((player) => {
      if (player.id === medic.id) return;
      if (!player.alive || player.hp >= PLAYER.maxHp) return;
      if (!isFriendly(normalizeTeamId(medic.team), normalizeTeamId(player.team))) return;

      const distance = Math.hypot(player.x - medic.x, player.y - medic.y, player.z - medic.z);
      if (distance > bestDistance) return;

      best = player;
      bestDistance = distance;
    });

    return best;
  }

  /**
   * Munitions- oder Baupaket vor dem Spieler ablegen.
   *
   * Hoechstens ein aktives Paket pro Spieler: das alte verschwindet, sobald
   * ein neues geworfen wird. So bleibt die Faehigkeit eine Entscheidung.
   */
  public dropTeamPack(player: Player, kind: 'ammo' | 'build', now: number): void {
    for (const [id, pack] of [...this.state.teamPacks]) {
      if (pack.ownerId === player.id) this.state.teamPacks.delete(id);
    }

    // Blickrichtung: yaw 0 = -Z (Spielkonvention)
    const forwardX = -Math.sin(player.ry);
    const forwardZ = -Math.cos(player.ry);

    const pack = new TeamPack();
    pack.id = `pack-${this.nextPackId++}`;
    pack.kind = kind;
    pack.ownerId = player.id;
    pack.team = normalizeTeamId(player.team);
    pack.x = player.x + forwardX * PACK_DROP.forwardDistance;
    // Auf dem Boden landen, nicht in der Luft haengen: Gelaendehoehe oder die
    // Standhoehe des Werfers (Plateaus liegen ueber dem Gelaende).
    pack.y = Math.max(this.terrain.getHeightAt(pack.x, pack.z), player.y);
    pack.z = player.z + forwardZ * PACK_DROP.forwardDistance;
    pack.radius = PACK_DROP.radius;
    pack.expiresAt = now + PACK_DROP.lifetimeMs;
    pack.armedAt = now + PACK_DROP.armDelayMs;

    this.state.teamPacks.set(pack.id, pack);
  }

  /**
   * Abgeworfene Pakete: Ablauf und Aufheben.
   *
   * Im Teammodus nimmt nur das eigene Team, im FFA jeder - dort gibt es keine
   * Teamkameraden, ein "Team-Paket" waere sonst wirkungslos.
   */
  public updateTeamPacks(now: number): void {
    const done: string[] = [];

    this.state.teamPacks.forEach((pack, key) => {
      if (now >= pack.expiresAt) {
        done.push(key);
        return;
      }
      if (now < pack.armedAt) return;

      let taker: Player | null = null;

      this.state.players.forEach((player) => {
        if (taker || !player.alive) return;
        if (!this.isPackForAllies(pack.ownerId, player)) return;

        const distance = Math.hypot(player.x - pack.x, player.y - pack.y, player.z - pack.z);
        if (distance <= (pack.radius || PACK_DROP.radius)) taker = player;
      });

      if (!taker) return;
      const recipient: Player = taker;

      let label = 'Team-Paket';
      if (pack.kind === 'ammo') {
        const inventory = this.room.combat.inventoryFor(recipient.id);
        inventory?.addAmmoFraction(PACK_DROP.ammoFraction);
        label = '+50 % Munition';
      } else {
        recipient.buildBuffEndsAt = now + PACK_DROP.buildBuffMs;
        label = 'Bau-Buff 15 s';
      }

      done.push(key);
      // Der Werfer bekommt den Support-Punkt, nicht der Aufheber.
      if (pack.ownerId !== recipient.id) {
        const owner = this.state.players.get(pack.ownerId);
        if (owner) owner.support += 1;
      }
      this.broadcast('team-pack-picked', {
        packId: pack.id,
        kind: pack.kind,
        playerId: recipient.id,
        playerName: recipient.name,
        label,
      });
    });

    for (const key of done) this.state.teamPacks.delete(key);
  }

  /** Darf dieser Spieler das Paket aufheben? */
  public isPackForAllies(ownerId: string, player: Player): boolean {
    if (this.gameMode !== 'team') return true;

    const owner = this.state.players.get(ownerId);
    if (!owner) return true;
    return isFriendly(normalizeTeamId(owner.team), normalizeTeamId(player.team));
  }
}
