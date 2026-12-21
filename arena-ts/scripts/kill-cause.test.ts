#!/usr/bin/env node
/**
 * Prueft die Todesursachen im Kill-Feed:
 *
 * - Fass-Kill mit Schuetze -> Name des Schuetzen
 * - Fass ohne bekannten Schuetzen -> "Explosiv-Fass"
 * - Fallschaden -> "Fallschaden"
 * - Selbstschuss mit Rakete -> "Eigene Explosion"
 * - in **keiner** Kombination steht "Unbekannt" oder ein leerer Name
 *
 * Der Kill-Feed zeigt genau diesen Text (`player-eliminated.byName`).
 *
 * Aufruf: pnpm test:killfeed
 */

import {
  KILL_CAUSES,
  eliminationDisplayName,
  killCauseLabel,
  type KillCause,
} from '../shared/combat/KillCause.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(
    `[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`
  );
  if (!condition) failures.push(label);
}

/** So baut der Server den Namen fuer `player-eliminated`. */
function feedName(
  cause: KillCause,
  shooterId: string,
  shooterName: string | null,
  victimId = 'opfer'
): string {
  return eliminationDisplayName({ cause, victimId, shooterId, shooterName });
}

console.log('Kill-Feed: echte Namen und klare Ursachen');
console.log('');

check('Fass-Kill mit Schuetze zeigt den Namen', feedName('barrel', 'p1', 'Anna') === 'Anna');
check('Raketen-Kill mit Schuetze zeigt den Namen', feedName('explosion', 'p1', 'Bert') === 'Bert');
check('Kugel-Kill mit Schuetze zeigt den Namen', feedName('weapon', 'p1', 'Carla') === 'Carla');

check(
  'Fass ohne bekannten Schuetzen zeigt die Ursache',
  feedName('barrel', '', null) === 'Explosiv-Fass',
  feedName('barrel', '', null)
);
check(
  'Fallschaden zeigt "Fallschaden"',
  feedName('fall', '', null) === 'Fallschaden',
  feedName('fall', '', null)
);
check(
  'Einsturz zeigt "Einsturz"',
  feedName('collapse', '', null) === 'Einsturz',
  feedName('collapse', '', null)
);
check(
  'Selbstschuss mit der Rakete zeigt "Eigene Explosion"',
  feedName('explosion', 'opfer', 'Opfer') === 'Eigene Explosion',
  feedName('explosion', 'opfer', 'Opfer')
);
check(
  'eigenes Fass zeigt "Eigene Explosion"',
  feedName('barrel', 'opfer', 'Opfer') === 'Eigene Explosion'
);

// Sweep: keine Kombination darf "Unbekannt" oder leer ergeben.
let clean = true;
const seen: string[] = [];
for (const cause of KILL_CAUSES) {
  for (const [shooterId, shooterName] of [
    ['', null],
    ['p1', 'Anna'],
    ['opfer', 'Opfer'],
    ['p1', ''],
  ] as const) {
    const name = feedName(cause, shooterId, shooterName);
    seen.push(`${cause}:${name}`);
    if (name.trim().length === 0 || name === 'Unbekannt') clean = false;
  }
}
check(
  'keine Kombination ergibt "Unbekannt" oder einen leeren Namen',
  clean,
  seen.join(' | ')
);

check(
  'jede Ursache hat einen Klartext',
  KILL_CAUSES.every((cause) => killCauseLabel(cause).trim().length > 0)
);

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Kill-Feed-Pruefungen bestanden.');
}
