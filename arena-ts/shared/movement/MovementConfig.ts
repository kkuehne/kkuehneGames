/**
 * MovementConfig - Sprint, Schwimmen und Sprungpads an einer Stelle.
 *
 * Die Werte gelten fuer den Client (er rechnet seine Figur voraus) und werden
 * vom Server nur ueber die Position gespiegelt. Deshalb liegen sie in
 * `shared/` und nicht in `client/`.
 */

import { OPEN_WORLD, PLAYER } from '../config/GameConfig';

export const MOVEMENT = {
  /** Sprint auf dem Boden (Shift halten) */
  sprint: {
    multiplier: PLAYER.sprintMultiplier,
    /** Sprint kostet nichts, braucht aber Bewegung */
    minSpeed: 0.1,
  },

  /**
   * Liege-Stellung (Taste C).
   *
   * Im Liegen kriecht die Figur mit 35 % des Landtempos, die Kapsel wird
   * flacher und die Kamera sinkt auf Augenhöhe eines Liegenden. Das hohe Gras
   * tarnt im Liegen vollstaendig (die Regel selbst steht im Welt-Generator).
   */
  prone: {
    /** Anteil des normalen Lauftempos */
    speedFactor: 0.35,
    /** Kamerahoehe ueber den Fuessen in der Egoansicht (m) */
    eyeHeight: 0.45,
    /** Hoehe der Rapier-Kapsel im Liegen (m) */
    capsuleHeight: 1.0,
    /** Aufstehen mit Leertaste: so lange bleibt der Sprung gesperrt (ms) */
    standUpCooldownMs: 220,
  },

  /**
   * Wasser: ab dem Wasserspiegel wird geschwommen, nicht gelaufen.
   *
   * `speedFactor` bremst die Bewegung unter Wasser - genau das macht einen See
   * zur Barriere, ohne ihn unpassierbar zu machen. Die Figur wird vom Auftrieb
   * an die Oberflaeche gezogen; Springen hebt sie aus dem Wasser.
   */
  swim: {
    /** Anteil des Landtempos unter Wasser */
    speedFactor: 0.52,
    /** Fussposition beim Schweben an der Oberflaeche (Augen bleiben draussen) */
    floatOffset: 1.15,
    /** Federkraft, die zur Oberflaeche zieht */
    buoyancy: 5.5,
    /** Maximale Sink-/Steiggeschwindigkeit im Wasser */
    maxRise: 4.2,
    maxSink: 3.4,
    /** Zusaetzlicher Impuls beim Verlassen des Wassers (Leertaste) */
    jumpOut: 7.5,
  },

  /**
   * Sprungpads: starke vertikale Ladung plus Schub in Richtung Ziel.
   *
   * Mit `glideGravityScale` faellt man nach dem Absprung langsamer, sonst waere
   * ein Pad nur ein hoher Sprung. Zusammen ergibt das eine Reise von rund
   * 100 Metern pro Absprung - schnell genug fuer Berge und Festungen.
   */
  jumpPad: {
    /** Ausloese-Radius am Boden */
    radius: 2.6,
    /** Hoehe ueber dem Pad, in der die Landung erkannt wird */
    height: 1.8,
    cooldownMs: 900,
    /** Vertikale Abschussgeschwindigkeit */
    power: 32,
    /** Schwerkraft-Anteil waehrend des Pad-Flugs (Gleiten) */
    glideGravityScale: 0.42,
    /** Luftwiderstand waagerecht pro Sekunde */
    glideDrag: 0.24,
    /** Seitlicher Schub in Richtung des Zielpunkts */
    pushSpeed: 19,
  },

  /** Wasserspiegel der offenen Welt (Seen liegen darunter) */
  waterLevel: OPEN_WORLD.waterLevel,
} as const;

/**
 * Ist die Figur im Wasser?
 *
 * Zwei Bedingungen: der Grund liegt unter dem Wasserspiegel **und** die Fuesse
 * stehen tiefer als die Wasseroberflaeche. Ein Strand, der nur knapp unter 0
 * liegt, wird damit nicht zur Schwimmzone.
 */
export function isInWater(groundY: number, feetY: number): boolean {
  return groundY < MOVEMENT.waterLevel - 0.15 && feetY < MOVEMENT.waterLevel - 0.05;
}

/** Wie tief die Fuesse unter Wasser stehen (0 = an der Oberflaeche). */
export function waterDepthAt(feetY: number): number {
  return Math.max(0, MOVEMENT.waterLevel - feetY);
}

/**
 * Anteil des Landtempos im Wasser.
 *
 * Schwimmen ist deutlich langsamer als Laufen; an der Oberflaeche etwas
 * flotter als tief unten. So fuehlt sich ein See nach Wasser an, ohne dass man
 * darin klebt.
 */
export function moveSpeedFactor(inWater: boolean, feetY: number): number {
  if (!inWater) return 1;

  const depth = waterDepthAt(feetY);
  const divePenalty = Math.min(0.18, depth * 0.03);
  return Math.max(0.3, MOVEMENT.swim.speedFactor - divePenalty);
}

/**
 * Gewuenschte Vertikalgeschwindigkeit im Wasser.
 *
 * Ohne Eingabe zieht der Auftrieb zur Oberflaeche; Springen hebt zusaetzlich
 * an. Das Ergebnis ist auf `maxRise`/`maxSink` begrenzt, damit niemand aus dem
 * See geschossen wird.
 */
export function swimVerticalSpeed(feetY: number, jumping: boolean): number {
  const target = MOVEMENT.waterLevel - MOVEMENT.swim.floatOffset;
  // Feder auf die Wasserlinie: die Geschwindigkeit ist proportional zur Tiefe
  // unter der Oberflaeche, nicht zur Frame-Zeit (sonst schwimmt man bei 30 fps
  // halb so schnell wie bei 60).
  let speed = (target - feetY) * 2.6;
  if (jumping) speed += MOVEMENT.swim.jumpOut;

  return Math.min(MOVEMENT.swim.maxRise, Math.max(-MOVEMENT.swim.maxSink, speed));
}
