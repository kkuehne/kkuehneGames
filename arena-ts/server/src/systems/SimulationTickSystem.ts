import type {
  Client,
} from '@colyseus/core';
import {
  PROJECTILE,
  ROOM,
} from '@arena/shared/config/GameConfig';
import {
  randomMapSeed,
} from '@arena/shared/map/MapGenerator';
import {
  isConcealed,
} from '@arena/shared/world/WorldGenerator';
import {
  SKILL_SHURIKEN_WEAPON_ID,
  normalizeSkinId,
  type CharacterSkillEvent,
} from '@arena/shared/customization/SkinConfig';
import {
  backpackDefinition,
} from '@arena/shared/customization/BackpackConfig';
import {
  normalizeTeamId,
} from '@arena/shared/teams/TeamConfig';
import {
  Player,
} from '../schema/GameState.ts';
import {
  advanceVelocity,
  directionOf,
  speedOf,
  traceShot,
} from '../projectiles/ProjectilePhysics.ts';
import { WORLD_ACTIVITY } from './RoomContracts.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * SimulationTickSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class SimulationTickSystem extends RoomSystem {
  // --- Simulation ---------------------------------------------------------
  public simulate(deltaSeconds: number): void {
    const now = Date.now();

    // Rundenwechsel zuerst: er tauscht Welt, Karte und Collider aus. Danach
    // darf in diesem Tick nichts mehr mit der alten Welt gerechnet werden.
    if (this.roundRequested) {
      this.roundRequested = false;
      this.room.rounds.beginRound(randomMapSeed(), true);
      return;
    }

    // Siegerpodest abgelaufen: kompletter Arena-Reset mit neuer Welt
    if (this.match.shouldReset(now)) {
      this.room.rounds.resetArena();
      return;
    }

    // Restzeit des Podests steht im Schema - Overlay und HUD lesen sie dort.
    // So stimmen alle Clients ueberein, auch wenn ein Ereignis verloren geht.
    if (this.match.isEnded()) {
      this.state.resetCountdown = Math.ceil(this.match.remainingMs(now) / 1000);
    }

    // Rundentimer nur, solange gespielt wird - waehrend des Podests steht die Uhr
    if (this.match.isPlaying() && this.state.roundEndsAt > 0 && now >= this.state.roundEndsAt) {
      this.room.rounds.beginRound(randomMapSeed(), true);
      return;
    }

    const physics = this.physics;
    const finished: string[] = [];

    // Tarnung: steht die Figur im hohen Gras und hat sie zwei Sekunden nicht
    // geschossen, verschwinden Namensschild und Lebensbalken fuer Gegner.
    this.updateConcealment(now);
    // Haltung und Ausdauer: Zweibein-Auflage messen, Verbrauch fortschreiben
    this.room.stance.updateStance(now, deltaSeconds);

    // Angekuendigte Spezialangriffe (Luftschlag): faellige Einschlaege jetzt
    this.room.skillCasts.updateCharacterSkills(now);
    // Brandschaden des Flammenwerfers (4 HP/s, Wasser loescht sofort)
    this.room.combat.flames.updateBurning(now);

    this.state.projectiles.forEach((projectile, key) => {
      if (now - projectile.bornAt > PROJECTILE.lifetimeMs) {
        finished.push(key);
        return;
      }

      // Jedes Projektil traegt seine eigene Ballistik: Schwerkraft, Zuendung, Deckel
      const velocity = { vx: projectile.vx, vy: projectile.vy, vz: projectile.vz };
      advanceVelocity(
        velocity,
        {
          gravityScale: projectile.gravityScale,
          acceleration: projectile.acceleration,
          maxSpeed: projectile.maxSpeed,
        },
        deltaSeconds
      );

      projectile.vx = velocity.vx;
      projectile.vy = velocity.vy;
      projectile.vz = velocity.vz;

      const speed = speedOf(velocity);
      const direction = directionOf(velocity);
      if (speed < 1e-3) {
        finished.push(key);
        return;
      }

      const step = Math.max(0.05, deltaSeconds * speed);

      // Strahl mit Durchschlag: trifft Waende, Rampen, Kisten und Figuren.
      // Schrot kommt durch bis zu einer Wand durch (60 % Restenergie).
      const trace = traceShot(
        physics,
        { x: projectile.x, y: projectile.y, z: projectile.z },
        direction,
        step,
        projectile.ownerId,
        projectile.distance,
        projectile.damage,
        {
          start: projectile.damageFalloffStart,
          end: projectile.damageFalloffEnd,
          min: projectile.damageFalloffMin,
        },
        projectile.pierce
      );

      projectile.x = trace.endPoint.x;
      projectile.y = trace.endPoint.y;
      projectile.z = trace.endPoint.z;
      projectile.distance = trace.travelled;

      for (const hit of trace.hits) {
        if (hit.kind === 'player' && hit.ownerId) {
          const victim = this.state.players.get(hit.ownerId);
          if (victim && victim.alive) {
            this.room.damage.applyDamage(victim, projectile.ownerId, hit.damage);

            // Shuriken-Treffer: Funkenregen und Neon-Knacken bei allen Clients
            if (projectile.weaponId === SKILL_SHURIKEN_WEAPON_ID) {
              const shooter = this.state.players.get(projectile.ownerId);
              this.broadcast('character_skill_fx', {
                type: 'neon_shuriken_fan',
                stage: 'hit',
                skinId: normalizeSkinId(shooter?.skinId),
                byId: projectile.ownerId,
                byName: shooter?.name ?? 'Shuriken',
                team: normalizeTeamId(shooter?.team),
                x: hit.x,
                y: hit.y,
                z: hit.z,
                tx: victim.x,
                ty: victim.y,
                tz: victim.z,
                dx: projectile.vx,
                dy: projectile.vy,
                dz: projectile.vz,
                radius: 0,
                impulse: 0,
                warningMs: 0,
                hits: [this.room.skillCasts.skillHit(victim, hit.damage)],
              } satisfies CharacterSkillEvent);
            }
          }
          continue;
        }

        if (hit.kind === 'piece' && hit.ownerId) {
          this.room.destruction.damagePieceById(hit.ownerId, hit.damage, projectile.ownerId);
          continue;
        }

        // Explosiv-Fass: Treffer sammeln, bei 0 HP zuendet es
        if (hit.kind === 'barrel' && hit.ownerId) {
          this.barrels?.damage(hit.ownerId, hit.damage, projectile.ownerId);
          continue;
        }

        // Truhen stehen als Kisten in der Physik - Treffer oeffnen sie
        if (hit.kind === 'crate' && hit.ownerId) {
          this.loot.damageChest(hit.ownerId, hit.damage, now);
        }
      }

      if (trace.stopped) {
        finished.push(key);

        const lastHit = trace.hits[trace.hits.length - 1];
        const impactAt = this.lastImpactAt.get(projectile.ownerId) ?? 0;
        if (lastHit && now - impactAt > 30) {
          this.lastImpactAt.set(projectile.ownerId, now);

          // Aufprall melden: der Client zeichnet Funken an der Wand
          this.broadcast('projectile-impact', {
            x: lastHit.x,
            y: lastHit.y,
            z: lastHit.z,
            nx: lastHit.nx,
            ny: lastHit.ny,
            nz: lastHit.nz,
            kind: lastHit.kind,
            weaponId: projectile.weaponId,
            byId: projectile.ownerId,
          });
        }

        if (projectile.explosionRadius > 0 && lastHit) {
          this.room.destruction.explode(projectile, lastHit.x, lastHit.y, lastHit.z);
        }
      } else if (this.room.destruction.projectileLeftArena(projectile)) {
        finished.push(key);
      }
    });

    for (const key of finished) this.state.projectiles.delete(key);

    // Loot: Truhen-Timer, feste Spawns, Aufheben durch Spieler
    this.loot.update(now, this.state.players.values(), this.inventories, (payload) => {
      this.broadcast('loot-picked', payload);
    });

    // Abgeworfene Team-Pakete einsammeln und ablaufen lassen
    this.room.abilities.updateTeamPacks(now);

    // Sani-Rucksack: langsame Selbstheilung bis 50 HP, wenn 6 s kein Schaden kam
    this.updateSelfHeal(now, deltaSeconds);

    this.state.players.forEach((player) => {
      const inventory = this.room.combat.inventoryFor(player.id);
      if (inventory && !player.isBot) {
        inventory.update(now);
        this.room.combat.syncWeaponState(player, inventory);
      }

      if (player.alive) return;
      if (player.respawnAt === 0 || now < player.respawnAt) return;
      this.room.lifecycle.respawn(player);
    });

    // Interesse: nur Bots in der Naehe eines Menschen rechnen ihren
    // Zustandsautomaten. Der Rest schlaeft, bis jemand vorbeikommt.
    this.room.activity.updateActivity(now);

    if (this.awakeBots.size > 0) {
      this.bots.update(now, deltaSeconds, {
        state: this.state,
        physics,
        nav: this.nav,
        ownedPieces: (botId) => this.pieceCountByOwner.get(botId) ?? 0,
        // Teamkameraden: Bots greifen sie nicht an und ballern nicht auf ihre
        // Deckung. Die ID kann ein Spieler **oder** ein Bauteil sein.
        teamOf: (id) => {
          const ownerId = this.state.buildings.get(id)?.ownerId ?? id;
          return normalizeTeamId(this.state.players.get(ownerId)?.team);
        },
        spawnProjectile: (ownerId, owner, shot) => this.room.combat.spawnProjectile(ownerId, owner, shot),
        requestBuild: (botId, type, gridX, gridY, gridZ, rotationY) =>
          this.room.buildPlacement.placePiece(botId, { type, gridX, gridY, gridZ, rotationY }) === null,
        awake: (botId) => this.awakeBots.has(botId),
      });
    }

    // Physik nur, wenn es etwas zu rechnen gibt: ohne Menschen im Raum und
    // ohne fliegende Projektile gibt es keinen Grund fuer einen Schritt.
    if (physics && this.physicsNeeded()) physics.step(deltaSeconds);

    // Fass-Transforms nach dem Physikschritt in das Schema spiegeln.
    this.barrels?.update();

    this.room.activity.logStats(now);
  }

  /**
   * Interessen-Zonen der Bots.

  /** Muss die Physik in diesem Tick laufen? */
  public physicsNeeded(): boolean {
    if (this.awakeBots.size > 0) return true;
    if (this.state.projectiles.size > 0) return true;
    if (this.state.buildings.size > 0) return true;
    if ((this.barrels?.count ?? 0) > 0) return true;

    // Ohne Menschen ist eine Kapselbewegung nicht noetig - dann darf der
    // Schritt ausfallen (leerer Raum, nur schlafende Bots).
    let humans = 0;
    this.state.players.forEach((player) => {
      if (!player.isBot) humans += 1;
    });
    return humans > 0;
  }

  /**
   * Tarn-Zustand aller Figuren fortschreiben.
   *
   * Die Zonen und die Regel selbst liegen in `shared/` (`TallGrassField` +
   * `isConcealed`) - hier wird nur gelesen und ins Schema geschrieben. Damit
   * sehen Client und Server dieselbe Antwort, und ein Schuss macht die Figur
   * fuer zwei Sekunden wieder sichtbar.
   */
  public updateConcealment(now: number): void {
    this.state.players.forEach((player) => {
      if (!player.alive) {
        player.inTallGrass = false;
        player.concealed = false;
        return;
      }

      // Bewusst ueber die eigene Welt statt ueber den Modul-Zustand: mehrere
      // Raeume mit verschiedenen Seeds duerfen sich nicht ins Gehege kommen.
      const inGrass = this.openWorld.tallGrass.contains(player.x, player.z);
      player.inTallGrass = inGrass;
      // Im Liegen tarnt hohes Gras vollstaendig und sofort - die Halme stehen
      // dann ueber der ganzen Figur. Im Stehen gilt weiter die 2-s-Regel.
      player.concealed =
        (inGrass && player.isProne) ||
        isConcealed(inGrass, now, this.lastShotAt.get(player.id) ?? 0);
    });
  }

  /**
   * Langsame Selbstheilung des Sani-Rucksacks.
   *
   * Erst nach `delayMs` ohne Schaden, dann `hpPerSecond` bis zur Obergrenze
   * (`cap` = 50). Es wird nur gemeldet, wenn wirklich ein ganzer Punkt
   * dazukommt - sonst waeren das 30 Nachrichten pro Sekunde.
   */
  public updateSelfHeal(now: number, deltaSeconds: number): void {
    this.state.players.forEach((player) => {
      if (player.isBot || !player.alive) return;

      const selfHeal = backpackDefinition(player.backpackId).selfHeal;
      if (!selfHeal) {
        this.selfHealAccumulator.delete(player.id);
        return;
      }

      if (player.hp >= selfHeal.cap) {
        this.selfHealAccumulator.delete(player.id);
        return;
      }

      const lastDamage = this.lastDamageAt.get(player.id) ?? 0;
      if (now - lastDamage < selfHeal.delayMs) {
        this.selfHealAccumulator.set(player.id, 0);
        return;
      }

      const pending =
        (this.selfHealAccumulator.get(player.id) ?? 0) + selfHeal.hpPerSecond * deltaSeconds;
      const whole = Math.floor(pending);
      if (whole <= 0) {
        this.selfHealAccumulator.set(player.id, pending);
        return;
      }

      this.selfHealAccumulator.set(player.id, pending - whole);

      const before = player.hp;
      player.hp = Math.min(selfHeal.cap, player.hp + whole);
      if (player.hp === before) return;

      this.broadcast('player-heal', {
        id: player.id,
        hp: player.hp,
        amount: player.hp - before,
        byId: player.id,
        byName: player.name,
        passive: true,
      });
    });
  }

}
