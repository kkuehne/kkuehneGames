import {
  GRID_HEIGHT,
  getPieceConfig,
  groundLevelBase,
  isBuildPieceType,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { capsuleInsidePiece } from '@arena/shared/building/BuildingMath';
import {
  SUPPORT_OVERLAP_TOLERANCE,
  findSupport,
  supportProbePoints,
  type SupportKind,
} from '@arena/shared/building/BuildSupport';
import { pieceGroundHeight } from '@arena/shared/terrain/TerrainGenerator';
import { MOVEMENT } from '@arena/shared/movement/MovementConfig';

import type { BuildTarget } from './BuildController.ts';

import type { GameApp } from '../core/GameApp.ts';

/**
 * BuildPlacement - wo ein Bauteil hin darf.
 *
 * Sucht das Nachbarfeld fuer den Stuetzpunkt, prueft Halt (Boden, Gelaende,
 * Bauteil darunter), Kollision mit der eigenen Kapsel und schickt den Bauauftrag
 * an den Server. Die Regeln selbst liegen in `shared/building/` - hier steht
 * nur die Client-Seite davon; entscheidend bleibt die Antwort des Servers.
 *
 * Aus GameApp ausgelagert: gleiche Logik.
 */
export class BuildPlacement {
  constructor(private readonly app: GameApp) {}

  /** Baut das gewaehlte Teil vor der Figur. true = Auftrag ging an den Server. */
  public placeBuild = (turbo = true): boolean => {
    const network = this.app.network;
    const me = network?.state?.players.get(network.sessionId ?? '');
    if (!network || !me || !me.alive) return false;
    // Waehrend des Siegerpodests wird nicht gebaut (der Server lehnt es ab).
    if (network.state?.matchPhase === 'ended') return false;

    const yaw = this.app.input?.yaw ?? 0;
    const pitch = this.app.input?.pitch ?? 0;
    const target = this.app.buildController.computeTarget(
      this.app.body.position,
      yaw,
      pitch,
      this.app.buildReach(),
      this.buildNeighbourhood()
    );
    if (!target.insideArena) {
      if (!turbo) this.app.hud.setStatus('Bauen nicht möglich: außerhalb der Arena');
      return false;
    }
    // Gerade gebaut? Dann diese Zelle (und die Etage darueber) kurz in Ruhe
    // lassen - sonst stapelt der Turbo zwei Teile ineinander.
    if (this.app.buildController.isBuildLocked(target.gridX, target.gridY, target.gridZ)) {
      return false;
    }

    network.sendBuild({
      type: this.app.buildController.pieceType,
      gridX: target.gridX,
      gridY: target.gridY,
      gridZ: target.gridZ,
      // Die Drehung kommt aus dem Einrasten (Wand quer, Rampe in Lauf- bzw.
      // Fallrichtung) - der Server uebernimmt sie unveraendert.
      rotationY: target.rotationY,
      // Der Server rechnet mit denselben Blickdaten dasselbe Feld nach.
      aim: target.aim,
      turbo,
    });

    this.app.buildController.rememberBuild(target.gridX, target.gridY, target.gridZ);

    return true;
  };

  /**
   * Was steht in einer Zelle? - Eingabe fuer `computeBuildPlacement`.
   *
   * Damit dockt die Vorschau an das Bauteil unter dem Spieler an (Rampe,
   * Platte) und uebernimmt dessen Standhoehe.
   */
  public buildNeighbourhood() {
    return {
      pieceAt: (gridX: number, gridY: number, gridZ: number) => {
        const buildings = this.app.network?.state?.buildings;
        if (!buildings) return null;

        for (const piece of buildings.values()) {
          if (piece.gridX !== gridX || piece.gridY !== gridY || piece.gridZ !== gridZ) continue;
          if (!isBuildPieceType(piece.type)) return null;
          return {
            type: piece.type,
            gridX: piece.gridX,
            gridY: piece.gridY,
            gridZ: piece.gridZ,
            rotationY: piece.rotationY,
            baseY: piece.baseY,
          };
        }

        return null;
      },
    };
  }

  /**
   * Stuetzpunkt eines Zielfeldes - dieselbe Funktion wie im Server.
   *
   * Boden/Gelaende/statisches Bauwerk oder ein angrenzendes Bauteil. Ohne Halt
   * ist die Vorschau rot und der Turbo-Bau ueberspringt das Feld.
   */
  public placementSupport(target: BuildTarget): SupportKind | null {
    const pieceType = this.app.buildController.pieceType;

    return findSupport(pieceType, target.gridX, target.gridY, target.gridZ, {
      hasPiece: (gridX, gridY, gridZ) => this.app.buildingView.isCellOccupied(gridX, gridY, gridZ),
      pieceTypeAt: (gridX, gridY, gridZ) => this.app.buildingView.pieceTypeAt(gridX, gridY, gridZ),
      // Die Support-Pruefung vergleicht mit `gridY * GRID_HEIGHT`, also mit der
      // Etagenbasis - nicht mit der absoluten Gelaendehoehe.
      groundY: (gridX, gridZ) =>
        this.app.worldSetup.terrain
          ? groundLevelBase(
              pieceGroundHeight(this.app.worldSetup.terrain, pieceType, gridX, gridZ, target.rotationY)
            )
          : 0,
      staticSupportAt: (gridX, gridY, gridZ, type) => this.hasStaticSupport(gridX, gridY, gridZ, type),
      // Runterbauen haengt an der Kante darueber
      hanging: target.descend,
      // Steht die Figur fest, ist die Anschlusszelle vor ihr immer baubar
      playerStand: {
        x: this.app.body.position.x,
        z: this.app.body.position.z,
        feetY: this.app.body.position.y,
        grounded: this.app.buildController.grounded,
      },
    });
  }

  /**
   * Statisches Bauwerk unter dem Feld (Deck, Mauer, Kiste).
   *
   * Der Client haelt dieselben Karten-Collider wie der Server - ein kurzer
   * Strahl durch die Zellsaeule beantwortet die Frage lokal, ohne Rundreise.
   */
  public hasStaticSupport(
    gridX: number,
    gridY: number,
    gridZ: number,
    _type: BuildPieceType
  ): boolean {
    const physics = this.app.physics;
    if (!physics) return false;

    const base = gridY * GRID_HEIGHT;
    // Grosszuegig: Feldmitte plus Ring 0,9 m ausserhalb der Feldkante, Strahl
    // 0,9 m laenger nach unten. So docken Bauteile auch an Karten-Decks an,
    // deren Kante nicht auf der Rasterlinie liegt.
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

  /** Darf an diesem Feld gebaut werden? (Arena, frei, Stuetzpunkt) */
  public canBuildTarget(target: BuildTarget): boolean {
    if (!target.insideArena) return false;
    if (this.app.buildingView.isCellOccupied(target.gridX, target.gridY, target.gridZ)) return false;
    // Nicht in die eigene Kapsel bauen - eine Platte ueber dem Kopf oder im
    // Koerper klemmt die Figur fest.
    if (this.targetHitsOwnCapsule(target)) return false;
    return this.placementSupport(target) !== null;
  }

  /** Steckt die eigene Figur in dem geplanten Bauteil? (dieselbe Probe wie im Server) */
  public targetHitsOwnCapsule(target: BuildTarget): boolean {
    const type = this.app.buildController.pieceType;
    const height = this.app.isProne ? MOVEMENT.prone.capsuleHeight : 1.8;

    return capsuleInsidePiece(
      {
        type,
        gridX: target.gridX,
        gridY: target.gridY,
        gridZ: target.gridZ,
        rotationY: target.rotationY,
        baseY: target.baseY,
      },
      getPieceConfig(type),
      this.app.body.position.x,
      this.app.body.position.y,
      this.app.body.position.z,
      height
    );
  }
}
