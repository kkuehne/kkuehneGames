#!/usr/bin/env node
/**
 * Einmalig: Bot-Phase im Smoke-Test prueft die Punkteregel an einer echten
 * Eliminierung, statt den Testclient neben einen Bot zu stellen (dort stirbt
 * er im Kugelhagel, bevor der Sniper-Schuss faellt).
 */
import { readFileSync, writeFileSync } from 'node:fs';

const path = 'scripts/smoke-test.mjs';
let text = readFileSync(path, 'utf8');
const crlf = text.includes('\r\n');
if (crlf) text = text.replace(/\r\n/g, '\n');

const startMarker = '  // Einen Bot erlegen:';
const endMarker = '  botRoom.leave(true);';

const start = text.indexOf(startMarker);
const end = text.indexOf(endMarker, start);
if (start < 0 || end < 0) throw new Error('Bot-Phase nicht gefunden');

const block = [
  '  // Auf der grossen Karte kaempfen die Bots auch gegeneinander - genau das',
  '  // prueft die Punkteregel an einer echten Eliminierung, ohne dass der',
  '  // Testclient im Kugelhagel neben einem Bot stehen muss.',
  '  const scoresBefore = new Map(',
  '    [...botRoom.state.players.values()].map((player) => [player.id, player.score])',
  '  );',
  '  const eliminations = [];',
  "  botRoom.onMessage('player-eliminated', (message) => eliminations.push(message));",
  '',
  '  await waitFor(() => eliminations.length > 0, 15000).catch(() => null);',
  '',
  '  const kill = eliminations[0];',
  "  check('es gibt eine Eliminierung', Boolean(kill),",
  "    kill ? `${kill.name} durch ${kill.byName}` : 'keine Meldung');",
  '',
  '  const victim = kill ? botRoom.state.players.get(kill.id) : null;',
  "  check('Eliminierter liegt bei 0 HP',",
  "    Boolean(victim) && victim.hp === 0,",
  "    victim ? `${victim.hp} HP / alive=${victim.alive}` : 'kein Opfer');",
  '',
  '  const killerScore = kill ? botRoom.state.players.get(kill.byId)?.score : undefined;',
  "  check('Abschuss gibt genau einen Punkt',",
  '    kill !== undefined && killerScore === (scoresBefore.get(kill.byId) ?? 0) + 1,',
  "    kill ? `${kill.byName}: ${scoresBefore.get(kill.byId) ?? 0} -> ${killerScore}` : 'keine Meldung');",
  "  check('kein Punkt fuer Eigenbeschuss', kill !== undefined && kill.byId !== kill.id);",
  '',
  '  await waitFor(() => Boolean(victim) && victim.alive === true, 6000).catch(() => null);',
  "  check('Bot lebt nach drei Sekunden wieder',",
  '    Boolean(victim) && victim.alive === true && victim.hp === 100,',
  "    victim ? `${victim.hp} HP / alive=${victim.alive}` : 'kein Opfer');",
  '',
].join('\n');

text = text.slice(0, start) + block + text.slice(end);

// Wachhund: die Bot-Phase darf jetzt bis zu 15 s auf eine Eliminierung warten
text = text.replace('}, 75000);', '}, 100000);');
text = text.replace('(75 s)', '(100 s)');

if (crlf) text = text.replace(/\n/g, '\r\n');
writeFileSync(path, text, 'utf8');
console.log('Bot-Phase umgebaut.');
