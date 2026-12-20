#!/usr/bin/env node
/**
 * Prueft die vier Rucksaecke, den Fallschaden und die Team-Faehigkeiten.
 * Reine Daten- und Rechenpruefung: kein Server, kein Browser, kein Rapier.
 *
 * Aufruf: pnpm test:backpack
 */

import {
  BACKPACKS,
  BACKPACK_IDS,
  PACK_DROP,
  ammoPickupAmount,
  backpackDefinition,
  buildHpMultiplier,
  buildIntervalMs,
  hasActiveAbility,
  lootHealAmount,
  normalizeBackpackId,
} from '../shared/customization/BackpackConfig.ts';
import {
  FALL_DAMAGE,
  canOpenGlider,
  fallDamageFor,
  resolveFallLanding,
  safeFallHeightFor,
  teamHasGliderCarrier,
} from '../shared/customization/FallDamage.ts';
import { Player, TeamPack } from '../shared/schema/GameState.ts';
import { CharacterMotor } from '../server/src/rooms/CharacterMotor.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

console.log('Rucksaecke, Munition und Fallschaden');
console.log('');

// --- Tabelle ------------------------------------------------------------
check('vier feste Rucksaecke', BACKPACK_IDS.length === 4, BACKPACK_IDS.join(', '));
check(
  'alle geforderten IDs vorhanden',
  ['ammo_pack', 'builder_pack', 'medic_pack', 'glider_pack'].every((id) =>
    (BACKPACK_IDS as readonly string[]).includes(id)
  )
);
check(
  'Namen, Hinweise und Passivtexte gesetzt',
  BACKPACK_IDS.every(
    (id) =>
      BACKPACKS[id].name.length > 3 &&
      BACKPACKS[id].hint.length > 10 &&
      BACKPACKS[id].passive.length > 5
  )
);
check('unbekannter Rucksack faellt auf den Standard', normalizeBackpackId('jetpack') === 'ammo_pack');
check('gueltiger Rucksack bleibt erhalten', normalizeBackpackId('medic_pack') === 'medic_pack');

// --- Passive Werte -------------------------------------------------------
check(
  'Munitions-Rucksack: 175 % Magazin und volle Kisten',
  BACKPACKS.ammo_pack.maxAmmoMultiplier === 1.75 &&
    BACKPACKS.ammo_pack.ammoPickupMultiplier === 1
);
check(
  'Bau-Rucksack: +30 % HP, +2 m Reichweite, 35 % Munition',
  BACKPACKS.builder_pack.structureHpMultiplier === 1.3 &&
    BACKPACKS.builder_pack.buildReachBonus === 2 &&
    BACKPACKS.builder_pack.ammoPickupMultiplier === 0.35
);
check(
  'Sani-Rucksack: +40 % Loot-Heilung und Selbstheilung',
  BACKPACKS.medic_pack.healMultiplier === 1.4 &&
    BACKPACKS.medic_pack.selfHeal?.hpPerSecond === 3 &&
    BACKPACKS.medic_pack.selfHeal?.cap === 50 &&
    BACKPACKS.medic_pack.selfHeal?.delayMs === 6000
);
check(
  'Paragleiter: hasGlider und 35 % Munition',
  BACKPACKS.glider_pack.hasGlider === true &&
    BACKPACKS.glider_pack.ammoPickupMultiplier === 0.35
);

// --- Munition ------------------------------------------------------------
check('Munitionskiste: 8 Schuss fuer den Munitions-Rucksack', ammoPickupAmount('ammo_pack', 8) === 8);
check(
  'Munitionskiste: 35 % fuer alle anderen (8 -> 3)',
  ammoPickupAmount('builder_pack', 8) === 3 &&
    ammoPickupAmount('medic_pack', 8) === 3 &&
    ammoPickupAmount('glider_pack', 8) === 3
);
check(
  'Munitionspaket: +50 % Magazin je Waffe',
  PACK_DROP.ammoFraction === 0.5 && PACK_DROP.lifetimeMs === 30_000
);
check('Munitionspaket: nur ein aktives Paket je Spieler', PACK_DROP.maxActivePerPlayer === 1);

// --- Loot-Heilung --------------------------------------------------------
check('HealthLoot: 40 HP, Sani 56', lootHealAmount('ranger', 40) === 40 && lootHealAmount('medic_pack', 40) === 56);
check(
  'ShieldLoot: 50 Schild, Sani 70',
  lootHealAmount('ammo_pack', 50) === 50 && lootHealAmount('medic_pack', 50) === 70
);

// --- Bau ----------------------------------------------------------------
check(
  'Bauteil-HP: normal 1.0, Bau-Rucksack 1.3, Buff +0.3',
  buildHpMultiplier('ammo_pack') === 1 &&
    buildHpMultiplier('builder_pack') === 1.3 &&
    buildHpMultiplier('builder_pack', true) === 1.6
);
check(
  'Bau-Takt: 180 ms, mit Buff rund 99 ms',
  buildIntervalMs(false) === 180 && buildIntervalMs(true) === 99
);

// --- Abklingzeiten ------------------------------------------------------
check(
  'Munitions- und Baupaket: 22 s',
  BACKPACKS.ammo_pack.ability.cooldownMs === 22_000 &&
    BACKPACKS.builder_pack.ability.cooldownMs === 22_000
);
check(
  'Sani: 25 s Team-Heilung, 14 s Selbstimpuls',
  BACKPACKS.medic_pack.ability.cooldownMs === 25_000 &&
    BACKPACKS.medic_pack.ability.fallbackCooldownMs === 14_000
);
check(
  'Paragleiter: keine aktive Faehigkeit',
  hasActiveAbility('glider_pack') === false &&
    hasActiveAbility('ammo_pack') === true &&
    hasActiveAbility('builder_pack') === true &&
    hasActiveAbility('medic_pack') === true
);

// --- Fallschaden --------------------------------------------------------
check('sichere Fallhoehe: 6,5 m', safeFallHeightFor(false) === 6.5);
check('Team-Gleiter: 11 m sichere Fallhoehe', safeFallHeightFor(true) === 11);
check('Sturz unter der sicheren Hoehe kostet nichts', fallDamageFor(6.4) === 0);
check('Sturz genau auf der Grenze kostet nichts', fallDamageFor(6.5) === 0);
check('10 m Sturz (3,5 m zu tief): 42 Schaden', fallDamageFor(10) === 42, fallDamageFor(10));
check(
  'Team-Gleiter halbiert den Rest: 20 m -> 54 statt 162',
  fallDamageFor(20) === 162 && fallDamageFor(20, true) === 54,
  `${fallDamageFor(20)} / ${fallDamageFor(20, true)}`
);
check(
  'Gleitschirm verhindert Fallschaden',
  resolveFallLanding({ fallDistance: 40, gliderUsed: true }).damage === 0
);
check(
  'Sprungpad-Flug verhindert Fallschaden',
  resolveFallLanding({ fallDistance: 60, jumpPadFlight: true }).damage === 0
);
check(
  'Landung im Wasser verhindert Fallschaden',
  resolveFallLanding({ fallDistance: 30, landedInWater: true }).exempt === 'water'
);
check(
  'im Fall gebaute Bodenplatte verhindert Fallschaden',
  resolveFallLanding({ fallDistance: 25, floorBuiltBelow: true }).exempt === 'built_floor'
);
check(
  'Ausnahmen werden in der richtigen Reihenfolge geprueft',
  resolveFallLanding({ fallDistance: 30, gliderUsed: true, landedInWater: true }).exempt === 'glider'
);

// --- Team-Gleiter -------------------------------------------------------
const team = [
  { id: 'a', team: 'blue', alive: true, backpackId: 'glider_pack' },
  { id: 'b', team: 'blue', alive: true, backpackId: 'ammo_pack' },
  { id: 'c', team: 'red', alive: true, backpackId: 'glider_pack' },
  { id: 'd', team: 'blue', alive: false, backpackId: 'glider_pack' },
];
check('Teamkamerad mit Gleiter bufft das Team', teamHasGliderCarrier(team, 'blue', 'b') === true);
check(
  'der Traeger selbst zaehlt nicht als Team-Bonus',
  teamHasGliderCarrier(team, 'blue', 'a') === false
);
check(
  'andere lebende Gleiter-Traeger zaehlen',
  teamHasGliderCarrier(team, 'blue', 'x') === true && teamHasGliderCarrier(team, 'red', 'x') === true
);

// Eigene, saubere Gruppe: nur der Fragesteller traegt einen Gleiter
const solo = [{ id: 'solo', team: 'blue', alive: true, backpackId: 'glider_pack' }];
check('ohne zweites Teammitglied kein Bonus', teamHasGliderCarrier(solo, 'blue', 'solo') === false);
check('FFA (kein Team) bekommt keinen Bonus', teamHasGliderCarrier(solo, 'none') === false);
check(
  'ein toter Gleiter-Traeger zaehlt nicht',
  teamHasGliderCarrier(
    [
      { id: 'tot', team: 'blue', alive: false, backpackId: 'glider_pack' },
      { id: 'ich', team: 'blue', alive: true, backpackId: 'ammo_pack' },
    ],
    'blue',
    'ich'
  ) === false
);

// --- Gleitschirm-Regel --------------------------------------------------
const now = 1_000_000;
check(
  'Gleiter oeffnet erst ab 3,5 m Fall',
  canOpenGlider({ backpackId: 'glider_pack', airborne: true, fallDistance: 3.4, rearmAt: 0, now }) ===
    false &&
    canOpenGlider({ backpackId: 'glider_pack', airborne: true, fallDistance: 3.6, rearmAt: 0, now }) ===
      true
);
check(
  'kein Gleiter mit anderem Rucksack',
  canOpenGlider({ backpackId: 'ammo_pack', airborne: true, fallDistance: 10, rearmAt: 0, now }) === false
);
check(
  '3 s Wiederbereitschaft nach der Landung',
  canOpenGlider({
    backpackId: 'glider_pack',
    airborne: true,
    fallDistance: 10,
    rearmAt: now + FALL_DAMAGE.gliderRearmMs,
    now,
  }) === false
);

// --- Server-Motor (peakFallY) ------------------------------------------
const motor = new CharacterMotor(10);
motor.update(10, now); // steht
motor.update(9.4, now + 50); // faellt los -> peak = 10
motor.update(7.0, now + 100);
motor.update(3.2, now + 150);
const landing = motor.update(3.2, now + 200);
check('Motor erkennt die Landung', landing !== null);
check('Motor misst die Fallstrecke ab dem hoechsten Punkt', landing?.fallDistance === 6.8, landing?.fallDistance);
check(
  'Motor meldet keine Ausnahme',
  landing?.gliderUsed === false &&
    landing?.jumpPadFlight === false &&
    landing?.floorBuiltBelow === false
);

const glideMotor = new CharacterMotor(12);
glideMotor.update(11.2, now);
glideMotor.setGliding(true);
glideMotor.update(8, now + 100);
const glideLanding = glideMotor.update(8, now + 150);
check('Motor merkt sich den Gleitschirm-Einsatz', glideLanding?.gliderUsed === true);

const padMotor = new CharacterMotor(4);
padMotor.markJumpPad(now, 3000);
padMotor.update(3, now + 100);
const padLanding = padMotor.update(3, now + 200);
check('Motor merkt sich den Sprungpad-Flug', padLanding?.jumpPadFlight === true);

const floorMotor = new CharacterMotor(9);
floorMotor.update(8.2, now);
floorMotor.markFloorBuilt();
const floorLanding = floorMotor.update(8.2, now + 100);
check('Motor merkt sich die gebaute Bodenplatte', floorLanding?.floorBuiltBelow === true);

// --- Schema -------------------------------------------------------------
const player = new Player();
check(
  'Schema traegt Rucksack-Faehigkeit, Gleiter und Bau-Buff',
  typeof player.abilityCooldownEndsAt === 'number' &&
    typeof player.abilityCooldownMs === 'number' &&
    typeof player.isGliding === 'boolean' &&
    typeof player.buildBuffEndsAt === 'number'
);
const pack = new TeamPack();
check(
  'Schema fuer Team-Pakete ist vollstaendig',
  typeof pack.id === 'string' && typeof pack.kind === 'string' && typeof pack.expiresAt === 'number'
);

// --- Namen --------------------------------------------------------------
check(
  'Rucksack-Namen sind die geforderten Rollen',
  backpackDefinition('ammo_pack').name.includes('Munition') &&
    backpackDefinition('builder_pack').name.includes('Bau') &&
    backpackDefinition('medic_pack').name.includes('Sani') &&
    backpackDefinition('glider_pack').name.includes('Paragleiter')
);

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('Alle Pruefungen bestanden.');
