import type {
  Client,
} from '@colyseus/core';
import {
  OPEN_WORLD,
  PLAYER,
  PROJECTILE,
  WORLD,
} from '@arena/shared/config/GameConfig';
import {
  pieceBounds,
} from '@arena/shared/building/BuildingMath';
import {
  Projectile,
} from '../schema/GameState.ts';
import {
  BuildingSystem,
} from '../building/BuildingSystem.ts';
import {
  NavGrid,
} from '../ai/NavGrid.ts';
import {
  distanceToBounds,
  explosionDamageAt,
  explosionReaches,
} from '../projectiles/ProjectilePhysics.ts';
import {
  BarrelSystem,
  type BarrelExplosion,
} from '../world/BarrelSystem.ts';
import {
  EXPLOSION_FEEL,
} from '@arena/shared/physics/ExplosionImpulse';
import { RoomSystem } from './RoomSystem.ts';

/**
 * DestructionSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class DestructionSystem extends RoomSystem {
  /** Bauteil per ID beschaedigen (Treffer kam aus einem Raycast). */
  public damagePieceById(pieceId: string, amount: number, shooterId: string): void {
    if (amount <= 0) return;

    const result = this.building.damageById(pieceId, amount);
    if (!result.damaged || !result.piece) {
      // Kein gebautes Bauteil? Dann vielleicht eine Planke der Baumhaus-
      // Bruecke (eigenes System, 120 HP, eigenes Ereignis fuer die Clients).
      this.bridgePlanks.damageById(pieceId, amount, shooterId);
      return;
    }

    if (!result.destroyed) {
      const schema = this.state.buildings.get(result.piece.id);
      if (schema) schema.hp = result.piece.hp;
      return;
    }

    // damageById hat das Bauteil bereits aus dem BuildingSystem entfernt
    this.removePieceEverywhere(result.piece.id, shooterId);
    this.collapseBuilding(shooterId);
  }

  /**
   * Bauteil sofort entfernen - Schema, NavGrid und Rapier-Collider.
   *
   * Ohne den Collider fallen Figuren, die auf einem zerschossenen Boden oder
   * einer Rampe standen, im naechsten Physikschritt herunter.
   */
  public destroyPieceById(pieceId: string, byId: string): void {
    if (!this.building.remove(pieceId)) return;
    this.removePieceEverywhere(pieceId, byId);
  }

  public removePieceEverywhere(pieceId: string, byId: string): void {
    const ownerId = this.state.buildings.get(pieceId)?.ownerId;
    this.state.buildings.delete(pieceId);

    if (ownerId) {
      const rest = (this.pieceCountByOwner.get(ownerId) ?? 0) - 1;
      if (rest > 0) this.pieceCountByOwner.set(ownerId, rest);
      else this.pieceCountByOwner.delete(ownerId);
    }

    // Zerstoertes Bauteil oeffnet den Weg sofort wieder
    this.nav.removePiece(pieceId);

    const collider = this.pieceColliders.get(pieceId);
    if (collider && this.physics) this.physics.removeCollider(collider);
    this.pieceColliders.delete(pieceId);

    this.broadcast('build-destroyed', { id: pieceId, byId });
  }

  /**
   * Druckwelle einer Rakete.
   *
   * Der direkte Treffer ist bereits abgerechnet; hier kommen Spieler und Bauteile
   * im Umkreis dazu. Clients bekommen das Ereignis fuer Kamerawackeln und Rauch.
   */
  public explode(projectile: Projectile, x: number, y: number, z: number): void {
    this.explodeAt({
      x,
      y,
      z,
      radius: projectile.explosionRadius,
      damage: projectile.damage,
      byId: projectile.ownerId,
      weaponId: projectile.weaponId,
      depth: 0,
      igniteBarrels: true,
    });
  }

  /** Fass-Explosion aus dem BarrelSystem (Kette bleibt dort). */
  public applyBarrelExplosion(blast: BarrelExplosion): void {
    this.explodeAt({
      x: blast.x,
      y: blast.y,
      z: blast.z,
      radius: blast.radius,
      damage: blast.damage,
      byId: blast.byId,
      weaponId: 'barrel',
      depth: blast.depth,
      igniteBarrels: false,
      barrelId: blast.id,
    });
  }

  /**
   * Gemeinsamer Explosionspfad fuer Raketen und Faesser.
   *
   * Spieler-Schaden, Deckungspruefung, Bauteil-Zerstoerung, Wegstoss der Bots
   * und - bei Raketen - die Zuendung von Faessern. Der Client bekommt ein
   * einziges `explosion`-Ereignis und wendet daraus seinen eigenen Rueckstoss
   * an (Rocket-Jump).
   */
  public explodeAt(options: {
    x: number;
    y: number;
    z: number;
    radius: number;
    damage: number;
    byId: string | null;
    weaponId: string;
    depth: number;
    igniteBarrels: boolean;
    barrelId?: string;
  }): void {
    const { x, y, z, radius, damage: base, byId, weaponId } = options;
    if (radius <= 0) return;

    this.broadcast('explosion', {
      x,
      y,
      z,
      radius,
      weaponId,
      byId,
      kind: weaponId === 'barrel' ? 'barrel' : 'rocket',
      barrelId: options.barrelId ?? null,
    });

    this.state.players.forEach((player) => {
      if (!player.alive) return;

      const targetY = player.y + PLAYER.eyeHeight * 0.5;
      const distance = Math.hypot(player.x - x, targetY - y, player.z - z);
      if (distance > radius) return;

      // Deckung schluckt die Druckwelle (die Wand selbst nimmt weiter Schaden)
      const target = { x: player.x, y: targetY, z: player.z };
      if (!explosionReaches(this.physics, { x, y, z }, target, player.id)) return;

      const hit = explosionDamageAt(base, distance, radius);
      if (hit < 1) return;

      // Ursache: Rakete oder Fass - beides mit dem Verursacher, falls bekannt
      this.room.damage.applyDamage(player, byId ?? '', hit, weaponId === 'barrel' ? 'barrel' : 'explosion');
    });

    // Bots fliegen mit: echte Geschwindigkeitsaenderung statt nur Schaden.
    const botPower =
      weaponId === 'barrel' ? EXPLOSION_FEEL.barrelPlayer : EXPLOSION_FEEL.rocketPlayer;
    this.bots.applyExplosionImpulse({ x, y, z }, radius, botPower * EXPLOSION_FEEL.botScale);

    // Gebaute Bauteile im Radius verschwinden sofort - Waende, Boeden, Rampen.
    // Statische Arena-Kisten und der Boden sind keine Bauteile und bleiben stehen.
    let removedPiece = false;
    for (const piece of this.building.all) {
      const bounds = pieceBounds(piece, piece.config);
      if (distanceToBounds(bounds, { x, y, z }) > radius) continue;

      this.destroyPieceById(piece.id, byId ?? '');
      removedPiece = true;
    }

    if (removedPiece) this.collapseBuilding(byId ?? '');

    // Haengebruecken: die Planken sind keine Bauteile des Bau-Systems, halten
    // aber genauso wenig einer Druckwelle stand. Eine gerissene Planke ist die
    // Luecke ueber dem Abgrund - Clients bekommen sie einzeln gemeldet.
    this.bridgePlanks.damageWithin(x, y, z, radius, byId ?? '');

    // Raketen zuenden Faesser in der Naehe; Fass-Ketten macht das BarrelSystem.
    if (options.igniteBarrels && this.barrels && options.depth < 3) {
      this.barrels.igniteNear({ x, y, z }, radius, byId, options.depth);
    }
  }

  /** Nach einem Verlust pruefen, ob die Struktur noch vom Boden getragen wird. */
  public collapseBuilding(byId: string): void {
    const collapsed = this.building.collapseUnsupported({
      // Teile auf Karten-Decks und -Bruecken sind auch ohne Weg bis Etage 0
      // getragen - sonst faellt eine Deck-Bebauung beim naechsten Treffer weg.
      staticSupportAt: (piece) =>
        this.room.buildPlacement.hasStaticSupport(piece.gridX, piece.gridY, piece.gridZ, piece.type),
    });
    if (collapsed.length === 0) return;

    for (const piece of collapsed) this.removePieceEverywhere(piece.id, byId);

    this.broadcast('build-collapsed', {
      ids: collapsed.map((piece) => piece.id),
      byId,
    });
  }

  public projectileLeftArena(projectile: Projectile): boolean {
    return (
      Math.abs(projectile.x) > WORLD.halfSize ||
      Math.abs(projectile.z) > WORLD.halfSize ||
      // Seen liegen unter 0 - ein Schuss ins Wasser darf nicht verschwinden,
      // bevor er den Grund erreicht.
      projectile.y < OPEN_WORLD.lakeDepth - 6 ||
      projectile.y > PROJECTILE.maxHeight
    );
  }
}
