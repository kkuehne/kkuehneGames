import type {
  Client,
} from '@colyseus/core';
import {
  SUPPORT_OVERLAP_TOLERANCE,
  supportProbePoints,
} from '@arena/shared/building/BuildSupport';
import {
  alignBuildAim,
  BUILD_AIM_DISTANCE,
  normalizeBuildAim,
  type BuildAim,
} from '@arena/shared/building/BuildSnapping';
import {
  gridBase,
  gridCenter,
  GRID_HEIGHT,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import {
  TURBO_BUILD_INTERVAL_MS,
} from '@arena/shared/building/BuildingConfig';
import {
  MOVEMENT,
} from '@arena/shared/movement/MovementConfig';
import {
  backpackDefinition,
  buildHpMultiplier,
  buildIntervalMs,
} from '@arena/shared/customization/BackpackConfig';
import {
  BuildingPieceSchema,
  Player,
} from '../schema/GameState.ts';
import {
  type BuildRejection,
  type BuildRequest,
} from '../building/BuildingSystem.ts';
import { BUILD_INTERVAL_TOLERANCE_MS } from './RoomContracts.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * BuildPlacementSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class BuildPlacementSystem extends RoomSystem {
  /** Baut ein Bauteil, wenn das Rasterfeld frei ist. */
  public handleBuild(client: Client, message: BuildRequest): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.alive) return;
    if (!message) return;

    // Waehrend des Siegerpodests wird nicht gebaut
    if (!this.match.isPlaying()) {
      this.clients.getById(client.sessionId)?.send('build-rejected', { reason: 'runde-beendet' });
      return;
    }

    // Bau-Takt: normal 180 ms, mit Baupaket-Buff rund 100 ms. Turbo-Bau
    // (gehaltene rechte Maustaste) laeuft fest im 85-ms-Takt und darf nicht an
    // der normalen Bremse haengen - sonst wuerde jeder zweite Auftrag verworfen.
    const now = Date.now();
    const buffed = now < player.buildBuffEndsAt;
    const turbo = message.turbo === true;
    const interval = turbo
      ? Math.min(buildIntervalMs(buffed), TURBO_BUILD_INTERVAL_MS)
      : buildIntervalMs(buffed);
    const last = this.lastBuildAt.get(player.id) ?? 0;
    // Kleine Toleranz nur beim Turbo: der Client taktet selbst, Jitter soll
    // nicht als Bremse wirken. Einzelklicks bleiben auf dem harten Takt.
    const grace = turbo ? BUILD_INTERVAL_TOLERANCE_MS : 0;
    if (now - last < interval - grace) {
      this.clients.getById(client.sessionId)?.send('build-rejected', { reason: 'cooldown' });
      return;
    }
    this.lastBuildAt.set(player.id, now);

    const rejection = this.placePiece(client.sessionId, {
      type: message.type,
      gridX: message.gridX,
      gridY: message.gridY,
      gridZ: message.gridZ,
      rotationY: message.rotationY,
      aim: this.buildAimFor(player, message) ?? undefined,
    });
    if (rejection === null) return;

    const socket = this.clients.getById(client.sessionId);
    socket?.send('build-rejected', { reason: rejection });
  }

  /**
   * Blickdaten einer Baunachricht pruefen.
   *
   * Der Client rechnet mit seiner vorausberechneten Position; solange die nah an
   * der Serversicht liegt, wird sie uebernommen - dann ist das gebaute Feld exakt
   * das der Vorschau. Weicht sie weit ab, gilt die Serverposition.
   */
  public buildAimFor(player: Player, message: BuildRequest): BuildAim | null {
    const aim = normalizeBuildAim(message.aim);
    if (!aim) return null;

    return alignBuildAim(aim, { x: player.x, y: player.y, z: player.z });
  }

  /**
   * Platziert ein Bauteil in Schema UND Physik.
   * Gibt null bei Erfolg zurueck, sonst den Ablehnungsgrund.
   * Genutzt von Spielern (Nachricht 'build') und von Bots (TURTLE/FORTIFY).
   */
  public placePiece(ownerId: string, request: BuildRequest): BuildRejection | null {
    // Waehrend des Siegerpodests baut niemand - auch die Bots nicht.
    if (!this.match.isPlaying()) return 'runde-beendet';

    // Rucksack des Besitzers: Bau-Rucksack (+30 % HP, +2 m Reichweite) und
    // ein laufender Baupaket-Buff (+30 % HP) gelten fuer Menschen und Bots.
    const owner = this.state.players.get(ownerId);
    const buffed = owner ? Date.now() < owner.buildBuffEndsAt : false;
    const result = this.building.place(ownerId, request, {
      maxHpMultiplier: owner ? buildHpMultiplier(owner.backpackId, buffed) : 1,
      aimDistance:
        BUILD_AIM_DISTANCE + (owner ? backpackDefinition(owner.backpackId).buildReachBonus : 0),
      // Verbindungs-Pruefung: nur an einem Stuetzpunkt bauen. Die Vorschau des
      // Clients rechnet mit derselben Funktion gruen/rot.
      requireSupport: true,
      // Kapseln aller lebenden Figuren: in niemanden hineinbauen
      bodies: this.buildCapsules(),
      // Steht der Bauende fest, ist die Anschlusszelle vor ihm immer baubar
      playerStand: owner
        ? {
            x: owner.x,
            z: owner.z,
            feetY: owner.y,
            grounded: this.room.damage.isOnGround(owner),
          }
        : undefined,
      staticSupport: (gridX, gridY, gridZ, type) =>
        this.hasStaticSupport(gridX, gridY, gridZ, type),
    });
    if (!result.ok || !result.piece) return result.reason ?? 'ungueltig';

    const data = result.piece.toSchemaData();

    const schema = new BuildingPieceSchema();
    schema.id = data.id;
    schema.type = data.type;
    schema.material = data.material;
    schema.gridX = data.gridX;
    schema.gridY = data.gridY;
    schema.gridZ = data.gridZ;
    schema.rotationY = data.rotationY;
    schema.baseY = data.baseY;
    schema.hp = data.hp;
    schema.maxHp = data.maxHp;
    schema.ownerId = data.ownerId;
    this.state.buildings.set(data.id, schema);

    // Wand blockiert ab sofort die Wegfindung (Boeden/Rampen nicht)
    this.nav.addPiece(data.id, data);
    this.pieceCountByOwner.set(data.ownerId, (this.pieceCountByOwner.get(data.ownerId) ?? 0) + 1);

    // Bauteil als echte 3D-Box in die Physik (Rampen korrekt gedreht)
    const collider = this.physics?.addBuildingPiece(data.id, result.piece, data.baseY);
    if (collider) this.pieceColliders.set(data.id, collider);

    // "Im Fall eine Bodenplatte unter dem Spieler gebaut": der Sturz endet
    // sanft, statt 12 Schaden pro Meter abzurechnen.
    this.markBuiltFloor(data);

    this.broadcast('build-placed', data);
    return null;
  }

  /**
   * Kapseln aller lebenden Figuren (Menschen und Bots).
   *
   * Damit baut niemand eine Bodenplatte in einen Koerper oder direkt ueber
   * einen Kopf - genau so klemmt man sich sonst selbst fest.
   */
  public buildCapsules(): Array<{ x: number; feetY: number; z: number; height: number }> {
    const bodies: Array<{ x: number; feetY: number; z: number; height: number }> = [];

    for (const player of this.state.players.values()) {
      if (!player.alive) continue;
      bodies.push({
        x: player.x,
        feetY: player.y,
        z: player.z,
        height: player.isProne ? MOVEMENT.prone.capsuleHeight : 1.8,
      });
    }

    return bodies;
  }

  /**
   * Statisches Bauwerk unter einem Rasterfeld?
   *
   * Decks, Mauern und Kisten der Karte stehen nicht im Bau-System - deshalb
   * fragt der Raum seine Physik: ein kurzer Strahl durch die Zellsaeule, der
   * auf Gelaende oder ein Bauwerk trifft, traegt das Bauteil. Bauteile selbst
   * und Figuren zaehlen nicht, die deckt die Nachbarschaftspruefung ab.
   */
  public hasStaticSupport(
    gridX: number,
    gridY: number,
    gridZ: number,
    _type: BuildPieceType
  ): boolean {
    const physics = this.physics;
    if (!physics) return false;

    const base = gridY * GRID_HEIGHT;
    // Grosszuegig wie im Client: Feldmitte plus Ring 0,9 m ausserhalb der
    // Feldkante, Strahl 0,9 m laenger nach unten - fuer Karten-Decks, deren
    // Kante nicht auf der Rasterlinie liegt.
    for (const point of supportProbePoints(gridX, gridZ)) {
      const hit = physics.raycast(
        { x: point.x, y: base + GRID_HEIGHT - 0.3, z: point.z },
        { x: 0, y: -1, z: 0 },
        GRID_HEIGHT + 1.2 + SUPPORT_OVERLAP_TOLERANCE
      );

      if (!hit) continue;
      if (hit.kind === 'piece' || hit.kind === 'player' || hit.kind === 'barrel') continue;
      return true;
    }

    return false;
  }

  /**
   * Wurde eine Bodenplatte unter einer fallenden Figur gebaut?
   *
   * Geprueft wird nur das Feld der Platte: horizontal innerhalb einer halben
   * Zelle, senkrecht zwischen Plattenoberkante und vier Metern darueber.
   */
  public markBuiltFloor(piece: {
    type: string;
    gridX: number;
    gridY: number;
    gridZ: number;
    baseY: number;
  }): void {
    if (piece.type !== 'floor') return;

    const centerX = gridCenter(piece.gridX);
    const centerZ = gridCenter(piece.gridZ);
    const topY = piece.baseY + gridBase(piece.gridY) + 0.3;

    this.state.players.forEach((player) => {
      if (player.isBot || !player.alive) return;
      if (Math.abs(player.x - centerX) > 2.2 || Math.abs(player.z - centerZ) > 2.2) return;
      if (player.y < topY - 1.5 || player.y > topY + 4) return;

      this.motors.get(player.id)?.markFloorBuilt();
    });
  }
}
