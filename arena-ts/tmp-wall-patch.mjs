#!/usr/bin/env node
/** Einmalig: Wandbeschuss im Smoke-Test zeitbasiert (Magazin laedt nach). */
import { readFileSync, writeFileSync } from 'node:fs';

const path = 'scripts/smoke-test.mjs';
let text = readFileSync(path, 'utf8');
const crlf = text.includes('\r\n');
if (crlf) text = text.replace(/\r\n/g, '\n');

const oldBlock = [
  '  // So viele Schuesse, wie die Wand wirklich braucht (18 Schaden je Treffer)',
  '  const shotsNeeded = Math.ceil((wallPiece?.maxHp ?? 300) / 18) + 1;',
  '  for (let shot = 0; shot < shotsNeeded; shot += 1) {',
  '    await sleep(240);',
  "    roomA.send('state', { x: 0, y: 0, z: 0, ry: 0 });",
  "    roomA.send('shoot', { x: 0, y: 1.15, z: 0, dx: 0, dy: 0, dz: -1 });",
  '  }',
].join('\n');

const newBlock = [
  '  // 18 Schaden je Treffer; das Magazin laedt automatisch nach, deshalb',
  '  // zeitbasiert schiessen, bis die Wand faellt (hoechstens 10 s).',
  '  const wallDeadline = Date.now() + 10000;',
  '  while (findWall(roomA.state) && Date.now() < wallDeadline) {',
  '    const shooter = roomA.state.players.get(roomA.sessionId);',
  "    if (shooter && shooter.ammo === 0) roomA.send('reload', {});",
  '',
  '    await sleep(260);',
  "    roomA.send('state', { x: 0, y: 0, z: 0, ry: 0 });",
  "    roomA.send('shoot', { x: 0, y: 1.15, z: 0, dx: 0, dy: 0, dz: -1 });",
  '  }',
].join('\n');

if (!text.includes(oldBlock)) throw new Error('Wandbeschuss-Block nicht gefunden');
text = text.replace(oldBlock, newBlock);

if (crlf) text = text.replace(/\n/g, '\r\n');
writeFileSync(path, text, 'utf8');
console.log('Wandbeschuss gepatcht.');
