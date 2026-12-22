import { CAMERA, PLAYER } from '@arena/shared/config/GameConfig';
import { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';

import { InputController } from './InputController.ts';
import { NetworkManager } from './NetworkManager.ts';
import { JoinOverlay, loadSavedLook } from '../ui/JoinOverlay.ts';
import { resolveGameMode, resolveLook, resolveServerUrl, resolveTeam } from './StartupOptions.ts';

import type { GameApp } from './GameApp.ts';

/**
 * Startlauf der Anwendung: Physik laden, Eingabe und HUD verdrahten, Netzwerk
 * aufbauen, Startmenue zeigen und danach die Raum-Schleife fahren.
 *
 * Alles hier laeuft genau einmal. Was pro Frame passiert, steht in
 * `GameApp.update()`; was pro Runde passiert, in `RoomFlow`.
 */
export async function startApp(app: GameApp): Promise<void> {
  // Rapier ist WASM - vor dem ersten Weltaufbau laden. Die Welt selbst
  // entsteht erst, wenn der Server seinen Karten-Seed geschickt hat.
  await PhysicsWorld.initialize();

  app.input = new InputController(app.graphics.domElement, {
    onPrimaryAction: app.inputActions.primaryAction,
    onSecondaryAction: app.inputActions.secondaryAction,
    onSlot: app.inputActions.selectSlot,
    onCycle: app.inputActions.cycleWeapon,
    onToggleProne: app.inputActions.toggleProne,
    onCycleDifficulty: app.matchControls.cycleDifficulty,
    onBuildStart: app.inputActions.buildStart,
    onBuildEnd: app.inputActions.buildEnd,
    onBuildCancel: app.inputActions.buildCancel,
    onBuildCycle: app.inputActions.buildCycle,
    onTurboStart: app.inputActions.turboStart,
    onTurboEnd: app.inputActions.turboEnd,
    onTurboCancel: app.inputActions.turboCancel,
    onToggleView: app.matchControls.toggleView,
    onInteract: app.lootSync.interact,
    onDropWeapon: app.lootSync.dropWeapon,
    onBotCount: app.matchControls.changeBotCount,
    onToggleEndless: app.matchControls.toggleEndless,
    onAbility: app.inputActions.useAbility,
    onSkill: app.inputActions.useCharacterSkill,
    onToggleHelp: () => app.hud.toggleHelp(),
  });
  app.input.setPitchLimits(CAMERA.firstPerson.pitchMin, CAMERA.firstPerson.pitchMax);
  app.hud.onOverlayClick(() => app.input?.requestLock());
  app.hud.onDebug({
    onBotDelta: app.matchControls.changeBotCount,
    onToggleEndless: app.matchControls.toggleEndless,
    onToggleFriendlyFire: app.matchControls.toggleFriendlyFire,
    // "Raum verlassen": Verbindung trennen, danach steht wieder das Startmenue
    onLeaveRoom: () => app.roomFlow.leaveCurrentRoom(),
  });
  app.hud.setHealth(PLAYER.maxHp);

  app.loop.start();

  app.network = new NetworkManager(resolveServerUrl());

  // Startmenue: Name, Charakter und Raum-Wahl (laufende Raeume oder eigener
  // Raum). `?name=` springt beim ersten Durchlauf direkt hinein.
  app.joinOverlay = new JoinOverlay({
    initialLook: resolveLook(loadSavedLook()),
    initialGameMode: resolveGameMode(),
    initialTeam: resolveTeam(),
    getAvailableRooms: () => app.network?.getAvailableRooms() ?? Promise.resolve([]),
  });

  await app.roomFlow.playLoop();
}
