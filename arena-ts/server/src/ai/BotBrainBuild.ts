import {
  createArchitektFortress,
  type BuildBlueprint,
} from './BuildBlueprints.ts';
import { FORTIFY_SETTLE_MS, normalize2, BotBrain } from './BotBrain.ts';
import type { BrainContext, BotIntent } from './BotBrain.ts';

/**
 * BotBrainBuild - Teil von BotBrain (ausgelagert, gleiche Logik).
 */
export class BotBrainBuild {
  constructor(private readonly brain: BotBrain) {}

  /**
   * FORTIFY: der Architekt baut seine zweistoeckige Festung.
   *
   * Nach drei Stuetzwanden und der Rampe laeuft er die Route zum Rampenfuss
   * und hinauf; das Tor im Blueprint gibt die obere Etage erst ab y > 2 frei.
   * Danach steigt er noch auf die Plattform und uebernimmt wieder Kampf/Patrol.
   */
  public thinkFortify(context: BrainContext): BotIntent {
    const { bot, target, now } = context;

    if (!this.brain.blueprint) {
      const toward = target
        ? normalize2(target.x - bot.x, target.z - bot.z)
        : { x: 0, y: 0, z: -1 };

      this.brain.blueprint = createArchitektFortress(bot, toward);
      this.brain.focus = this.brain.blueprint.focus;
      this.brain.climbIndex = 0;
      this.brain.climbDistance = Number.POSITIVE_INFINITY;
      this.brain.climbStuckSince = -1;
      this.brain.holdUntil = 0;
      this.brain.settleUntil = 0;
    }

    const blueprint = this.brain.blueprint;

    // nextStep wertet auch das Tor aus; waehrend des Wartens wird nicht gebaut
    const step = blueprint.nextStep(now, bot);
    if (step) {
      context.requestBuild(step.type, step.gridX, step.gridY, step.gridZ, step.rotationY);
    }

    if (blueprint.waiting) {
      return this.thinkClimb(context, blueprint);
    }

    if (blueprint.done) {
      if (this.brain.settleUntil === 0) this.brain.settleUntil = now + FORTIFY_SETTLE_MS;

      const arrived = bot.y > 3.2;
      if (this.brain.focus && !arrived && now <= this.brain.settleUntil) {
        const direction = normalize2(this.brain.focus.x - bot.x, this.brain.focus.z - bot.z);

        return {
          moveX: direction.x,
          moveZ: direction.z,
          jump: false,
          aimAt: null,
          shoot: false,
          weaponId: this.brain.botBrainMovement.weaponFor(12),
          path: null,
        };
      }

      this.brain.lastFortifyAt = now;
      this.brain.blueprint = null;
      this.brain.focus = null;
    }

    const distance = target
      ? Math.hypot(target.x - bot.x, target.z - bot.z)
      : Number.POSITIVE_INFINITY;

    // Beim Bauen stillstehen - sonst landet kein Bauteil um die eigene Zelle.
    return {
      moveX: 0,
      moveZ: 0,
      jump: false,
      aimAt: null,
      shoot: false,
      weaponId: this.brain.botBrainMovement.weaponFor(distance),
      path: null,
    };
  }

  /** Route zum Rampenfuss und hinauf (Punkte kommen aus dem Blueprint). */
  public thinkClimb(context: BrainContext, blueprint: BuildBlueprint): BotIntent {
    const { bot, now } = context;
    const route = blueprint.climbRoute;

    if (!route || route.length === 0) {
      const hint = blueprint.gate?.hint;
      const direction = hint ? normalize2(hint.x - bot.x, hint.z - bot.z) : { x: 0, y: 0, z: 0 };
      return {
        moveX: direction.x,
        moveZ: direction.z,
        jump: false,
        aimAt: null,
        shoot: false,
        weaponId: this.brain.botBrainMovement.weaponFor(12),
        path: null,
      };
    }

    let waypoint = route[Math.min(this.brain.climbIndex, route.length - 1)]!;

    while (
      this.brain.climbIndex < route.length - 1 &&
      Math.hypot(waypoint.x - bot.x, waypoint.z - bot.z) < 0.9
    ) {
      this.brain.climbIndex += 1;
      waypoint = route[this.brain.climbIndex]!;
      this.brain.climbDistance = Number.POSITIVE_INFINITY;
      this.brain.climbStuckSince = -1;
    }

    // Kommt der Bot nicht naeher (z. B. Truhe im Weg), springt er einmal -
    // die Feldtruhen sind nur 0,9 m hoch.
    const remaining = Math.hypot(waypoint.x - bot.x, waypoint.z - bot.z);
    if (remaining < this.brain.climbDistance - 0.05) {
      this.brain.climbDistance = remaining;
      this.brain.climbStuckSince = -1;
    } else if (this.brain.climbStuckSince < 0) {
      this.brain.climbStuckSince = now;
    }
    const jump = this.brain.climbStuckSince >= 0 && now - this.brain.climbStuckSince > 400;

    const direction = normalize2(waypoint.x - bot.x, waypoint.z - bot.z);

    return {
      moveX: direction.x,
      moveZ: direction.z,
      jump,
      aimAt: null,
      shoot: false,
      weaponId: this.brain.botBrainMovement.weaponFor(12),
      path: null,
    };
  }
}
