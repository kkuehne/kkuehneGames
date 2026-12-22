import * as THREE from 'three';

import type { GameApp } from './GameApp.ts';

/**
 * Obergrenze fuer einen Simulationsschritt (Sekunden).
 *
 * Nach einem Tab-Wechsel liefert `Clock` sonst leicht eine Sekunde oder mehr:
 * Die eigene Bewegung waere in einem Sprung weitergerast, Kollisionen wuerden
 * durchtuempeln. 50 ms sind drei Frames bei 60 Hz - gerade noch fluessig, aber
 * immer kurz genug fuer die Physik.
 */
const MAX_DELTA = 0.05;

/**
 * Taktrate fuer alles, was DOM oder 2D-Canvas kostet (12,5 Hz).
 *
 * Minimap, Kompass, Punkte-Liste, Munition und Aktionsleiste aendern sich
 * hoechstens ein paar Mal pro Sekunde. Bei 60 Hz waren das 60 Layout- und
 * Canvas-Durchlaeufe fuer Zahlen, die stillstanden.
 */
const HUD_INTERVAL = 0.08;

/**
 * Fenster fuer die FPS-Anzeige (Sekunden).
 *
 * Ein Wert pro Frame wuerde selbst wieder DOM schreiben - zweimal pro Sekunde
 * reicht, um Einbrueche zu sehen.
 */
const FPS_SAMPLE_SECONDS = 0.5;

/**
 * GameLoop - Taktgeber von GameApp.
 *
 * Besitzt die Uhr, den Frame-Takt (`requestAnimationFrame`), die Delta-Klemme,
 * die FPS-Zaehlung und die HUD-Drosselung. Kennt vom Spiel nur drei Dinge: den
 * Simulationsschritt (`host.update`), das Rendern (`host.graphics`) und die
 * FPS-Anzeige (`host.hud`). Was im Frame passiert, entscheidet die GameApp.
 */
export class GameLoop {
  /** Frame-Uhr: liefert die echte Zeit seit dem letzten Frame */
  private readonly clock = new THREE.Clock();
  /** FPS-Messung: gezaehlte Frames und verstrichene Zeit */
  private fpsFrames = 0;
  private fpsTime = 0;
  /** Sammelzeit fuer den HUD-Takt (siehe HUD_INTERVAL) */
  private hudTick = 0;
  private started = false;

  constructor(private readonly host: GameApp) {}

  /** Startet die Schleife. Ein zweiter Aufruf ist wirkungslos. */
  public start(): void {
    if (this.started) return;
    this.started = true;
    requestAnimationFrame(this.frame);
  }

  /**
   * HUD-Drosselung: `true`, wenn dieses Frame den HUD-Takt ausloest.
   *
   * Die verbrauchte Zeit wird auf 0 gesetzt (nicht um das Intervall verringert)
   * - so kann der Takt bei einem Ruckler nicht nachholen und doppelt laufen.
   */
  public hudDue(delta: number): boolean {
    this.hudTick += delta;
    if (this.hudTick < HUD_INTERVAL) return false;
    this.hudTick = 0;
    return true;
  }

  private readonly frame = (): void => {
    requestAnimationFrame(this.frame);

    const delta = Math.min(this.clock.getDelta(), MAX_DELTA);
    this.host.update(delta);
    // Durch die Nachbearbeitung: RenderPass -> Bloom -> OutputPass (ACES)
    this.host.graphics.beginFrame();
    this.host.graphics.render(this.host.scene, this.host.camera);
    this.measureFps(delta);
  };

  /**
   * Kleine FPS-Anzeige oben links.
   *
   * Die Draw-Calls kommen aus `renderer.info` und zeigen direkt, ob das
   * Verschmelzen der Bauwerke gewirkt hat.
   */
  private measureFps(delta: number): void {
    this.fpsFrames += 1;
    this.fpsTime += delta;
    if (this.fpsTime < FPS_SAMPLE_SECONDS) return;

    this.host.hud.setFps(this.fpsFrames / this.fpsTime, this.host.graphics.drawCalls);
    this.fpsFrames = 0;
    this.fpsTime = 0;
  }
}
