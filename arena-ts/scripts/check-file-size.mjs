#!/usr/bin/env node
// Anti-Monolith-Check — Regel 2 aus AGENTS.md.
//
//   pnpm lint:size          prüft alle .ts/.tsx in shared/, server/src/, client/src/
//   pnpm lint:size:update   friert den aktuellen Bestand über 400 Zeilen neu ein
//
// Eine Datei über 400 Zeilen ist nur erlaubt, wenn sie in scripts/file-size-baseline.json
// steht (Altlast mit Bestandsschutz) und dort nicht überschritten wird. Altlasten dürfen
// schrumpfen, aber nicht wachsen.

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = 400;
const SCOPES = ['shared', 'server/src', 'client/src'];
const BASELINE = join(ROOT, 'scripts', 'file-size-baseline.json');
const UPDATE = process.argv.includes('--update');

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'coverage']);

function countLines(file) {
  const text = readFileSync(file, 'utf8');
  if (text.length === 0) return 0;
  const lines = text.split(/\r\n|\n|\r/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

function isGenerated(file) {
  const head = readFileSync(file, 'utf8').slice(0, 400);
  return /@generated|do not edit|auto-generated/i.test(head);
}

const files = SCOPES.flatMap((scope) => walk(join(ROOT, scope)))
  .filter((file) => statSync(file).isFile())
  .map((file) => ({
    path: relative(ROOT, file).split('\\').join('/'),
    lines: countLines(file),
    generated: isGenerated(file),
  }));

const oversized = files.filter((f) => f.lines > LIMIT && !f.generated);

let baseline = {};
try {
  baseline = JSON.parse(readFileSync(BASELINE, 'utf8')).files ?? {};
} catch {
  baseline = {};
}

if (UPDATE) {
  const next = {};
  for (const file of oversized.sort((a, b) => b.lines - a.lines)) next[file.path] = file.lines;
  writeFileSync(
    BASELINE,
    `${JSON.stringify({ limit: LIMIT, updated: new Date().toISOString().slice(0, 10), files: next }, null, 2)}\n`,
    'utf8',
  );
  console.log(`Bestand eingefroren: ${Object.keys(next).length} Datei(en) über ${LIMIT} Zeilen.`);
  process.exit(0);
}

const violations = [];
const freed = [];
const frozen = [];

for (const file of oversized) {
  const was = baseline[file.path];
  if (was === undefined) {
    violations.push(`${file.path}: ${file.lines} Zeilen — neu über ${LIMIT}, keine Ausnahme (auslagern)`);
  } else if (file.lines > was) {
    violations.push(`${file.path}: ${was} → ${file.lines} Zeilen — Altlast ist gewachsen (zuerst auslagern)`);
  } else {
    frozen.push(`${file.path}: ${file.lines} Zeilen (Bestandsschutz ${was})`);
  }
}

for (const [path, was] of Object.entries(baseline)) {
  const now = files.find((f) => f.path === path);
  if (!now || now.lines <= LIMIT) freed.push(`${path}: ${was} → ${now ? now.lines : 0} Zeilen, wieder unter der Grenze`);
}

const largest = files.filter((f) => !f.generated).sort((a, b) => b.lines - a.lines)[0];
console.log(`Geprüft: ${files.length} Dateien in ${SCOPES.join(', ')} · Grenze ${LIMIT} Zeilen`);
if (largest) console.log(`Größte Datei: ${largest.path} (${largest.lines} Zeilen)`);
if (frozen.length) {
  console.log(`\nBestandsschutz (nicht wachsen lassen):`);
  for (const line of frozen) console.log(`  · ${line}`);
}
if (freed.length) {
  console.log(`\nErledigt — bitte \`pnpm lint:size:update\` laufen lassen:`);
  for (const line of freed) console.log(`  · ${line}`);
}

if (violations.length) {
  console.error(`\nVERSTOSS gegen AGENTS.md §2 (${violations.length}):`);
  for (const line of violations) console.error(`  ✗ ${line}`);
  process.exit(1);
}

console.log(`\nOK — keine Datei über ${LIMIT} Zeilen ohne Bestandsschutz.`);
