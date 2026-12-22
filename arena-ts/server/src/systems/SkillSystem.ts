import type {
  Client,
} from '@colyseus/core';
import {
  PLAYER,
} from '@arena/shared/config/GameConfig';
import {
  groundHeightAt,
} from '@arena/shared/terrain/TerrainGenerator';
import {
  SKILLS,
  SKILL_SHURIKEN_WEAPON_ID,
  normalizeSkinId,
  type CharacterSkillEvent,
  type SkillDefinition,
  type SkillHitReport,
} from '@arena/shared/customization/SkinConfig';
import {
  normalizeTeamId,
} from '@arena/shared/teams/TeamConfig';
import {
  Player,
  Projectile,
} from '../schema/GameState.ts';
import {
  explosionReaches,
} from '../projectiles/ProjectilePhysics.ts';
import {
  EXPLOSION_FEEL,
} from '@arena/shared/physics/ExplosionImpulse';
import {
  fanDirections,
  filterSkillTargets,
  shieldAdjustedDamage,
  type AirStrikeImpact,
  type SkillAim,
} from '../skills/CharacterSkillSystem.ts';
import { CharacterSkillMessage } from './RoomContracts.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * SkillSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class SkillSystem extends RoomSystem {
  /**
   * Q-Taste: der Spezialangriff des gewaehlten Charakters.
   *
   * Wie bei [F] ist der Server die Wahrheit: er prueft Abklingzeit, Match-Phase
   * und Leben, setzt die Abklingzeit und meldet das Ergebnis an alle Clients
   * (`character_skill_fx`). Der Client zeigt nur HUD und Effekte.
   */
  public handleCharacterSkill(client: Client, message: CharacterSkillMessage): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;

    const now = Date.now();
    const check = this.skills.check(player, now, { playing: this.match.isPlaying() });
    const skill = check.skill;

    // Die volle Laenge steht immer im Schema - der HUD-Balken stimmt so auch
    // nach einer Ablehnung.
    player.characterSkillCooldownMs = skill.cooldownMs;

    if (!check.ok) {
      this.clients.getById(client.sessionId)?.send('character-skill-denied', {
        reason: check.reason ?? 'cooldown',
        remainingMs: check.remainingMs,
        label: skill.label,
      });
      return;
    }

    player.characterSkillCooldownUntil = now + skill.cooldownMs;

    switch (skill.id) {
      case 'tactical_air_strike':
        this.castAirStrike(player, message, skill, now);
        return;
      case 'neon_shuriken_fan':
        this.castShurikenFan(player, skill);
        return;
      case 'seismic_slam':
        this.castSeismicSlam(player, skill);
        return;
      case 'emp_laser':
        this.castEmpLaser(player, message, skill, now);
        return;
      default:
        return;
    }
  }

  /**
   * Gemeinsamer Rahmen eines `character_skill_fx`-Ereignisses.
   *
   * Startpunkt ist die Brust des Werfers (nicht die Fuesse): von dort gehen
   * Shuriken, Laser und Markierung optisch aus.
   */
  public skillEventBase(
    player: Pick<Player, 'id' | 'name' | 'skinId' | 'team' | 'x' | 'y' | 'z'>,
    skill: SkillDefinition
  ): CharacterSkillEvent {
    return {
      type: skill.id,
      stage: 'cast',
      skinId: normalizeSkinId(player.skinId),
      byId: player.id,
      byName: player.name,
      team: normalizeTeamId(player.team),
      x: player.x,
      y: player.y + PLAYER.eyeHeight * 0.9,
      z: player.z,
      tx: player.x,
      ty: player.y,
      tz: player.z,
      radius: skill.radius,
      impulse: skill.impulse,
      warningMs: skill.warningMs,
      hits: [],
      pieces: [],
    };
  }

  /** Trefferbericht fuer das Broadcast-Event (nach dem Schaden gelesen). */
  public skillHit(victim: Player, damage: number, markedUntil = 0): SkillHitReport {
    return {
      id: victim.id,
      name: victim.name,
      x: victim.x,
      y: victim.y,
      z: victim.z,
      damage,
      hp: victim.hp,
      shield: victim.shield,
      markedUntil,
    };
  }

  /**
   * Ranger: Bodenpunkt markieren, drei Mikro-Raketen einplanen.
   *
   * Der Zielpunkt wird auf 35 m geklemmt und auf die Gelaendehoehe gelegt;
   * die Einschlaege selbst laufen ueber `updateCharacterSkills`.
   */
  public castAirStrike(
    player: Player,
    message: CharacterSkillMessage,
    skill: SkillDefinition,
    now: number
  ): void {
    const aim: SkillAim = { x: message.x, y: message.y, z: message.z };
    const plan = this.skills.planAirStrike(
      {
        id: player.id,
        name: player.name,
        skinId: player.skinId,
        x: player.x,
        y: player.y,
        z: player.z,
        ry: player.ry,
        team: normalizeTeamId(player.team),
      },
      aim,
      now,
      (x, z) => groundHeightAt(this.terrain, x, z)
    );

    const event = this.skillEventBase(player, skill);
    event.stage = 'warn';
    event.tx = plan.point.x;
    event.ty = plan.point.y;
    event.tz = plan.point.z;
    event.warningMs = plan.warnMs;
    this.broadcast('character_skill_fx', event);
  }

  /** Faellige Luftschlag-Einschlaege aus der Warteschlange abarbeiten. */
  public updateCharacterSkills(now: number): void {
    for (const impact of this.skills.update(now)) this.applyAirStrikeImpact(impact);
  }

  /**
   * Ein Einschlag des Luftschlags.
   *
   * Voller Schaden im 4-m-Radius (kein Splash-Abfall), Deckung schluckt ihn
   * wie bei jeder Explosion. Bauteile brechen, Fass-Ketten zuenden, Bots
   * fliegen - und alle Clients bekommen Ort und Treffer fuer Feuerball,
   * Schockwelle und Kamera-Shake.
   */
  public applyAirStrikeImpact(impact: AirStrikeImpact): void {
    const owner = this.state.players.get(impact.byId);
    const skill = SKILLS.tactical_air_strike;
    const origin = { x: impact.x, y: impact.y + 0.2, z: impact.z };
    const hits: SkillHitReport[] = [];

    const targets = filterSkillTargets(
      this.state.players.values(),
      origin,
      impact.radius,
      (victim) =>
        victim.id !== impact.byId &&
        victim.alive &&
        this.match.isPlaying() &&
        !this.room.rounds.isFriendlyFire(impact.byId, victim)
    );

    for (const victim of targets) {
      const targetY = victim.y + PLAYER.eyeHeight * 0.5;
      if (!explosionReaches(this.physics, origin, { x: victim.x, y: targetY, z: victim.z }, victim.id)) {
        continue;
      }
      this.room.damage.applyDamage(victim, impact.byId, impact.damage, 'explosion');
      hits.push(this.skillHit(victim, impact.damage));
    }

    const pieces = this.room.skillLaser.damageStructuresInRadius(origin, impact.radius, skill, impact.byId);

    this.bots.applyExplosionImpulse(
      origin,
      impact.radius,
      EXPLOSION_FEEL.rocketPlayer * EXPLOSION_FEEL.botScale
    );
    this.barrels?.igniteNear(origin, impact.radius, impact.byId, 1);

    const event: CharacterSkillEvent = {
      type: skill.id,
      stage: 'impact',
      skinId: normalizeSkinId(owner?.skinId),
      byId: impact.byId,
      byName: owner?.name ?? 'Luftschlag',
      team: normalizeTeamId(owner?.team),
      x: impact.x,
      y: impact.y + 0.2,
      z: impact.z,
      tx: impact.x,
      ty: impact.y,
      tz: impact.z,
      radius: impact.radius,
      impulse: skill.impulse,
      warningMs: 0,
      impactIndex: impact.index,
      hits,
      pieces,
    };
    this.broadcast('character_skill_fx', event);
  }

  /** Cyber: drei Neon-Shuriken im engen Faecher. */
  public castShurikenFan(player: Player, skill: SkillDefinition): void {
    const rays = fanDirections(player.ry, skill.count, skill.spreadRad);
    for (const ray of rays) this.room.skillProjectiles.spawnSkillProjectile(player, ray, skill);

    const middle = rays[Math.floor(rays.length / 2)] ?? { x: 0, y: 0, z: -1 };
    const event = this.skillEventBase(player, skill);
    event.stage = 'cast';
    event.dx = middle.x;
    event.dy = middle.y;
    event.dz = middle.z;
    event.tx = player.x + middle.x * skill.range;
    event.ty = player.y + PLAYER.eyeHeight * 0.9;
    event.tz = player.z + middle.z * skill.range;
    event.rays = rays;
    this.broadcast('character_skill_fx', event);
  }

  /** Heavy: Schockwelle rund um den Panzer. */
  public castSeismicSlam(player: Player, skill: SkillDefinition): void {
    const origin = { x: player.x, y: player.y + 0.3, z: player.z };
    const hits: SkillHitReport[] = [];

    const targets = filterSkillTargets(
      this.state.players.values(),
      { x: player.x, y: player.y + PLAYER.eyeHeight * 0.5, z: player.z },
      skill.radius,
      (victim) =>
        victim.id !== player.id &&
        victim.alive &&
        this.match.isPlaying() &&
        !this.room.rounds.isFriendlyFire(player.id, victim)
    );

    for (const victim of targets) {
      this.room.damage.applyDamage(victim, player.id, skill.damage, 'explosion');
      hits.push(this.skillHit(victim, skill.damage));
    }

    const pieces = this.room.skillLaser.damageStructuresInRadius(origin, skill.radius, skill, player.id);

    // Kraeftiger als eine Rakete: der Bodenschlag wirft hoch und weit.
    this.bots.applyExplosionImpulse(
      origin,
      skill.radius,
      EXPLOSION_FEEL.rocketPlayer * 1.6 * EXPLOSION_FEEL.botScale
    );
    this.barrels?.igniteNear(origin, skill.radius, player.id, 0);

    const event = this.skillEventBase(player, skill);
    event.stage = 'impact';
    event.x = origin.x;
    event.y = origin.y;
    event.z = origin.z;
    event.tx = origin.x;
    event.ty = player.y;
    event.tz = origin.z;
    event.hits = hits;
    event.pieces = pieces;
    this.broadcast('character_skill_fx', event);
  }

  /** Scout: sofortiger, piercender Ionen-Strahl mit Team-Markern. */
  public castEmpLaser(
    player: Player,
    message: CharacterSkillMessage,
    skill: SkillDefinition,
    now: number
  ): void {
    const direction = this.room.skillLaser.laserDirection(player, message);
    const origin = {
      x: player.x,
      y: player.y + PLAYER.eyeHeight * 0.9,
      z: player.z,
    };
    const trace = this.room.skillLaser.traceLaser(player.id, origin, direction, skill.range);

    const hits: SkillHitReport[] = [];
    const markedUntil = skill.revealMs > 0 ? now + skill.revealMs : 0;
    for (const hit of trace.hits) {
      if (hit.kind === 'player' && hit.ownerId) {
        const victim = this.state.players.get(hit.ownerId);
        if (!victim || !victim.alive || victim.id === player.id) continue;
        if (this.room.rounds.isFriendlyFire(player.id, victim)) continue;

        // Schild und Ruestung doppelt: der Laser brennt durch blaue Schilde.
        const amount = shieldAdjustedDamage(skill, victim);
        this.room.damage.applyDamage(victim, player.id, amount, 'weapon');
        hits.push(this.skillHit(victim, amount, markedUntil));
        continue;
      }

      if (hit.kind === 'piece' && hit.ownerId) {
        this.room.destruction.damagePieceById(hit.ownerId, skill.structureDamage, player.id);
        continue;
      }

      if (hit.kind === 'barrel' && hit.ownerId) {
        this.barrels?.damage(hit.ownerId, skill.damage, player.id);
      }
    }

    const event = this.skillEventBase(player, skill);
    event.stage = 'beam';
    event.dx = direction.x;
    event.dy = direction.y;
    event.dz = direction.z;
    event.tx = trace.end.x;
    event.ty = trace.end.y;
    event.tz = trace.end.z;
    event.markedUntil = markedUntil;
    event.hits = hits;
    this.broadcast('character_skill_fx', event);
  }
}
