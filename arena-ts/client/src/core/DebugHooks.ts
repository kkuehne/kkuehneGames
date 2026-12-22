import type { GameApp } from './GameApp.ts';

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
  (window as unknown as Record<string, unknown>).__arena = {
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
