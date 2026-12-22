#!/usr/bin/env node
/**
 * Prueft die vier Charakter-Spezialangriffe (Taste Q).
 *
 * Reine Daten- und Rechenpruefung: kein Server, kein Browser, kein Rapier.
 * Abgedeckt sind Tabelle, Skin-Zuordnung, Abklingzeit-Sperre, Zielpunkt,
 * Radius, Schaden, Strukturschaden, Faecher und Freundschutz.
 *
 * Aufruf: pnpm test:skill
 */

import {
  SKILLS,
  SKIN_IDS,
  SKINS,
  skillForPlayer,
  skillForSkinId,
} from '../shared/customization/SkinConfig.ts';
import { Player } from '../shared/schema/GameState.ts';
import {
  CharacterSkillSystem,
  aimTargetPoint,
  checkSkill,
  cooldownRemaining,
  fanDirections,
  filterSkillTargets,
  shieldAdjustedDamage,
  structureDamageFor,
  type SkillCaster,
} from '../server/src/skills/CharacterSkillSystem.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function near(a: number, b: number, tolerance = 1e-6): boolean {
  return Math.abs(a - b) <= tolerance;
}

const caster: SkillCaster = {
  id: 'p1',
  name: 'Ranger',
  skinId: 'ranger',
  x: 0,
  y: 0,
  z: 0,
  ry: 0,
  team: 'blue',
};

console.log('Charakter-Spezialangriffe (Q)');
console.log('');

// --- Tabelle -------------------------------------------------------------
console.log('Tabelle und Zuordnung');
check(
  'vier Skins mit je einem eigenen Skill',
  SKIN_IDS.every((id) => Boolean(SKINS[id].skill)) &&
    new Set(SKIN_IDS.map((id) => SKINS[id].skill)).size === 4,
  SKIN_IDS.map((id) => `${id}=${SKINS[id].skill}`).join(', ')
);
check(
  'Ranger -> Taktik-Luftschlag (22 s)',
  SKINS.ranger.skill === 'tactical_air_strike' &&
    SKILLS.tactical_air_strike.cooldownMs === 22_000
);
check(
  'Cyber -> Neon-Shuriken-Faecher (16 s)',
  SKINS.cyber.skill === 'neon_shuriken_fan' &&
    SKILLS.neon_shuriken_fan.cooldownMs === 16_000
);
check(
  'Heavy -> Seismischer Bodenschlag (22 s)',
  SKINS.heavy.skill === 'seismic_slam' && SKILLS.seismic_slam.cooldownMs === 22_000
);
check(
  'Scout -> EMP-Laserstrahl (20 s)',
  SKINS.scout.skill === 'emp_laser' && SKILLS.emp_laser.cooldownMs === 20_000
);
check(
  'jeder Skill hat Name, Icon und Beschreibung',
  Object.values(SKILLS).every(
    (skill) =>
      skill.label.length > 4 &&
      skill.icon.length > 0 &&
      skill.description.length > 25 &&
      skill.key === 'Q'
  )
);
check(
  'unbekannter Skin faellt auf den Ranger-Skill',
  skillForSkinId('unbekannt').id === 'tactical_air_strike' &&
    skillForSkinId(undefined).id === 'tactical_air_strike'
);
check('skillForPlayer liest das Schema-Feld', skillForPlayer({ skinId: 'heavy' }).id === 'seismic_slam');

// --- Werte der vier Angriffe --------------------------------------------
console.log('');
console.log('Werte');
check(
  'Luftschlag: 35 m, 4 m Radius, 30 DMG, 3 Raketen, 0,8 s Vorwarnung',
  SKILLS.tactical_air_strike.range === 35 &&
    SKILLS.tactical_air_strike.radius === 4 &&
    SKILLS.tactical_air_strike.damage === 30 &&
    SKILLS.tactical_air_strike.count === 3 &&
    SKILLS.tactical_air_strike.warningMs === 800
);
check(
  'Shuriken: 30 DMG, 3 Wurfsterne, schnelle Flugbahn, enger Faecher',
  SKILLS.neon_shuriken_fan.damage === 30 &&
    SKILLS.neon_shuriken_fan.count === 3 &&
    SKILLS.neon_shuriken_fan.projectileSpeed >= 70 &&
    SKILLS.neon_shuriken_fan.spreadRad < 0.25
);
check(
  'Bodenschlag: 8 m Radius, 55 DMG, 180 Strukturschaden',
  SKILLS.seismic_slam.radius === 8 &&
    SKILLS.seismic_slam.damage === 55 &&
    SKILLS.seismic_slam.structureDamage === 180
);
check(
  'EMP-Laser: 40 m, 50 DMG, Schildfaktor 2, 4 s Marker',
  SKILLS.emp_laser.range === 40 &&
    SKILLS.emp_laser.damage === 50 &&
    SKILLS.emp_laser.shieldMultiplier === 2 &&
    SKILLS.emp_laser.revealMs === 4000
);

// --- Abklingzeit ---------------------------------------------------------
console.log('');
console.log('Abklingzeit');
const now = Date.now();
const player = new Player();
player.skinId = 'cyber';

check('Schema-Felder existieren', 'characterSkillCooldownUntil' in player && 'characterSkillCooldownMs' in player);
check('frischer Spieler ist bereit', player.characterSkillCooldownUntil === 0);
player.characterSkillCooldownUntil = now + 5_000;
check('Restlaufzeit wird gelesen', cooldownRemaining(player, now) === 5_000);
check(
  'waehrend der Abklingzeit gesperrt',
  checkSkill(player, now, { playing: true }).ok === false &&
    checkSkill(player, now, { playing: true }).reason === 'cooldown'
);
check('nach Ablauf wieder bereit', checkSkill(player, now + 5_001, { playing: true }).ok === true);
check(
  'waehrend des Siegerpodests gesperrt',
  checkSkill({ skinId: 'ranger' }, now, { playing: false }).reason === 'ended'
);
check(
  'Toter darf nicht werfen',
  checkSkill({ skinId: 'ranger', alive: false }, now, { playing: true }).reason === 'dead'
);

// --- Ranger: Zielpunkt und Einschlaege -----------------------------------
console.log('');
console.log('Ranger: Luftschlag');
const clamped = aimTargetPoint(caster, { x: 90, z: 0 }, 35);
check('Zielpunkt wird auf 35 m geklemmt', near(clamped.x, 35, 1e-6) && near(clamped.z, 0, 1e-6), clamped.x);
const forwardPoint = aimTargetPoint(caster, null, 35);
check('ohne Ziel zeigt der Angriff nach vorn (-Z)', near(forwardPoint.x, 0, 1e-6) && near(forwardPoint.z, -35, 1e-6));

const skills = new CharacterSkillSystem();
const plan = skills.planAirStrike(caster, { x: 12, z: 0 }, now, () => 3.5);
check('Bodenhoehe landet im Zielpunkt', near(plan.point.y, 3.5), plan.point.y);
check('drei Einschlaege geplant', plan.impacts.length === 3);
check('erste Rakete nach 0,8 s', plan.impacts[0]!.at === now + 800);
check(
  'Einschlaege staffeln sich um 130 ms',
  plan.impacts[1]!.at === now + 930 && plan.impacts[2]!.at === now + 1_060
);
check(
  'je 30 DMG im 4-m-Radius',
  plan.impacts.every((impact) => impact.damage === 30 && impact.radius === 4)
);
check(
  'Einschlaege liegen im Zielgebiet',
  plan.impacts.every((impact) => Math.hypot(impact.x - plan.point.x, impact.z - plan.point.z) <= 1.2)
);
check('noch nichts faellig', skills.update(now + 700).length === 0);
check('nach 0,8 s faellt die erste', skills.update(now + 800).length === 1);
check('nach 1,1 s sind alle drei durch', skills.update(now + 1_200).length === 2);
check('Warteschlange leer', skills.pendingCount === 0);

// --- Cyber: Faecher ------------------------------------------------------
console.log('');
console.log('Cyber: Shuriken-Faecher');
const fan = fanDirections(0, 3, SKILLS.neon_shuriken_fan.spreadRad);
check('drei Wurfsterne', fan.length === 3);
check(
  'mittlerer Stern fliegt geradeaus',
  near(fan[1]!.x, 0, 1e-9) && near(fan[1]!.z, -1, 1e-9)
);
const yawOf = (dir: { x: number; z: number }): number => Math.atan2(-dir.x, -dir.z);
const spread = yawOf(fan[2]!) - yawOf(fan[0]!);
check('Faecher ist symmetrisch', near(spread, SKILLS.neon_shuriken_fan.spreadRad, 1e-6), spread);
check('alle Richtungen sind Einheitsvektoren', fan.every((dir) => near(Math.hypot(dir.x, dir.y, dir.z), 1, 1e-9)));

// --- Heavy: Radius und Strukturen ---------------------------------------
console.log('');
console.log('Heavy: Bodenschlag');
check('Wand nimmt vollen Strukturschaden', structureDamageFor(SKILLS.seismic_slam, 'wall') === 180);
check('Boden/Rampe nur die Haelfte', structureDamageFor(SKILLS.seismic_slam, 'floor') === 90);
check('Shuriken beschaedigen keine Struktur', structureDamageFor(SKILLS.neon_shuriken_fan, 'wall') === 0);

const players = [
  { id: 'p1', x: 0, y: 0, z: 0 },
  { id: 'p2', x: 3, y: 0, z: 0 },
  { id: 'p3', x: 7.9, y: 0, z: 0 },
  { id: 'p4', x: 12, y: 0, z: 0 },
];
const inSlam = filterSkillTargets(players, { x: 0, y: 0, z: 0 }, SKILLS.seismic_slam.radius, (target) => target.id !== 'p1');
check(
  'Radius 8 m trifft p2 und p3, nicht p4 und nicht den Werfer',
  inSlam.map((target) => target.id).join(',') === 'p2,p3',
  inSlam.map((target) => target.id).join(',')
);

// --- Scout: Laser und Schild --------------------------------------------
console.log('');
console.log('Scout: EMP-Laser');
check('ohne Schild voller Schaden', shieldAdjustedDamage(SKILLS.emp_laser, { shield: 0 }) === 50);
check('mit Schild doppelter Schaden', shieldAdjustedDamage(SKILLS.emp_laser, { shield: 60 }) === 100);
check(
  'andere Skills skalieren nicht',
  shieldAdjustedDamage(SKILLS.seismic_slam, { shield: 60 }) === 55
);
check('Laser beschaedigt Waende doppelt (100)', SKILLS.emp_laser.structureDamage === 100);

// --- Freundschutz --------------------------------------------------------
console.log('');
console.log('Freundschutz');
const friendly = filterSkillTargets(
  [
    { id: 'mate', x: 2, y: 0, z: 0 },
    { id: 'enemy', x: 3, y: 0, z: 0 },
  ],
  { x: 0, y: 0, z: 0 },
  8,
  (target) => target.id !== 'mate'
);
check('Teamkamerad wird herausgefiltert', friendly.length === 1 && friendly[0]!.id === 'enemy');
const allInside = filterSkillTargets(players, { x: 0, y: 0, z: 0 }, 8);
check('ohne Filter zaehlt der Radius', allInside.length === 3);

// --- Ergebnis ------------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Pruefungen bestanden.');
