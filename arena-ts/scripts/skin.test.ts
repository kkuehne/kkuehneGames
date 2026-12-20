#!/usr/bin/env node
/**
 * Prueft die Charakter-Auswahl (Skin, Akzentfarbe, Rucksack).
 * Reine Datenpruefung, kein Server, kein Browser.
 *
 * Aufruf: pnpm test:skin
 */

import {
  ACCENT_COLORS,
  ACCENT_COLOR_IDS,
  BACKPACK_IDS,
  BACKPACKS,
  DEFAULT_SKIN_CONFIG,
  SKINS,
  SKIN_IDS,
  isAccentColorId,
  isBackpackId,
  isSkinId,
  normalizeSkinConfig,
  skinForBotName,
} from '../shared/customization/SkinConfig.ts';
import { Player } from '../shared/schema/GameState.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

console.log('Charakter-Skins');
console.log('');

// --- Umfang ------------------------------------------------------------
check('vier Skins', SKIN_IDS.length === 4, SKIN_IDS.join(', '));
check(
  'die geforderten Skins existieren',
  ['ranger', 'cyber', 'heavy', 'scout'].every((id) => isSkinId(id)),
  SKIN_IDS.join(', ')
);
check('sechs Akzentfarben', ACCENT_COLOR_IDS.length === 6, ACCENT_COLOR_IDS.join(', '));
check('vier Rucksaecke', BACKPACK_IDS.length === 4, BACKPACK_IDS.join(', '));
check(
  'die vier Rucksaecke sind fest waehlbar',
  ['ammo_pack', 'builder_pack', 'medic_pack', 'glider_pack'].every((id) => isBackpackId(id)),
  BACKPACK_IDS.join(', ')
);

// --- Tabelle vollstaendig und plausibel --------------------------------
for (const id of SKIN_IDS) {
  const skin = SKINS[id];
  check(`Skin ${id}: Name und Rolle`, skin.name.length > 2 && skin.role.length > 2, skin.role);
  check(
    `Skin ${id}: Palette gesetzt`,
    [skin.palette.primary, skin.palette.secondary, skin.palette.trim, skin.palette.metal].every(
      (color) => Number.isInteger(color) && color >= 0 && color <= 0xffffff
    )
  );
  check(
    `Skin ${id}: Masse positiv`,
    skin.build.torsoWidth > 0.2 &&
      skin.build.torsoDepth > 0.1 &&
      skin.build.limbWidth > 0.5 &&
      skin.build.shoulderScale > 0.5 &&
      skin.build.headScale > 0.5,
    JSON.stringify(skin.build)
  );
  check(
    `Skin ${id}: Helmform bekannt`,
    ['band', 'slit', 'goggles', 'visor'].includes(skin.visor) &&
      ['plate', 'fin', 'pauldron', 'pad'].includes(skin.shoulders),
    `${skin.visor}/${skin.shoulders}`
  );
}

// Heavy ist der breiteste, Cyber der schlankste Charakter
check(
  'Heavy ist der breiteste Torso',
  SKINS.heavy.build.torsoWidth > SKINS.ranger.build.torsoWidth &&
    SKINS.heavy.build.torsoWidth > SKINS.cyber.build.torsoWidth
);
check(
  'Cyber ist schlanker als Scout',
  SKINS.cyber.build.limbWidth < SKINS.scout.build.limbWidth
);

// --- Akzentfarben ------------------------------------------------------
for (const id of ACCENT_COLOR_IDS) {
  const accent = ACCENT_COLORS[id];
  check(
    `Akzent ${id}: Hex passt zu CSS`,
    accent.css.toLowerCase() === `#${accent.hex.toString(16).padStart(6, '0')}`,
    `${accent.css} / ${accent.hex.toString(16)}`
  );
}
check('Akzent "yellow" ist gelb', ACCENT_COLORS.yellow.hex === 0xffd24a);

// --- Rucksaecke --------------------------------------------------------
check(
  'Rucksack-Beschreibungen',
  BACKPACK_IDS.every(
    (id) =>
      BACKPACKS[id].name.length > 2 &&
      BACKPACKS[id].hint.length > 2 &&
      BACKPACKS[id].passive.length > 2
  ),
  BACKPACK_IDS.join(', ')
);

// --- Normalisierung ----------------------------------------------------
check('unbekannter Skin faellt zurueck', normalizeSkinConfig({ skinId: 'drache' }).skinId === 'ranger');
check(
  'fehlende Felder werden einzeln ersetzt',
  JSON.stringify(
    normalizeSkinConfig({ skinId: 'cyber', accentColor: 'quatsch', backpackId: 'glider_pack' })
  ) === JSON.stringify({ skinId: 'cyber', accentColor: 'cyan', backpackId: 'glider_pack' })
);
check('null ergibt Standard', JSON.stringify(normalizeSkinConfig(null)) === JSON.stringify(DEFAULT_SKIN_CONFIG));
check('Kurzschreibweise skin/accent/pack', normalizeSkinConfig({ skin: 'heavy', accent: 'lime' }).skinId === 'heavy');
check('isSkinId lehnt Zahlen ab', !isSkinId(3) && !isAccentColorId(null) && !isBackpackId({}));

// --- Bots --------------------------------------------------------------
check(
  'Rusher wird heavy',
  skinForBotName('[BOT] Rusher').skinId === 'heavy',
  skinForBotName('[BOT] Rusher').skinId
);
check(
  'Architekt wird scout mit gelbem Akzent',
  skinForBotName('[BOT] Architekt').skinId === 'scout' &&
    skinForBotName('[BOT] Architekt').accentColor === 'yellow',
  JSON.stringify(skinForBotName('[BOT] Architekt'))
);
check(
  'Schraeubchen wird cyber',
  skinForBotName('[BOT] Schräubchen').skinId === 'cyber',
  skinForBotName('[BOT] Schräubchen').skinId
);
check(
  'unbekannter Bot bekommt den Standard',
  JSON.stringify(skinForBotName('[BOT] Niemand')) === JSON.stringify(DEFAULT_SKIN_CONFIG)
);

// --- Schema ------------------------------------------------------------
const player = new Player();
check(
  'Schema traegt Skin, Akzent und Rucksack',
  typeof player.skinId === 'string' &&
    typeof player.accentColor === 'string' &&
    typeof player.backpackId === 'string',
  `${player.skinId}/${player.accentColor}/${player.backpackId}`
);
check(
  'Schema-Vorgaben sind gueltig',
  isSkinId(player.skinId) && isAccentColorId(player.accentColor) && isBackpackId(player.backpackId)
);

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('Alle Pruefungen bestanden.');
