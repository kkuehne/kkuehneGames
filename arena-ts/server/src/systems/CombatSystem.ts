import type {
  Client,
} from '@colyseus/core';
import {
  PLAYER,
} from '@arena/shared/config/GameConfig';
import {
  isExhausted,
  isHeavyWeapon,
} from '@arena/shared/movement/Endurance';
import {
  isWeaponMounted,
} from '@arena/shared/weapons/WeaponMount';
import {
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import {
  Player,
  Projectile,
} from '../schema/GameState.ts';
import {
  WeaponInventory,
  type ShotSpec,
} from '../weapons/WeaponInventory.ts';
import {
  writeWeaponSlots,
} from '../weapons/weaponSchema.ts';
import { ShootMessage, isFiniteNumber } from './RoomContracts.ts';
import { FlameCombatSystem } from './FlameCombatSystem.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * CombatSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class CombatSystem extends RoomSystem {
  /** Flammenwerfer-Kegel und Brandschaden (eigene Datei, eigener Fokus) */
  public readonly flames = new FlameCombatSystem(this.room);

  public handleShoot(client: Client, message: ShootMessage): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;
    if (!message) return;
    // Waehrend des Siegerpodests faellt kein Schuss
    if (!this.match.isPlaying()) return;

    if (
      !isFiniteNumber(message.x) ||
      !isFiniteNumber(message.y) ||
      !isFiniteNumber(message.z) ||
      !isFiniteNumber(message.dx) ||
      !isFiniteNumber(message.dy) ||
      !isFiniteNumber(message.dz)
    ) {
      return;
    }

    const length = Math.hypot(message.dx, message.dy, message.dz);
    if (!Number.isFinite(length) || length < 0.0001) return;

    const now = Date.now();
    const origin = { x: message.x, y: message.y, z: message.z };
    const direction = {
      x: message.dx / length,
      y: message.dy / length,
      z: message.dz / length,
    };

    // Spitzhacke: kein Projektil, sondern ein kurzer Nahkampf-Raycast.
    if (inventory.current.stats.melee) {
      this.handleMelee(client, player, inventory, origin, direction, now);
      return;
    }

    // Flammenwerfer: kein Projektil, sondern ein Kegel im Nahbereich.
    if (inventory.current.delivery === 'cone') {
      this.flames.handle(player, origin, direction, now);
      return;
    }

    const mounted = this.room.stance.isMountedFor(player, inventory.currentId, message.zoom === true);
    const fired = inventory.tryFire(now, {
      origin,
      direction,
      ownerId: client.sessionId,
      color: player.color,
      zoom: message.zoom === true,
      mounted,
      prone: player.isProne,
      exhausted: isExhausted(player.endurance),
      spawn: (shot: ShotSpec) => this.spawnProjectile(client.sessionId, player, shot),
    });

    this.syncWeaponState(player, inventory);

    if (fired) {
      player.isWeaponMounted = mounted;
      if (isHeavyWeapon(inventory.currentId)) this.lastHeavyShotAt.set(player.id, now);
      this.cancelAutoSwitch(player.id);
      this.broadcast('weapon-fired', {
        id: client.sessionId,
        weaponId: inventory.currentId,
        ammo: inventory.ammo,
        reserveAmmo: inventory.reserve,
        isReloading: inventory.isReloading,
      });
      return;
    }

    // Ammo und Reserve leer: trockener Klick plus automatischer Wechsel.
    if (inventory.consumeDryFire()) this.reportDryFire(player, inventory, true);
  }

  /**
   * Nahkampf mit der Spitzhacke.
   *
   * Der kurze Strahl trifft Spieler, Bauteile, Truhen und Explosiv-Faesser.
   * Spieler bekommen 35, Strukturen 60 Schaden (Truhen sind nach 30 HP offen).
   */
  public handleMelee(
    client: Client,
    player: Player,
    inventory: WeaponInventory,
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    now: number
  ): void {
    const stats = inventory.current.stats;
    const fired = inventory.tryFire(now, {
      origin,
      direction,
      ownerId: client.sessionId,
      color: player.color,
      spawn: () => {
        // Nahkampf erzeugt kein Projektil.
      },
    });
    this.syncWeaponState(player, inventory);
    if (!fired) return;

    const hit = this.physics?.raycast(origin, direction, stats.meleeRange, player.id) ?? null;
    if (hit) {
      const structureDamage = stats.structureDamage > 0 ? stats.structureDamage : stats.damage;

      if (hit.kind === 'player' && hit.ownerId) {
        const victim = this.state.players.get(hit.ownerId);
        if (victim) this.room.damage.applyDamage(victim, player.id, stats.damage);
      } else if (hit.kind === 'piece' && hit.ownerId) {
        this.room.destruction.damagePieceById(hit.ownerId, structureDamage, player.id);
      } else if (hit.kind === 'crate' && hit.ownerId) {
        this.loot.damageChest(hit.ownerId, structureDamage, now);
      } else if (hit.kind === 'barrel' && hit.ownerId) {
        this.barrels?.damage(hit.ownerId, structureDamage, player.id);
      }
    }

    this.broadcast('weapon-fired', {
      id: client.sessionId,
      weaponId: inventory.currentId,
      ammo: inventory.ammo,
      reserveAmmo: inventory.reserve,
      isReloading: false,
    });
  }

  /**
   * Trockenklick melden und - nach 450 ms - auf eine Waffe mit Munition
   * wechseln. Mehrfachklicks im selben Moment werden gedrosselt.
   */
  public reportDryFire(player: Player, inventory: WeaponInventory, schedule: boolean): void {
    const now = Date.now();
    const last = this.lastDryFireAt.get(player.id) ?? 0;
    if (now - last >= 350) {
      this.lastDryFireAt.set(player.id, now);
      this.clients.getById(player.id)?.send('dry-fire', { weaponId: inventory.currentId });
    }
    if (schedule) this.scheduleAutoSwitch(player.id, inventory.currentId);
  }

  public scheduleAutoSwitch(playerId: string, emptyWeaponId: WeaponId): void {
    if (this.autoSwitchTimers.has(playerId)) return;

    const timer = setTimeout(() => {
      this.autoSwitchTimers.delete(playerId);

      const player = this.state.players.get(playerId);
      const inventory = this.inventoryFor(playerId);
      if (!player || !player.alive || !inventory) return;

      // Der Spieler hat inzwischen selbst gewechselt oder Munition gefunden.
      if (inventory.currentId !== emptyWeaponId) return;
      if (inventory.hasAmmo(emptyWeaponId)) return;

      const next = inventory.fallbackSlot();
      if (next === inventory.activeSlot) return;
      if (!inventory.switchToSlot(next, Date.now())) return;
      const nextId = inventory.currentId;
      // Falls die neue Waffe nur Reserve hat: direkt nachladen.
      if (inventory.ammo <= 0 && inventory.reserve > 0) inventory.reload(Date.now());

      this.syncWeaponState(player, inventory);
      this.clients.getById(playerId)?.send('weapon-auto-switched', {
        weaponId: nextId,
        reason: 'empty',
      });
    }, 450);
    timer.unref?.();
    this.autoSwitchTimers.set(playerId, timer);
  }

  public cancelAutoSwitch(playerId: string): void {
    const timer = this.autoSwitchTimers.get(playerId);
    if (timer) clearTimeout(timer);
    this.autoSwitchTimers.delete(playerId);
  }

  public handleReload(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    const inventory = this.inventories.get(client.sessionId);
    if (!player || !inventory || !player.alive) return;

    this.cancelAutoSwitch(player.id);
    const reloaded = inventory.reload(Date.now());
    if (
      !reloaded &&
      !inventory.current.stats.infiniteAmmo &&
      inventory.ammo <= 0 &&
      inventory.reserve <= 0
    ) {
      this.reportDryFire(player, inventory, false);
    }
    this.syncWeaponState(player, inventory);
  }

  /** Munition und Waffenzustand in das Schema schreiben (Clients lesen es dort). */
  public syncWeaponState(player: Player, inventory: WeaponInventory): void {
    // Slots, aktiver Slot und Maske
    writeWeaponSlots(player, inventory);
    // Leere Hand (alles abgelegt): kein Waffenname im Schema, keine Munition.
    // Der Client zeigt dann "Keine Waffe" und laesst den Abzug stumm.
    if (inventory.isEmpty) {
      player.currentWeaponId = '';
      player.ammo = 0;
      player.reserveAmmo = 0;
      player.isReloading = false;
      player.reloadEndsAt = 0;
      player.heat = 0;
      player.isOverheated = false;
      return;
    }

    player.currentWeaponId = inventory.currentId;
    player.ammo = inventory.ammo;
    player.reserveAmmo = inventory.reserve;
    player.isReloading = inventory.isReloading;
    player.reloadEndsAt = inventory.reloadFinishedAt;
    player.heat = inventory.heat;
    player.isOverheated = inventory.isOverheated;
  }

  /** Waffeninventar eines Menschen oder Bots. */
  public inventoryFor(playerId: string): WeaponInventory | undefined {
    return this.inventories.get(playerId) ?? this.bots.getInventory(playerId);
  }

  public spawnProjectile(ownerId: string, owner: Player, shot: ShotSpec): void {
    // Ein Schuss reisst die Tarnung auf - auch bei Bots. `updateConcealment`
    // entscheidet daraus, ob die Figur wieder sichtbar wird.
    this.lastShotAt.set(ownerId, Date.now());

    const projectile = new Projectile();
    projectile.ownerId = ownerId;
    projectile.weaponId = owner.currentWeaponId;
    projectile.color = owner.color;
    projectile.damage = shot.damage;
    projectile.x = owner.x;
    projectile.y = owner.y + PLAYER.eyeHeight;
    projectile.z = owner.z;
    projectile.vx = shot.direction.x * shot.speed;
    projectile.vy = shot.direction.y * shot.speed;
    projectile.vz = shot.direction.z * shot.speed;
    projectile.kind = shot.kind;
    projectile.gravityScale = shot.gravityScale;
    projectile.acceleration = shot.acceleration;
    projectile.maxSpeed = shot.maxSpeed;
    projectile.damageFalloffStart = shot.damageFalloffStart;
    projectile.damageFalloffEnd = shot.damageFalloffEnd;
    projectile.damageFalloffMin = shot.damageFalloffMin;
    projectile.distance = 0;
    projectile.explosionRadius = shot.explosionRadius;
    projectile.pierce = shot.pierce;
    projectile.bornAt = Date.now();

    this.state.projectiles.set(String(this.nextProjectileId), projectile);
    this.nextProjectileId += 1;
  }
}
