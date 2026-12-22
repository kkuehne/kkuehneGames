import type { GameApp } from './GameApp.ts';
import type { BuildPieceType } from '@arena/shared/building/BuildingConfig';
import type { BuildTarget } from '../building/BuildController.ts';

const DEG = Math.PI / 180;

/**
 * Debug-Haken fuer automatisierte Pruefungen (`window.__arena`).
 *
 * Nur lesend: Szene, Kamera, Ego-Waffe sowie `metrics()` (je Frame) und
 * `snapshot()` (voller Zustand). Die Browser-Checks aus `.openclaw/tmp/`
 * lesen daraus Positionen, Leben, Waffen und Loot.
 *
 * Aus GameApp ausgelagert: gleiche Werte, gleiche Struktur.
 */
export function installDebugHooks(app: GameApp): void {
  // --- Test-Haken Bauen ---------------------------------------------------
  // Antworten des Servers mitschreiben, damit ein Skript Vorschau und echtes
  // Bauteil vergleichen kann. Der Listener wird beim ersten Zugriff gehaengt.
  const buildLog: string[] = [];
  let buildHooked = false;
  const ensureBuildHooks = (): void => {
    if (buildHooked || !app.network) return;
    buildHooked = true;
    app.network.onBuildRejected((message) => buildLog.push(`rejected:${message.reason}`));
    app.network.onBuildPlaced((message) => buildLog.push(`placed:${message.id}`));
  };

  const buildings = () => {
    ensureBuildHooks();
    const list = app.network?.state?.buildings;
    if (!list) return [];
    return [...list.values()].map((piece) => ({
      id: piece.id,
      type: piece.type,
      gridX: piece.gridX,
      gridY: piece.gridY,
      gridZ: piece.gridZ,
      rotationY: piece.rotationY,
      baseY: piece.baseY,
      hp: piece.hp,
    }));
  };

  (window as unknown as Record<string, unknown>).__arena = {
    /** Test-Haken: bauen wie ein Klick (ohne Maus), Zustand setzen, messen. */
    build: {
      pieces: buildings,
      log: (): string[] => {
        ensureBuildHooks();
        return [...buildLog];
      },
      /** Ein Bauauftrag wie ein Rechtsklick (turbo = 85-ms-Takt). */
      place: (turbo = false): boolean => app.buildPlacement.placeBuild(turbo),
      /** Zielfeld der aktuellen Vorschau (dieselbe Rechnung wie der Klick). */
      target: (): BuildTarget =>
        app.buildController.computeTarget(
          app.body.position,
          app.input?.yaw ?? 0,
          app.input?.pitch ?? 0,
          app.buildReach(),
          app.buildPlacement.buildNeighbourhood()
        ),
      /** Darf dort gebaut werden? (Halt + Kapsel + Arena) */
      canBuild: (target: BuildTarget): boolean => app.buildPlacement.canBuildTarget(target),
      /** Warum nicht? (Stuetzpunkt-Label oder null) */
      support: (target: BuildTarget) => app.buildPlacement.placementSupport(target),
      /** Blick und Teil setzen (Grad, positiv = nach unten wie im Input). */
      aim: (yawDeg: number, pitchDownDeg: number): void => {
        if (!app.input) return;
        app.input.yaw = yawDeg * DEG;
        app.input.pitch = pitchDownDeg * DEG;
      },
      piece: (type: BuildPieceType): void => app.buildController.choose(type),
      /** Figur an eine Stelle setzen (nur fuer Messungen, Server bleibt autoritativ). */
      warp: (x: number, y: number, z: number): void => {
        app.body.position.set(x, y, z);
      },
      /** Standflaeche an einer Stelle (Kartenbauwerk/Gelaende) in Metern. */
      surface: (x: number, z: number): number | null => {
        const hit = app.physics?.raycast({ x, y: 160, z }, { x: 0, y: -1, z: 0 }, 320);
        return hit ? hit.y : null;
      },
      /** Statischer Halt fuer eine Zelle? (Raycast-Ring wie im Server) */
      hasStatic: (gridX: number, gridY: number, gridZ: number, type: BuildPieceType): boolean =>
        app.buildPlacement.hasStaticSupport(gridX, gridY, gridZ, type),
      /** Vorschau ein-/ausblenden (wie gehaltene rechte Maustaste). */
      preview: (visible: boolean): void => {
        app.buildHeld = visible;
      },
      /** Bodenkontakt wie im Frame melden, damit die Hysterese nicht blockt. */
      grounded: (value: boolean): void => {
        app.body.grounded = value;
        app.buildController.updateBuildState(value, app.input?.pitch ?? 0, app.input?.yaw ?? 0);
      },
    },

    /** Das Ego-Waffenmodell - nur fuer optische Pruefungen (Winkel/Framing). */
    viewWeapon: app.viewWeapon.group,
    /** Szene und Kamera fuer Bildpruefungen (nur lesen). */
    scene: app.scene,
    camera: app.camera,
    /** Sehr leichter Zustand fuer hochfrequente Pruefungen (keine Allokationen) */
    metrics: () => ({
      fov: app.camera.fov,
      yaw: app.input?.yaw ?? 0,
      pitch: app.input?.pitch ?? 0,
      x: app.body.position.x,
      y: app.body.position.y,
      z: app.body.position.z,
      grounded: app.body.grounded,
      velocityY: app.body.velocityY,
      gliding: app.body.gliding,
      /** Draw-Calls des letzten Frames (RenderPass + Bloom + Output) */
      drawCalls: app.graphics.drawCalls,
    }),
    snapshot: () => {
      const physicsPosition = app.physics && app.body.character
        ? app.physics.getCharacterPosition(app.body.character)
        : null;

      return {
        x: app.body.position.x,
        y: app.body.position.y,
        z: app.body.position.z,
        grounded: app.body.grounded,
        mapSeed: app.worldSetup.worldSeed,
        mapSize: app.worldSetup.map ? app.worldSetup.map.halfSize * 2 : 0,
        round: app.network?.state?.round ?? 0,
        roundEndsAt: app.network?.state?.roundEndsAt ?? 0,
        roomId: app.network?.roomId ?? null,
        building: app.buildHeld,
        buildPiece: app.buildController.pieceType,
        firstPerson: app.firstPerson,
        hasCharacter: app.body.character !== null,
        hasPhysics: app.physics !== null,
        physicsY: physicsPosition?.feetY ?? null,
        colliders: app.physics?.colliderCount ?? 0,
        velocityY: app.body.velocityY,
        fov: app.camera.fov,
        yaw: app.input?.yaw ?? 0,
        selfId: app.network?.sessionId ?? null,
        shield: app.network?.state?.players.get(app.network.sessionId ?? '')?.shield ?? 0,
        weaponMask:
          app.network?.state?.players.get(app.network.sessionId ?? '')?.weaponMask ?? 0,
        currentWeapon:
          app.network?.state?.players.get(app.network.sessionId ?? '')?.currentWeaponId ?? '',
        chests: app.network?.state?.chests
          ? [...app.network.state.chests.values()].map((chest) => ({
              id: chest.id,
              x: chest.x,
              y: chest.y,
              z: chest.z,
              opened: chest.isOpened,
            }))
          : [],
        loot: app.network?.state?.loot
          ? [...app.network.state.loot.values()].map((item) => ({
              id: item.id,
              kind: item.kind,
              weaponId: item.weaponId,
              x: item.x,
              y: item.y,
              z: item.z,
            }))
          : [],
        // Nur fuer automatisierte Pruefungen (Zielen, Positionen)
        players:
          app.network?.state?.players
            ? [...app.network.state.players.values()].map((player) => ({
                id: player.id,
                name: player.name,
                x: player.x,
                y: player.y,
                z: player.z,
                hp: player.hp,
                alive: player.alive,
                isBot: player.isBot,
              }))
            : [],
      };
    },
  };
}
