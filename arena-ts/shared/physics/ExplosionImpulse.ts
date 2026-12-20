/**
 * ExplosionImpulse - reine Rechnung fuer Druckwellen.
 *
 * Server und Client muessen denselben Wegstoss erzeugen: der Server fuer Bots
 * und dynamische Faesser, der Client fuer die eigene Figur (Client-Side-
 * Prediction). Deshalb steht die Formel in `shared/`.
 *
 * Der Impuls faellt quadratisch zum Radius hin ab, hat aber immer eine
 * deutliche Aufwaertskomponente. Genau das macht den **Rocket-Jump** moeglich:
 * eine Rakete vor den Fuessen schleudert die Figur nach oben, statt sie nur
 * seitlich wegzuschieben.
 */

export interface ExplosionImpulse {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Laenge des Impulsvektors (fuer Entscheidungen und Tests) */
  readonly magnitude: number;
  /** 0 am Radiusrand, 1 im Zentrum */
  readonly falloff: number;
}

export interface ExplosionImpulseOptions {
  /** Wie stark die Aufwaertskomponente im Verhaeltnis zum Radialstoss ist */
  readonly upBias?: number;
  /**
   * Mindestanteil direkt ueber dem Zentrum. Wer genau auf der Explosion steht,
   * bekommt keinen Zufallsvektor, sondern einen klaren Schlag nach oben.
   */
  readonly minimumUp?: number;
}

const DEFAULT_UP_BIAS = 0.7;
const DEFAULT_MINIMUM_UP = 0.45;

/**
 * Impuls einer Explosion auf einen Punkt.
 *
 * `power` ist die Geschwindigkeit (m/s), die im Zentrum auf eine Figur wirkt.
 * Am Radiusrand ist der Impuls 0. Ausserhalb des Radius wird nie etwas
 * bewegt - die Druckwelle endet hart, wie die Schadenszone.
 */
export function explosionImpulseAt(
  center: { x: number; y: number; z: number },
  target: { x: number; y: number; z: number },
  radius: number,
  power: number,
  options: ExplosionImpulseOptions = {}
): ExplosionImpulse {
  if (radius <= 0 || power <= 0) {
    return { x: 0, y: 0, z: 0, magnitude: 0, falloff: 0 };
  }

  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const dz = target.z - center.z;
  const distance = Math.hypot(dx, dy, dz);

  if (distance > radius) {
    return { x: 0, y: 0, z: 0, magnitude: 0, falloff: 0 };
  }

  const falloff = Math.max(0, 1 - distance / radius);
  const strength = power * falloff * falloff;

  let nx = 0;
  let ny = 1;
  let nz = 0;

  if (distance > 1e-4) {
    nx = dx / distance;
    ny = dy / distance;
    nz = dz / distance;
  }

  const upBias = options.upBias ?? DEFAULT_UP_BIAS;
  const minimumUp = options.minimumUp ?? DEFAULT_MINIMUM_UP;

  // Radialrichtung plus Aufwaertsschub. Nicht erneut normieren: sonst wuerde
  // ein Treffer von oben den Aufwaertsschub wieder auffressen.
  let vx = nx * (1 - upBias * 0.5);
  let vy = ny * (1 - upBias * 0.5) + upBias;
  let vz = nz * (1 - upBias * 0.5);

  if (vy < minimumUp) {
    const lift = minimumUp - vy;
    vy = minimumUp;
    // Den fehlenden Betrag aus der Horizontalen nehmen, damit die Gesamtstaerke
    // nicht mit der Entfernung waechst.
    const horizontal = Math.hypot(vx, vz);
    if (horizontal > 1e-4) {
      const scale = Math.max(0, 1 - lift / Math.max(1e-4, horizontal));
      vx *= scale;
      vz *= scale;
    }
  }

  return {
    x: vx * strength,
    y: vy * strength,
    z: vz * strength,
    magnitude: Math.hypot(vx, vy, vz) * strength,
    falloff,
  };
}

/** Kurzform: nur die Geschwindigkeit, die eine Figur im Zentrum bekommt. */
export const EXPLOSION_FEEL = {
  /** Raketenwerfer: vertical launch power */
  rocketPlayer: 15.5,
  /** Fass: etwas schwacher, aber grossflaechiger */
  barrelPlayer: 17,
  /** Dynamische Faesser fliegen weiter als Spieler */
  barrelObject: 26,
  /** Bot-Reaktion ist etwas gedaempfter (keine unfairen Turmfluege) */
  botScale: 0.75,
} as const;
