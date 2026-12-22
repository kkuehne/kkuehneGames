import { CAMERA, PLAYER } from '@arena/shared/config/GameConfig';
import {
  DEFAULT_DIFFICULTY,
  isBotDifficultyId,
  nextDifficultyId,
  type BotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';

import type { GameApp } from './GameApp.ts';

/**
 * MatchControls - Runden- und Servereinstellungen vom Client aus.
 *
 * Schwierigkeit, Botzahl, Endlosmodus, Freundschutz, Perspektive, Respawn nach
 * dem Tod, Killfeed-Baender und das Fenster-Resize. Alles davon sind gebundene
 * Callbacks (Pfeil-Eigenschaften) fuer InputController und HUD.
 *
 * Aus GameApp ausgelagert: gleiche Logik.
 */
export class MatchControls {
  constructor(private readonly app: GameApp) {}

  /** Schwierigkeit der KI durchschalten (Taste N). */
  public cycleDifficulty = (): void => {
    const next = nextDifficultyId(this.currentDifficulty());
    this.app.network?.sendSetDifficulty(next);
  };

  /**
   * Bot-Zahl live aendern (-/+).
   *
   * Der Server legt Bots nach oder nimmt sie heraus; die Zahl steht im
   * Zustand, damit auch Mitspieler sie sehen.
   */
  public changeBotCount = (delta: number): void => {
    const current = this.app.network?.state?.bots ?? 0;
    const next = Math.max(0, Math.min(24, current + delta));
    if (next === current) return;

    this.app.network?.sendSetBots(next);
    this.app.hud.setStatus(`Bots: ${next}`);
  };

  /** Endlosmodus umschalten (Taste T): kein Rundentimer, Karte bleibt stehen. */
  public toggleEndless = (): void => {
    const current = Boolean(this.app.network?.state?.endless);
    this.app.network?.sendSetEndless(!current);
    this.app.hud.setStatus(!current ? 'Endlosmodus an - kein Zeitlimit' : 'Rundentimer an');
  };

  /**
   * Freundschutz im Teammodus umschalten.
   *
   * Im FFA gibt es keine Teams - dort bleibt der Schalter gesperrt. Der
   * Server entscheidet, der Client schickt nur den Wunsch.
   */
  public toggleFriendlyFire = (): void => {
    if (this.app.network?.state?.gameMode !== 'team') return;
    const current = Boolean(this.app.network.state.friendlyFire);
    this.app.network.sendSetFriendlyFire(!current);
    this.app.hud.setStatus(
      !current
        ? 'Friendly Fire an - Teamkameraden nehmen Schaden'
        : 'Friendly Fire aus - Freundschutz aktiv'
    );
  };

  public currentDifficulty(): BotDifficultyId {
    const value = this.app.network?.state?.difficulty;
    return isBotDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
  }

  /** Perspektive wechseln (Taste V). */
  public toggleView = (): void => {
    this.app.firstPerson = !this.app.firstPerson;
    this.app.weaponViewSync.scoped = false;
    this.app.hud.setScope(false);
    this.app.input?.setSensitivityScale(1);
    this.app.camera3d.reset();
    this.app.juice.reset();

    if (this.app.firstPerson) {
      this.app.input?.setPitchLimits(CAMERA.firstPerson.pitchMin, CAMERA.firstPerson.pitchMax);
      this.app.camera.fov = CAMERA.firstPerson.fov;
      this.app.hud.setStatus('First Person');
    } else {
      this.app.input?.setPitchLimits(CAMERA.pitchMin, CAMERA.pitchMax);
      this.app.camera.fov = CAMERA.fov;
      this.app.hud.setStatus('Third Person');
    }

    this.app.camera.updateProjectionMatrix();
  };

  public applyRespawn(x: number, z: number, y?: number): void {
    // Plateau-Spawns tragen ihre Deckhoehe im Punkt. Ohne diesen Wert wuerde
    // die Kapsel auf der Gelaendehoehe unter dem Deck stehen und im Solid
    // feststecken - genau der "nach Respawn bewegt sich nichts"-Fehler.
    const groundY =
      typeof y === 'number' && Number.isFinite(y)
        ? y
        : this.app.worldSetup.terrain
          ? this.app.worldSetup.terrain.getHeightAt(x, z)
          : 0;
    this.app.body.position.set(x, groundY, z);
    this.app.body.velocityY = 0;
    this.app.body.grounded = true;
    this.app.body.swimming = false;
    this.app.body.launchTime = 0;
    this.app.body.launchX = 0;
    this.app.body.launchZ = 0;
    this.app.body.gliding = false;
    this.app.body.glideRearmAt = 0;
    this.app.body.padFlightUntil = 0;
    this.app.body.airbornePeakY = groundY;

    if (this.app.physics && this.app.body.character) {
      this.app.physics.setCharacterPosition(this.app.body.character, x, groundY + 0.05, z);
    }

    this.app.localEntity?.setLocalTransform(x, groundY, z, this.app.input?.yaw ?? 0);
    this.app.hud.hideDeath();
    this.app.hud.setHealth(PLAYER.maxHp);
  }

  /** Fertige Baender entsorgen (sie leben laenger als ihr Projektil). */
  public updateRibbons(delta: number): void {
    for (const ribbon of [...this.app.projectileSync.ribbons]) {
      if (ribbon.update(delta)) continue;
      this.app.projectileSync.ribbons.delete(ribbon);
      ribbon.dispose();
    }
  }

  public handleResize = (): void => {
    this.app.camera.aspect = window.innerWidth / window.innerHeight;
    this.app.camera.updateProjectionMatrix();
    this.app.graphics.resize(window.innerWidth, window.innerHeight);
    this.app.compass.resize();
  };
}
