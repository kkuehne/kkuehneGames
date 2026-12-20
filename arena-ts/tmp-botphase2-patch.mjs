#!/usr/bin/env node
/**
 * Einmalig: Bot-Phase schiesst mit dem Sniper aus 18 m (ausserhalb der
 * Bot-Reichweite auf "leicht") und ueberspringt Versuche, solange der
 * Testclient tot ist.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const path = 'scripts/smoke-test.mjs';
let text = readFileSync(path, 'utf8');
const crlf = text.includes('\r\n');
if (crlf) text = text.replace(/\r\n/g, '\n');

const startMarker = '  // Auf der grossen Karte kaempfen die Bots auch gegeneinander';
const endMarker = '  botRoom.leave(true);';

const start = text.indexOf(startMarker);
const end = text.indexOf(endMarker, start);
if (start < 0 || end < 0) throw new Error('Bot-Phase nicht gefunden');

const block = [
  '  // Einen Bot erlegen: Sniper-Schuss aus 18 m. Auf "leicht" schiessen Bots nur',
  '  // bis 14 m weit - der Testclient steht ausserhalb ihrer Reichweite, der',
  '  // Sniper trifft mit Scope trotzdem. Ist der Client gerade tot, wird der',
  '  // Versuch uebersprungen: tote Spieler duerfen nicht schiessen.',
  '  const scoresBefore = new Map(',
  '    [...botRoom.state.players.values()].map((player) => [player.id, player.score])',
  '  );',
  '  const myScoreBefore = scoresBefore.get(botRoom.sessionId) ?? 0;',
  '  const eliminations = [];',
  "  botRoom.onMessage('player-eliminated', (message) => eliminations.push(message));",
  '',
  "  botRoom.send('switch-weapon', { weaponId: 'sniper' });",
  '  await sleep(300);',
  '',
  '  const myKill = () => eliminations.some((message) => message.byId === botRoom.sessionId);',
  '',
  '  for (let attempt = 0; attempt < 12 && !myKill(); attempt += 1) {',
  '    const me = botRoom.state.players.get(botRoom.sessionId);',
  '    if (!me || !me.alive) {',
  '      await sleep(700);',
  '      continue;',
  '    }',
  '',
  '    const bots = [...botRoom.state.players.values()].filter((player) => player.isBot && player.alive);',
  '    const target = bots[attempt % Math.max(1, bots.length)];',
  '    if (!target) {',
  '      await sleep(300);',
  '      continue;',
  '    }',
  '',
  '    // 18 m vor dem Bot aufstellen und mit Scope schiessen',
  "    botRoom.send('state', { x: target.x, y: 0, z: target.z + 18, ry: 0 });",
  '    await sleep(90);',
  '    botRoom.send(\'shoot\', {',
  '      x: target.x,',
  '      y: 1.15,',
  '      z: target.z + 18,',
  '      dx: 0,',
  '      dy: 0,',
  '      dz: -1,',
  '      zoom: true,',
  '    });',
  '    await sleep(650);',
  '  }',
  '',
  '  const meAfter = botRoom.state.players.get(botRoom.sessionId);',
  '  const kill = eliminations.find((message) => message.byId === botRoom.sessionId);',
  '  const victim = kill ? botRoom.state.players.get(kill.id) : null;',
  '',
  "  check('eigener Abschuss wird gemeldet', Boolean(kill), kill ? `${kill.name}` : 'keine Meldung');",
  "  check('Abschuss gibt genau einen Punkt',",
  '    meAfter.score === myScoreBefore + 1,',
  '    `${myScoreBefore} -> ${meAfter.score}`);',
  "  check('Eliminierter Bot liegt bei 0 HP',",
  '    Boolean(victim) && victim.alive === false && victim.hp === 0,',
  "    victim ? `${victim.hp} HP / alive=${victim.alive}` : 'kein Opfer');",
  '',
  "  await waitFor('Bot wird wiederbelebt', () => Boolean(victim) && victim.alive === true, 6000).catch(",
  '    () => null',
  '  );',
  "  check('Bot lebt nach drei Sekunden wieder',",
  '    Boolean(victim) && victim.alive === true && victim.hp === 100,',
  "    victim ? `${victim.hp} HP / alive=${victim.alive}` : 'kein Opfer');",
  '',
].join('\n');

text = text.slice(0, start) + block + text.slice(end);

if (crlf) text = text.replace(/\n/g, '\r\n');
writeFileSync(path, text, 'utf8');
console.log('Bot-Phase: Sniper aus 18 m.');
