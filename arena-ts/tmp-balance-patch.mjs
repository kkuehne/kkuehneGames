#!/usr/bin/env node
/**
 * Einmalig: Balance vom Branch backup/balance-buffs auf den aktuellen Stand
 * uebertragen (Pistole schwaecher, Minigun mit Durchschlag, Rakete staerker)
 * und die davon abhaengigen Zahlen in Smoke-Test und README nachziehen.
 */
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
  console.log(`${path} gepatcht (${edits.length} Stellen).`);
}

// --- Waffenwerte ----------------------------------------------------------
patch('shared/weapons/WeaponTypes.ts', [
  [
    [
      "    name: 'Pistole',",
      '    damage: 18,',
      '    fireRateMs: 220,',
      '    projectileSpeed: 55,',
      '    spread: 0.012,',
    ].join('\n'),
    [
      "    name: 'Pistole',",
      '    damage: 13,',
      '    fireRateMs: 240,',
      '    projectileSpeed: 55,',
      '    spread: 0.018,',
    ].join('\n'),
    'Pistole-Kopf',
  ],
  [
    [
      '    reloadTimeMs: 1200,',
      "    description: 'Ausgewogen: 18 Schaden, praezise, 12 Schuss',",
      '    gravityScale: 0.45,',
    ].join('\n'),
    [
      '    reloadTimeMs: 1400,',
      "    description: 'Notnagel: 13 Schaden, acht Treffer pro Abschuss',",
      '    gravityScale: 0.45,',
    ].join('\n'),
    'Pistole-Nachladen',
  ],
  [
    [
      '    damageFalloffStart: 16,',
      '    damageFalloffEnd: 34,',
      '    damageFalloffMin: 0.7,',
      '    spinUpMs: 0,',
      '    recoilKick: 1.1,',
    ].join('\n'),
    [
      '    damageFalloffStart: 14,',
      '    damageFalloffEnd: 30,',
      '    damageFalloffMin: 0.65,',
      '    spinUpMs: 0,',
      '    recoilKick: 1,',
    ].join('\n'),
    'Pistole-Abfall',
  ],
  [
    [
      '    damage: 7,',
      '    fireRateMs: 65,',
      '    projectileSpeed: 70,',
      '    spread: 0.055,',
      '    hipfireSpread: 0,',
      '    projectilesPerShot: 1,',
      '    magazineSize: 150,',
      '    pierce: 0,',
      '    reloadTimeMs: 3200,',
      "    description: 'Dauerfeuer: 450 ms Anlauf, dann 150 Schuss Trommelfeuer',",
    ].join('\n'),
    [
      '    damage: 9,',
      '    fireRateMs: 55,',
      '    projectileSpeed: 80,',
      '    spread: 0.04,',
      '    hipfireSpread: 0,',
      '    projectilesPerShot: 1,',
      '    magazineSize: 200,',
      '    pierce: 1,',
      '    reloadTimeMs: 3000,',
      "    description: 'Trommelfeuer: 18 Schuss/s mit Durchschlag, 450 ms Anlauf',",
    ].join('\n'),
    'Minigun',
  ],
  [
    [
      '    damageFalloffStart: 30,',
      '    damageFalloffEnd: 60,',
      '    damageFalloffMin: 0.55,',
      '    spinUpMs: 450,',
      '    recoilKick: 0.45,',
      '    moveSpeedMultiplier: 0.68,',
    ].join('\n'),
    [
      '    damageFalloffStart: 35,',
      '    damageFalloffEnd: 65,',
      '    damageFalloffMin: 0.6,',
      '    spinUpMs: 450,',
      '    recoilKick: 0.5,',
      '    moveSpeedMultiplier: 0.72,',
    ].join('\n'),
    'Minigun-Abfall',
  ],
  [
    [
      "    name: 'Raketenwerfer',",
      '    damage: 75,',
      '    fireRateMs: 1500,',
      '    projectileSpeed: 20,',
      '    spread: 0.01,',
    ].join('\n'),
    [
      "    name: 'Raketenwerfer',",
      '    damage: 125,',
      '    fireRateMs: 1600,',
      '    projectileSpeed: 20,',
      '    spread: 0.008,',
    ].join('\n'),
    'Rakete-Kopf',
  ],
  [
    [
      '    reloadTimeMs: 2600,',
      "    description: 'Startet langsam, zuendet durch, explodiert mit 4,5 m Radius',",
    ].join('\n'),
    [
      '    reloadTimeMs: 2800,',
      "    description: 'Ein Treffer toetet: 125 Schaden, Explosion mit 5,5 m Radius',",
    ].join('\n'),
    'Rakete-Nachladen',
  ],
  [
    '    explosionRadius: 4.5,',
    '    explosionRadius: 5.5,',
    'Rakete-Radius',
  ],
]);

// --- Smoke-Test: Pistole macht 13 Schaden, acht Treffer toeten -----------
patch('scripts/smoke-test.mjs', [
  [
    ' * getestet wird unveraendert dasselbe (18 Schaden, sechs Treffer, Respawn).',
    ' * getestet wird unveraendert dasselbe (13 Schaden, acht Treffer, Respawn).',
    'Kopfkommentar',
  ],
  [
    "  check('Pistole macht 18 Schaden', pistolShots[0]?.damage === 18, String(pistolShots[0]?.damage));",
    "  check('Pistole macht 13 Schaden', pistolShots[0]?.damage === 13, String(pistolShots[0]?.damage));",
    'Pistolenschaden',
  ],
  [
    '  const wallDeadline = Date.now() + 10000;',
    '  const wallDeadline = Date.now() + 14000;',
    'Wand-Deadline',
  ],
  [
    '  // 18 Schaden je Treffer; das Magazin laedt automatisch nach, deshalb',
    '  // 13 Schaden je Treffer; das Magazin laedt automatisch nach, deshalb',
    'Wand-Kommentar',
  ],
  [
    '  // --- Treffer mit 18 Schaden ---',
    '  // --- Treffer mit 13 Schaden ---',
    'Treffer-Kommentar',
  ],
  [
    "  console.log('-- Schuss zieht 18 Lebenspunkte --');",
    "  console.log('-- Schuss zieht 13 Lebenspunkte --');",
    'Treffer-Ausgabe',
  ],
  [
    "  check('Schaden betraegt 18', !hit.error && hit.hp === 82, String(hit.hp));",
    "  check('Schaden betraegt 13', !hit.error && hit.hp === 87, String(hit.hp));",
    'Treffer-HP',
  ],
  [
    "  await waitFor('HP 82 im Zustand', () => roomA.state.players.get(roomB.sessionId).hp === 82);",
    "  await waitFor('HP 87 im Zustand', () => roomA.state.players.get(roomB.sessionId).hp === 87);",
    'HP-Warten',
  ],
  [
    "  console.log('-- Sechs Treffer eliminieren --');",
    "  console.log('-- Acht Treffer eliminieren --');",
    'Eliminierungs-Ausgabe',
  ],
  [
    '  for (let shot = 0; shot < 5; shot += 1) {\n    await sleep(240);',
    '  for (let shot = 0; shot < 7; shot += 1) {\n    await sleep(260);',
    'Eliminierungs-Schleife',
  ],
  [
    "  check('0 HP nach sechs Treffern', deadPlayer.hp === 0, String(deadPlayer.hp));",
    "  check('0 HP nach acht Treffern', deadPlayer.hp === 0, String(deadPlayer.hp));",
    'Null-HP',
  ],
]);

// --- README --------------------------------------------------------------
patch('README.md', [
  [
    '| **Pistole** | 1 | 18 | 220 ms | 55 | 12 | leichter Fall, Abfall ab 16 m Â· 82 DPS |',
    '| **Pistole** | 1 | 13 | 240 ms | 55 | 12 | Notnagel: acht Treffer pro Abschuss, Abfall ab 14 m auf 65 % Â· 54 DPS |',
    'Pistole-Zeile',
  ],
  [
    '| **Minigun** | 5 | 7 | 65 ms | 70 | 150 | 450 ms Anlauf, Dauerfeuer Â· 108 DPS |',
    '| **Minigun** | 5 | 9 | 55 ms | 80 | 200 | 450 ms Anlauf, Durchschlag durch eine Wand Â· 164 DPS |',
    'Minigun-Zeile',
  ],
  [
    '| **Raketenwerfer** | 6 | 75 + Splash | 1500 ms | 20 â†’ 60 | 3 | Parabel + ZÃ¼ndung, Explosion mit 4,5 m Radius |',
    '| **Raketenwerfer** | 6 | 125 + Splash | 1600 ms | 18 â†’ 60 | 3 | Parabel + ZÃ¼ndung, ein Treffer tÃ¶tet, 5,5 m Radius |',
    'Rakete-Zeile',
  ],
  [
    'schnelle SchÃ¼sse ohne Abfall. Die Pistole ist bewusst die schwÃ¤chste Waffe im\nSpiel (82 DPS), der Sniper tÃ¶tet mit einem Treffer, ist ohne Zielfernrohr aber\nunbrauchbar gestreut.',
    'schnelle SchÃ¼sse ohne Abfall. Die Pistole ist der Notnagel: 13 Schaden, acht\nTreffer pro Abschuss (54 DPS). Der Sniper tÃ¶tet mit einem Treffer, ist ohne\nZielfernrohr aber unbrauchbar gestreut.',
    'Pistole-Text',
  ],
  [
    '**Durchschlag:** Der Strahl *kÃ¶nnte* hinter einem Bauteil weiterlaufen\n(`traceShot`, `PIERCE_RETENTION = 0,6`), aber **keine Waffe nutzt das mehr** â€“\n`pierce` steht bei allen sechs auf 0. Eine gebaute Wand stoppt also jede Kugel,\nSchrot eingeschlossen, und schÃ¼tzt dahinter. Der Mechanismus bleibt fÃ¼r spÃ¤tere\nWaffen (z. B. panzerbrechend) im Code und ist getestet.',
    '**Durchschlag:** Der Strahl *kann* hinter einem Bauteil weiterlaufen\n(`traceShot`, `PIERCE_RETENTION = 0,6`). Nur die **Minigun** nutzt das\n(`pierce = 1`, 60 % Restenergie) â€” sie ist die Waffe gegen Kisten und\nturtelnde Bots. Alle anderen fÃ¼nf stoppen an der ersten Wand, Schrot\neingeschlossen, und schÃ¼tzen dahinter.',
    'Durchschlag-Text',
  ],
  [
    '- 100 HP, ein Treffer kostet 25 HP (vier Treffer eliminieren)',
    '- 100 HP, ein Pistolentreffer kostet 13 HP (acht Treffer eliminieren)',
    'Regeln-Zeile',
  ],
]);
