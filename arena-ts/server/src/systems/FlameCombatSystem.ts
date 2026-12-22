import { OPEN_WORLD } from '@arena/shared/config/GameConfig';
import {
  BURN_DURATION_MS,
  FLAME_MAX_TARGETS,
  FLAME_RANGE,
  flameStructureDamage,
  isInFlameCone,
} from '@arena/shared/weapons/FlamethrowerConfig';

import type { Player } from '../schema/GameState.ts';
import { BurnSystem } from './BurnSystem.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * FlameCombatSystem - der Kegel des Flammenwerfers.
 *
 * Wird von `CombatSystem` aufgerufen, sobald die Waffe `delivery === 'cone'`
 * meldet. Es gibt kein Projektil: der Server prueft Spieler und Bauteile
 * direkt gegen den Kegel (8,5 m, 44 Grad) und wendet Schaden plus Brand an.
 *
 * Die Regeln stehen in `shared/weapons/FlamethrowerConfig.ts` - dieselben
 * Zahlen benutzt der Client fuer die Vorschau und die Tests.
 */
export class FlameCombatSystem extends RoomSystem {
  /** Brandschaden ueber Zeit (eigenes System, damit dieser Fokus bleibt). */
  public readonly burn = new BurnSystem(this.room);
  /** Drossel fuer Flammen-Zungen an Holzbauteilen (ms je Bauteil). */
  private readonly lastLickAt = new Map<string, number>();

  /**
   * Ein Feuerstoss: Tank pruefen, Kegel aufloesen, melden.
   *
   * `tryFire` verwaltet Munition, Takt und Nachladen. Erst wenn wirklich ein
   * Stoss entstanden ist, wird Schaden verteilt - ein leerer Tank klickt nur.
   */
  public handle(
    player: Player,
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    now: number
  ): void {
    const inventory = this.combatInventory(player.id);
    if (!inventory) return;

    const fired = inventory.tryFire(now, {
      origin,
      direction,
      ownerId: player.id,
      color: player.color,
      spawn: () => {
        // Der Flammenwerfer erzeugt kein Projektil.
      },
    });
    this.room.combat.syncWeaponState(player, inventory);

    if (!fired) {
      if (inventory.consumeDryFire()) {
        this.room.combat.reportDryFire(player, inventory, true);
      }
      return;
    }

    // Ein Stoss reisst die Tarnung auf - wie jeder Schuss.
    this.lastShotAt.set(player.id, now);

    const stats = inventory.current.stats;
    this.ignitePlayers(player, origin, direction, stats.damage, now);
    const licks = this.burnStructures(player, origin, direction, stats.damage, now);

    this.broadcast('weapon-fired', {
      id: player.id,
      weaponId: inventory.currentId,
      ammo: inventory.ammo,
      reserveAmmo: inventory.reserve,
      isReloading: inventory.isReloading,
      // Kleine Flammen an getroffenen Holzwanden - im selben Ereignis,
      // damit dafuer kein eigener Nachrichtenkanal noetig ist.
      licks,
    });
  }

  /**
   * Spieler im Kegel: Schaden sofort, Brand fuer 3 s.
   *
   * Ein kurzer Sichtstrahl verhindert Treffer durch Waende. Wer im Wasser
   * steht (y <= 0), wird nicht entzuendet - und verliert einen laufenden
   * Brand sofort im naechsten Tick.
   */
  private ignitePlayers(
    shooter: Player,
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    damage: number,
    now: number
  ): void {
    const target = { x: 0, y: 0, z: 0 };
    let hits = 0;

    for (const victim of this.state.players.values()) {
      if (hits >= FLAME_MAX_TARGETS) break;
      if (victim.id === shooter.id || !victim.alive) continue;

      // Brusthoehe: die Figur steht auf `y`, der Kegel zielt auf den Koerper.
      target.x = victim.x;
      target.y = victim.y + 1;
      target.z = victim.z;
      if (!isInFlameCone(origin, direction, target, FLAME_RANGE)) continue;
      if (!this.hasLineOfSight(origin, target, shooter.id, { playerId: victim.id })) continue;

      this.damage.applyDamage(victim, shooter.id, damage, 'weapon');
      hits += 1;

      if (!victim.alive) continue;
      if (victim.y > OPEN_WORLD.waterLevel) {
        victim.burningUntil = Math.max(victim.burningUntil, now + BURN_DURATION_MS);
        victim.burnedBy = shooter.id;
        this.burn.arm(victim.id, now);
      } else {
        this.burn.extinguish(victim);
      }
    }
  }

  /**
   * Bauteile im Kegel - Holzwand doppelt, Metall normal, Stein immun.
   *
   * Getroffen wird der Bauteilmittelpunkt; die Sichtpruefung laesst nur das
   * vorderste Bauteil durch, damit keine Wand hinter einer Wand brennt.
   */
  private burnStructures(
    shooter: Player,
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    damage: number,
    now: number
  ): Array<{ x: number; y: number; z: number }> {
    const licks: Array<{ x: number; y: number; z: number }> = [];

    for (const piece of this.building.all) {
      const center = {
        x: piece.gridX * 4,
        y: piece.gridY * 4 + piece.baseY + piece.config.height / 2,
        z: piece.gridZ * 4,
      };
      if (!isInFlameCone(origin, direction, center, FLAME_RANGE)) continue;

      const scaled = flameStructureDamage(damage, piece.material);
      if (scaled <= 0) continue;
      if (!this.hasLineOfSight(origin, center, shooter.id, { pieceId: piece.id })) continue;

      const last = this.lastLickAt.get(piece.id) ?? 0;
      if (now - last >= 120) {
        this.lastLickAt.set(piece.id, now);
        licks.push({ x: center.x, y: center.y, z: center.z });
      }

      this.destruction.damagePieceById(piece.id, scaled, shooter.id);
    }

    return licks;
  }

  /**
   * Sichtstrahl: die eigene Kapsel zaehlt nicht, das eigene Ziel auch nicht.
   *
   * Ein Treffer auf genau diesen Spieler bzw. genau dieses Bauteil gilt als
   * freie Sicht - sonst wuerde jedes Ziel an seiner eigenen Oberflaeche
   * scheitern. Alles andere davor blockiert.
   */
  private hasLineOfSight(
    origin: { x: number; y: number; z: number },
    target: { x: number; y: number; z: number },
    shooterId: string,
    expected?: { playerId?: string; pieceId?: string }
  ): boolean {
    const physics = this.physics;
    if (!physics) return true;

    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const dz = target.z - origin.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance < 0.001) return true;

    const hit = physics.raycast(
      origin,
      { x: dx / distance, y: dy / distance, z: dz / distance },
      Math.max(0.05, distance - 0.3),
      shooterId
    );
    if (!hit) return true;
    if (expected?.playerId && hit.kind === 'player' && hit.ownerId === expected.playerId) {
      return true;
    }
    if (expected?.pieceId && hit.kind === 'piece' && hit.ownerId === expected.pieceId) {
      return true;
    }
    return false;
  }

  /** Brand-Ticks fortschreiben (aus dem Simulationstakt). */
  public updateBurning(now: number): void {
    this.burn.update(now);
  }

  private combatInventory(playerId: string) {
    return this.inventories.get(playerId) ?? this.bots.getInventory(playerId);
  }
}
