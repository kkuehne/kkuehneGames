import type { GameState } from '@arena/shared/schema/GameState';
import {
  TURBO_BUILD_INTERVAL_MS,
  getPieceConfig,
  gridBase,
  isBuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { capsuleInsidePiece } from '@arena/shared/building/BuildingMath';
import { MOVEMENT } from '@arena/shared/movement/MovementConfig';

import type { GameApp } from '../core/GameApp.ts';

/**
 * BuildSync - der Bauzustand pro Frame.
 *
 * Bodenkontakt und Blickwinkel an den BuildController geben, die Bauteile der
 * Runde in die Darstellung spiegeln (inklusive Schatten und Kollisions-Cache),
 * die Bau-Vorschau fuehren, Kollisionskoerper nachziehen und die Figur befreien,
 * wenn sie in einem Bauteil steckt.
 *
 * Aus GameApp ausgelagert: gleiche Logik, gleicher Aufruf pro Frame.
 */
export class BuildSync {
  constructor(private readonly app: GameApp) {}

  public updateBuilding(state: GameState, delta = 1 / 60): void {
    // Bodenkontakt, Blickneigung und Blickrichtung fuer das Runterbauen (mit
    // Hysterese, damit die Vorschau an der Kante nicht zittert)
    this.app.buildController.updateBuildState(
      this.app.body.grounded,
      this.app.input?.pitch ?? 0,
      this.app.input?.yaw ?? 0
    );

    // Bauteile werfen Schatten: jedes neue oder zerstoerte Teil braucht ein
    // neues Standbild der statischen Schattenkarte.
    if (this.app.buildingView.sync(state.buildings)) this.app.worldSetup.shadowDirty = true;
    this.app.buildingView.refreshCollisionCache(state.buildings);
    // 80-ms-Einrast-Animation der frisch platzierten Teile
    this.app.buildingView.update();
    this.syncPieceColliders(state);
    // Steckt die eigene Kapsel in einem Bauteil, wird sie befreit - auch ohne
    // gehaltene rechte Maustaste.
    this.rescueFromPieces(state);

    // Vorschau nur, solange die rechte Maustaste gedrueckt ist; waehrend der
    // Siegerehrung bleibt sie aus.
    const previewing = state.matchPhase !== 'ended' && this.app.buildHeld;

    if (!previewing) {
      this.app.buildPreview.setVisible(false);
      this.app.hud.setBuildHint(this.app.buildController.pieceName, false);
      // Zurueck zu den Waffen-Slots
      this.app.hud.setBuildSlots(null);
      return;
    }

    const target = this.app.buildController.computeTarget(
      this.app.body.position,
      this.app.input?.yaw ?? 0,
      this.app.input?.pitch ?? 0,
      this.app.buildReach(),
      this.app.buildPlacement.buildNeighbourhood()
    );
    const valid = this.app.buildPlacement.canBuildTarget(target);

    // Weicher 60-ms-Lerp zwischen zwei Rasterpunkten, rot bei ungueltigem Platz
    this.app.buildPreview.update(this.app.buildController.pieceType, target, valid, delta);
    this.app.hud.setBuildHint(this.app.buildController.pieceName, true);
    // Bau-Slots statt Waffen-Slots, aktives Teil hervorgehoben
    this.app.hud.setBuildSlots(this.app.buildController.pieceType);
  }

  /**
   * Turbo-Bau: rechte Maustaste halten.
   *
   * Alle `TURBO_BUILD_INTERVAL_MS` (85 ms) wird das aktuelle Zielfeld gebaut -
   * beim Laufen und Schwenken wandert es von selbst weiter, also entsteht eine
   * Wand oder ein Boden ohne Einzelklicks. Ungueltige Felder (belegt, ohne
   * Halt, ausserhalb) werden uebersprungen; der Server hoert nur echte Auftraege.
   */
  public updateTurboBuild(): void {
    const input = this.app.input;
    // Turbo-Bau laeuft nur, solange die **mittlere** Maustaste haelt
    if (!input || !input.turboHeld) {
      this.app.turboBuildAt = 0;
      return;
    }

    const network = this.app.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    if (!me?.alive || network?.state?.matchPhase === 'ended') {
      this.app.turboBuildAt = 0;
      return;
    }

    const now = performance.now();
    // Sicherheitsnetz: der erste Auftrag kam beim Druecken (0 ms), danach 85 ms
    if (now - this.app.turboBuildAt < TURBO_BUILD_INTERVAL_MS) return;

    const target = this.app.buildController.computeTarget(
      this.app.body.position,
      input.yaw,
      input.pitch,
      this.app.buildReach(),
      this.app.buildPlacement.buildNeighbourhood()
    );

    // Kein gueltiges Feld: Takt stehen lassen, im naechsten Frame erneut pruefen
    if (!this.app.buildPlacement.canBuildTarget(target)) return;

    this.app.turboBuildAt = now;
    this.app.buildPlacement.placeBuild(true);
  }

  /** Bauteile als echte Collider in die lokale Physik uebernehmen. */
  public syncPieceColliders(state: GameState): void {
    const physics = this.app.physics;
    if (!physics) return;

    const seen = new Set<string>();

    state.buildings.forEach((piece, id) => {
      seen.add(id);
      if (this.app.pieceBodies.has(id)) return;
      if (!isBuildPieceType(piece.type)) return;

      this.app.pieceBodies.set(
        id,
        physics.addBuildingPiece(
          id,
          {
            type: piece.type,
            gridX: piece.gridX,
            gridY: piece.gridY,
            gridZ: piece.gridZ,
            rotationY: piece.rotationY,
          },
          piece.baseY
        )
      );
    });

    for (const [id, collider] of [...this.app.pieceBodies]) {
      if (seen.has(id)) continue;
      physics.removeCollider(collider);
      this.app.pieceBodies.delete(id);
    }
  }

  /**
   * Befreiung aus einem Bauteil.
   *
   * Wer in einer Bodenplatte oder Wand steckt (eigene Kapsel schneidet das
   * Teil), wird auf dessen Oberkante gesetzt - notfalls Etage fuer Etage, bis
   * nichts mehr klemmt. Der neue Stand geht im naechsten `state`-Paket an den
   * Server, damit beide Seiten dieselbe Hoehe haben.
   */
  public rescueFromPieces(state: GameState): void {
    const now = performance.now();
    if (now < this.app.rescueCheckAt) return;
    this.app.rescueCheckAt = now + 300;

    const me = state.players.get(this.app.network?.sessionId ?? '');
    if (!me?.alive) return;

    const height = this.app.isProne ? MOVEMENT.prone.capsuleHeight : 1.8;
    let liftTo = this.app.body.position.y;

    state.buildings.forEach((piece) => {
      const type = piece.type;
      // Nur Boeden: Waende lassen sich nicht betreten, und wer an einer Wand
      // steht, darf nicht auf ihre Oberkante gesetzt werden.
      if (!isBuildPieceType(type) || type !== 'floor') return;
      const config = getPieceConfig(type);
      const stuck = capsuleInsidePiece(
        {
          type,
          gridX: piece.gridX,
          gridY: piece.gridY,
          gridZ: piece.gridZ,
          rotationY: piece.rotationY,
          baseY: piece.baseY,
        },
        config,
        this.app.body.position.x,
        this.app.body.position.y,
        this.app.body.position.z,
        height
      );
      if (!stuck) return;

      const top = gridBase(piece.gridY) + piece.baseY + config.height;
      if (top > liftTo) liftTo = top;
    });

    if (liftTo <= this.app.body.position.y + 0.01) return;

    this.app.body.position.y = liftTo + 0.02;
    this.app.body.velocityY = 0;
    this.app.body.grounded = true;
    this.app.body.airbornePeakY = this.app.body.position.y;
    if (this.app.physics && this.app.body.character) {
      this.app.physics.setCharacterPosition(
        this.app.body.character,
        this.app.body.position.x,
        this.app.body.position.y,
        this.app.body.position.z
      );
    }
    this.app.localEntity?.setLocalTransform(
      this.app.body.position.x,
      this.app.body.position.y,
      this.app.body.position.z,
      this.app.input?.yaw ?? 0
    );
    this.app.hud.setStatus('Aus dem Bauteil befreit - nach oben ist frei');
  }
}
