/**
 * Charakter-Spezialangriffe (Taste **Q**) - die Server-Seite.
 *
 * Die Werte stehen in `shared/customization/SkinConfig.ts` (`SKILLS`), damit
 * der Client HUD, Effekte und Sound aus derselben Tabelle baut. Hier liegt nur
 * die Logik: Abklingzeit pruefen, Zielpunkt klemmen, Einschlaege planen und
 * die Vorwarnzeit des Luftschlags verwalten.
 *
 * Absichtlich frei von Colyseus und Rapier: die Datei rechnet nur mit Zahlen
 * und einfachen Objekten, damit `pnpm test:skill` sie ohne Server laden kann.
 * Schaden, Strukturschaden und Broadcasts macht der `GameRoom`.
 */

import {
  SKILLS,
  skillForPlayer,
  type SkillDefinition,
  type SkillId,
} from '@arena/shared/customization/SkinConfig';

export interface SkillVec3 {
  x: number;
  y: number;
  z: number;
}

/** Der Werfer - nur die Felder, die fuer Ziel und Wirkung zaehlen. */
export interface SkillCaster extends SkillVec3 {
  id: string;
  name: string;
  skinId: string;
  /** Blickrichtung um die Y-Achse (Radiant, 0 = -Z) */
  ry: number;
  team: string;
}

/** Zielhinweis des Clients: Bodenpunkt (Ranger) bzw. Blickrichtung (Scout). */
export interface SkillAim {
  x?: number;
  y?: number;
  z?: number;
  dx?: number;
  dy?: number;
  dz?: number;
}

/** Warum ein Einsatz nicht startet. */
export type SkillDenyReason = 'cooldown' | 'ended' | 'dead';

export interface SkillCheck {
  ok: boolean;
  skill: SkillDefinition;
  /** Restlaufzeit der Abklingzeit in ms (0 = bereit) */
  remainingMs: number;
  reason?: SkillDenyReason;
}

/** Ein einzelner Einschlag eines mehrstufigen Angriffs. */
export interface AirStrikeImpact extends SkillVec3 {
  /** Zeitstempel (ms), ab dem der Einschlag faellig ist */
  at: number;
  /** 1-basierender Einschlag (fuer gestaffelten Sound) */
  index: number;
  radius: number;
  damage: number;
  byId: string;
  skill: SkillId;
}

export interface AirStrikePlan {
  /** Zielpunkt am Boden */
  point: SkillVec3;
  /** Vorwarnzeit in ms */
  warnMs: number;
  impacts: AirStrikeImpact[];
}

/** Abstand der drei Mikro-Raketen um den markierten Punkt (m). */
export const AIR_STRIKE_SPREAD = 1.1;

/** Restlaufzeit der Q-Abklingzeit eines Spielers. */
export function cooldownRemaining(
  player: { characterSkillCooldownUntil?: number } | null | undefined,
  now: number
): number {
  const until = player?.characterSkillCooldownUntil ?? 0;
  return Math.max(0, until - now);
}

/**
 * Darf der Spieler jetzt [Q] druecken?
 *
 * `playing` kommt vom MatchManager: waehrend des Siegerpodests startet kein
 * Angriff mehr.
 */
export function checkSkill(
  player: { skinId?: string; characterSkillCooldownUntil?: number; alive?: boolean } | null | undefined,
  now: number,
  options: { playing?: boolean } = {}
): SkillCheck {
  const skill = skillForPlayer(player);
  if (player && player.alive === false) {
    return { ok: false, skill, remainingMs: 0, reason: 'dead' };
  }
  if (options.playing === false) {
    return { ok: false, skill, remainingMs: 0, reason: 'ended' };
  }
  const remainingMs = cooldownRemaining(player, now);
  if (remainingMs > 0) return { ok: false, skill, remainingMs, reason: 'cooldown' };
  return { ok: true, skill, remainingMs: 0 };
}

/**
 * Zielpunkt des Luftschlags.
 *
 * Ohne Zielhinweis zeigt der Angriff nach vorn auf maximale Reichweite. Mit
 * Zielhinweis wird der Abstand auf `range` geklemmt - man kann also nicht quer
 * ueber die halbe Karte markieren.
 */
export function aimTargetPoint(
  caster: Pick<SkillCaster, 'x' | 'z' | 'ry'>,
  aim: SkillAim | null | undefined,
  range: number
): { x: number; z: number; distance: number } {
  const forwardX = -Math.sin(caster.ry);
  const forwardZ = -Math.cos(caster.ry);

  const aimX = typeof aim?.x === 'number' && Number.isFinite(aim.x) ? aim.x : null;
  const aimZ = typeof aim?.z === 'number' && Number.isFinite(aim.z) ? aim.z : null;

  if (aimX === null || aimZ === null) {
    return {
      x: caster.x + forwardX * range,
      z: caster.z + forwardZ * range,
      distance: range,
    };
  }

  const dx = aimX - caster.x;
  const dz = aimZ - caster.z;
  const distance = Math.hypot(dx, dz);

  // Punkt auf den Fuessen oder hinter dem Ruecken: nach vorn ausweichen
  if (distance < 0.5) {
    return { x: caster.x + forwardX * 6, z: caster.z + forwardZ * 6, distance: 6 };
  }

  const scale = Math.min(1, range / distance);
  return {
    x: caster.x + dx * scale,
    z: caster.z + dz * scale,
    distance: Math.min(distance, range),
  };
}

/**
 * Richtungen des Shuriken-Faechers.
 *
 * `spreadRad` ist die Gesamtstreuung: bei 3 Wurfsternen und 0,16 rad liegen
 * sie bei -0,08 / 0 / +0,08 rad um die Blickrichtung. `count` 1 gibt genau
 * die Blickrichtung zurueck.
 */
export function fanDirections(
  ry: number,
  count: number,
  spreadRad: number
): Array<{ x: number; y: number; z: number }> {
  const total = Math.max(1, Math.floor(count));
  const directions: Array<{ x: number; y: number; z: number }> = [];

  for (let index = 0; index < total; index += 1) {
    const offset = total === 1 ? 0 : -spreadRad / 2 + (spreadRad * index) / (total - 1);
    const angle = ry + offset;
    directions.push({ x: -Math.sin(angle), y: 0, z: -Math.cos(angle) });
  }

  return directions;
}

/**
 * Ziele im Radius - mit Freundschutz.
 *
 * `isAllowed` entscheidet pro Ziel (der Raum fragt dort `isFriendlyFire`).
 * Der Werfer selbst fliegt nie mit: Eigenbeschuss mit Q gibt es nicht.
 */
export function filterSkillTargets<T extends { id: string } & SkillVec3>(
  targets: Iterable<T>,
  origin: SkillVec3,
  radius: number,
  isAllowed: (target: T) => boolean = () => true
): T[] {
  const inside: T[] = [];
  for (const target of targets) {
    if (!isAllowed(target)) continue;
    const distance = Math.hypot(target.x - origin.x, target.y - origin.y, target.z - origin.z);
    if (distance > radius) continue;
    inside.push(target);
  }
  return inside;
}

/**
 * Schaden gegen ein Ziel - der EMP-Laser trifft Schilde doppelt.
 *
 * Blaue Schildpunkte und Ruestung sind im Spiel derselbe Topf (`shield`),
 * deshalb entscheidet nur, ob noch Schild steht.
 */
export function shieldAdjustedDamage(
  skill: Pick<SkillDefinition, 'damage' | 'shieldMultiplier'>,
  target: { shield?: number }
): number {
  const shielded = (target.shield ?? 0) > 0;
  return shielded ? skill.damage * skill.shieldMultiplier : skill.damage;
}

/**
 * Strukturschaden an einem Bauteil.
 *
 * Waende brechen voll (der Bodenschlag soll Deckung reissen), Boeden und
 * Rampen nur zur Haelfte - sonst faellt der Spieler unerwartet durch sein
 * eigenes Dach.
 */
export function structureDamageFor(
  skill: Pick<SkillDefinition, 'structureDamage'>,
  pieceType: string
): number {
  if (skill.structureDamage <= 0) return 0;
  return pieceType === 'wall'
    ? skill.structureDamage
    : Math.round(skill.structureDamage * 0.5);
}

/**
 * Verwaltet die Vorwarnzeit des Luftschlags.
 *
 * Der Server plant die drei Einschlaege beim Tastendruck und arbeitet sie im
 * Tick ab (`update`). Kein `setTimeout`: Runden-Reset und Raum-Ende wuerden
 * sonst Einschlaege in eine Welt feuern, die es nicht mehr gibt.
 */
export class CharacterSkillSystem {
  private pending: AirStrikeImpact[] = [];

  public skillFor(player: { skinId?: string } | null | undefined): SkillDefinition {
    return skillForPlayer(player);
  }

  public check(
    player: { skinId?: string; characterSkillCooldownUntil?: number; alive?: boolean } | null | undefined,
    now: number,
    options: { playing?: boolean } = {}
  ): SkillCheck {
    return checkSkill(player, now, options);
  }

  /** Plant Markierung und Einschlaege; `groundAt` liefert die Bodenhoehe. */
  public planAirStrike(
    caster: SkillCaster,
    aim: SkillAim | null | undefined,
    now: number,
    groundAt: (x: number, z: number) => number
  ): AirStrikePlan {
    const skill = SKILLS.tactical_air_strike;
    const target = aimTargetPoint(caster, aim, skill.range);
    const point: SkillVec3 = {
      x: target.x,
      y: groundAt(target.x, target.z),
      z: target.z,
    };

    const impacts: AirStrikeImpact[] = [];
    for (let index = 0; index < skill.count; index += 1) {
      // Kleiner Kreis um den Zielpunkt: drei Raketen, ein Krater
      const angle = (Math.PI * 2 * index) / Math.max(1, skill.count);
      const offset = skill.count === 1 ? 0 : AIR_STRIKE_SPREAD;
      impacts.push({
        at: now + skill.warningMs + index * skill.staggerMs,
        index: index + 1,
        x: point.x + Math.cos(angle) * offset,
        y: point.y,
        z: point.z + Math.sin(angle) * offset,
        radius: skill.radius,
        damage: skill.damage,
        byId: caster.id,
        skill: skill.id,
      });
    }

    this.pending.push(...impacts);
    return { point, warnMs: skill.warningMs, impacts };
  }

  /** Faellige Einschlaege abholen (und aus der Warteschlange nehmen). */
  public update(now: number): AirStrikeImpact[] {
    if (this.pending.length === 0) return [];

    const due: AirStrikeImpact[] = [];
    const rest: AirStrikeImpact[] = [];
    for (const impact of this.pending) {
      if (impact.at <= now) due.push(impact);
      else rest.push(impact);
    }
    this.pending = rest;
    return due;
  }

  /** Noch nicht eingeschlagene Raketen (Tests, Runden-Reset). */
  public get pendingCount(): number {
    return this.pending.length;
  }

  /** Runden-Reset: keine Einschlaege in die alte Welt. */
  public clear(): void {
    this.pending.length = 0;
  }
}
