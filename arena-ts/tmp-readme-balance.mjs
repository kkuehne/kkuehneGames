#!/usr/bin/env node
/** README nachziehen: Waffentabelle + Texte (zeilenweise, robust gegen Sonderzeichen). */
import { readFileSync, writeFileSync } from 'node:fs';

const path = 'README.md';
let text = readFileSync(path, 'utf8');
const crlf = text.includes('\r\n');
if (crlf) text = text.replace(/\r\n/g, '\n');

function replaceLine(prefix, newLine) {
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line.startsWith(prefix));
  if (index < 0) throw new Error(`Zeile nicht gefunden: ${prefix}`);
  const old = lines[index];
  lines[index] = newLine;
  text = lines.join('\n');
  console.log(`Zeile ersetzt: ${old.slice(0, 40)}…`);
}

replaceLine(
  '| **Pistole**',
  '| **Pistole** | 1 | 13 | 240 ms | 55 | 12 | Notnagel: acht Treffer pro Abschuss, Abfall ab 14 m auf 65 % · 54 DPS |'
);
replaceLine(
  '| **Minigun**',
  '| **Minigun** | 5 | 9 | 55 ms | 80 | 200 | 450 ms Anlauf, Durchschlag durch eine Wand · 164 DPS |'
);
replaceLine(
  '| **Raketenwerfer**',
  '| **Raketenwerfer** | 6 | 125 + Splash | 1600 ms | 18 → 60 | 3 | Parabel + Zündung, ein Treffer tötet, 5,5 m Radius |'
);

// --- Absaetze -----------------------------------------------------------
const paragraphs = [
  [
    'schnelle Schüsse ohne Abfall. Die Pistole ist bewusst die schwächste Waffe im',
    'schnelle Schüsse ohne Abfall. Die Pistole ist der Notnagel: 13 Schaden, acht',
  ],
  [
    'Spiel (82 DPS), der Sniper tötet mit einem Treffer, ist ohne Zielfernrohr aber',
    'Treffer pro Abschuss (54 DPS). Der Sniper tötet mit einem Treffer, ist ohne',
  ],
  [
    'unbrauchbar gestreut.',
    'Zielfernrohr aber unbrauchbar gestreut.',
  ],
];

for (const [oldLine, newLine] of paragraphs) {
  if (!text.includes(oldLine)) throw new Error(`Absatz nicht gefunden: ${oldLine.slice(0, 40)}`);
  text = text.replace(oldLine, newLine);
}

// Durchschlag-Absatz: von Zeilenanfang bis zum Ende des Absatzes ersetzen
{
  const start = text.indexOf('**Durchschlag:**');
  const end = text.indexOf('Waffen (z. B. panzerbrechend) im Code und ist getestet.');
  if (start < 0 || end < 0) throw new Error('Durchschlag-Absatz nicht gefunden');
  const replacement = [
    '**Durchschlag:** Der Strahl *kann* hinter einem Bauteil weiterlaufen',
    '(`traceShot`, `PIERCE_RETENTION = 0,6`). Nur die **Minigun** nutzt das',
    '(`pierce = 1`, 60 % Restenergie) — sie ist die Waffe gegen Kisten und',
    'turtelnde Bots. Die anderen fünf stoppen an der ersten Wand, Schrot',
    'eingeschlossen, und schützen dahinter. Der Mechanismus bleibt für spätere',
    'Waffen (z. B. panzerbrechend) im Code und ist getestet.',
  ].join('\n');
  text = text.slice(0, start) + replacement + text.slice(end + 'Waffen (z. B. panzerbrechend) im Code und ist getestet.'.length);
  console.log('Durchschlag-Absatz ersetzt.');
}

{
  const oldLine = '- 100 HP, ein Treffer kostet 25 HP (vier Treffer eliminieren)';
  if (!text.includes(oldLine)) throw new Error('Regeln-Zeile nicht gefunden');
  text = text.replace(oldLine, '- 100 HP, ein Pistolentreffer kostet 13 HP (acht Treffer eliminieren)');
}

if (crlf) text = text.replace(/\n/g, '\r\n');
writeFileSync(path, text, 'utf8');
console.log('README nachgezogen.');
