#!/usr/bin/env node
/** Einmalig: Bauteil-HP in Smoke-Test und README nachziehen. */
import { readFileSync, writeFileSync } from 'node:fs';

function patch(path, edits) {
  let text = readFileSync(path, 'utf8');
  const crlf = text.includes('\r\n');
  if (crlf) text = text.replace(/\r\n/g, '\n');

  for (const [oldText, newText, label] of edits) {
    if (!text.includes(oldText)) throw new Error(`${path}: nicht gefunden (${label})`);
    text = text.replace(oldText, newText);
  }

  if (crlf) text = text.replace(/\n/g, '\r\n');
  writeFileSync(path, text, 'utf8');
}

patch('scripts/smoke-test.mjs', [
  [
    "check('Wand hat 100 HP', wallPiece?.hp === 100 && wallPiece?.maxHp === 100,",
    "check('Wand hat 300 HP', wallPiece?.hp === 300 && wallPiece?.maxHp === 300,",
    'Wand-HP',
  ],
  [
    "check('Boden hat 80 HP', floorPiece?.hp === 80 && floorPiece?.maxHp === 80,",
    "check('Boden hat 240 HP', floorPiece?.hp === 240 && floorPiece?.maxHp === 240,",
    'Boden-HP',
  ],
  [
    '  for (let shot = 0; shot < 6; shot += 1) {',
    [
      '  // So viele Schuesse, wie die Wand wirklich braucht (18 Schaden je Treffer)',
      '  const shotsNeeded = Math.ceil((wallPiece?.maxHp ?? 300) / 18) + 1;',
      '  for (let shot = 0; shot < shotsNeeded; shot += 1) {',
    ].join('\n'),
    'Schussanzahl',
  ],
  [
    "  await waitFor('Wand verschwindet nach sechs Treffern', () => !findWall(roomA.state), 4000);\n  check('Wand ist nach 100 Schaden zerstoert', !findWall(roomA.state));",
    "  await waitFor('Wand verschwindet nach genug Treffern', () => !findWall(roomA.state), 6000);\n  check('Wand ist nach genug Schaden zerstoert', !findWall(roomA.state));",
    'Wand zerstoert',
  ],
]);

patch('README.md', [
  [
    '| **Wand** | 100 | 4 × 4, 0,3 dick, blockiert Bewegung |',
    '| **Wand** | 300 | 4 × 4, 0,3 dick, blockiert Bewegung |',
    'Wand-Tabelle',
  ],
  [
    '| **Boden** | 80 | 4 × 4, begehbar |',
    '| **Boden** | 240 | 4 × 4, begehbar |',
    'Boden-Tabelle',
  ],
  [
    '| **Rampe** | 100 | 45°-Schräge über ein Feld, begehbar |',
    [
      '| **Rampe** | 300 | 45°-Schräge über ein Feld, begehbar |',
      '',
      'Die Haltbarkeit ist gegen die Waffen im Spiel gerechnet: Blaster 120 DPS,',
      'Schrotflinte 144 pro Salve, Pistole 82 DPS. Eine Wand hält damit 2,5 s',
      'Blasterfeuer, drei Schrot-Salven oder 17 Pistolentreffer aus - ein einzelner',
      'Treffer reißt keine Deckung mehr ein. Raketen löschen Bauteile im Radius',
      'weiterhin sofort (Druckwelle, siehe oben).',
    ].join('\n'),
    'Rampe-Tabelle',
  ],
  [
    'Treffern (4 × 25 Schaden) sowie der Nachweis, dass der Boden daneben stehen bleibt.',
    'Treffern (18 Schaden, Haltbarkeit aus der Bauteil-Config) sowie der Nachweis, dass\nder Boden daneben stehen bleibt.',
    'Testbeschreibung',
  ],
]);

console.log('Bauteil-HP nachgezogen.');
