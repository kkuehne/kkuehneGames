#!/usr/bin/env node
/** Einmaliger Patch: Smoke-Test mit festem Seed und Schuss aus dem Nordfeld. */
import { readFileSync, writeFileSync } from 'node:fs';

const path = 'scripts/smoke-test.mjs';
let text = readFileSync(path, 'utf8');
const crlf = text.includes('\r\n');
if (crlf) text = text.replace(/\r\n/g, '\n');

function replace(oldText, newText, label) {
  if (!text.includes(oldText)) throw new Error(`Nicht gefunden (${label})`);
  text = text.replace(oldText, newText);
}

replace(
  "const ROOM = 'arena';",
  [
    "const ROOM = 'arena';",
    '/**',
    ' * Fester Karten-Seed: der Server wuerfelt sonst pro Raum eine neue 120-m-Karte,',
    ' * und die Schusslinien unten haengen von der Deckung ab.',
    ' */',
    'const SMOKE_SEED = 20261220;',
  ].join('\n'),
  'Seed-Konstante'
);

replace(
  "{ name: 'Pruefer A', bots: 0, unlockAll: true }",
  "{ name: 'Pruefer A', bots: 0, unlockAll: true, seed: SMOKE_SEED }",
  'roomA'
);

replace(
  "{ name: 'BotPruefer', unlockAll: true }",
  "{ name: 'BotPruefer', unlockAll: true, seed: SMOKE_SEED }",
  'botRoom'
);

replace(
  [
    "  roomA.send('state', { x: 0, y: 0, z: 0, ry: 0 });",
    "  roomA.send('shoot', { x: 0, y: 1.15, z: 0, dx: 0, dy: 0, dz: -1 });",
  ].join('\n'),
  [
    '  // Aus dem freien Nordfeld schiessen: im Kern steht der Tunnel, dessen',
    '  // niedrige Waende eine Kugel auf Augenhoehe sofort abfangen wuerden.',
    "  roomA.send('state', { x: 0, y: 0, z: 24, ry: 0 });",
    "  roomA.send('shoot', { x: 0, y: 1.15, z: 24, dx: 0, dy: 0, dz: -1 });",
  ].join('\n'),
  'Pistolenschuss'
);

if (crlf) text = text.replace(/\n/g, '\r\n');
writeFileSync(path, text, 'utf8');
console.log('Smoke-Test gepatcht.');
