#!/usr/bin/env node
/**
 * Einmaliges Patch-Skript fuer README.md (UTF-8-sicher, prueft jeden Treffer).
 * Wird nach dem Lauf nicht mehr gebraucht.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const path = 'README.md';
let text = readFileSync(path, 'utf8');

// Zeilenenden vereinheitlichen (die Datei ist CRLF) und am Ende zuruecksetzen
const crlf = text.includes('\r\n');
if (crlf) text = text.replace(/\r\n/g, '\n');

function replace(oldText, newText, label) {
  if (!text.includes(oldText)) throw new Error(`Nicht gefunden (${label}): ${oldText.slice(0, 60)}`);
  text = text.replace(oldText, newText);
}

// --- 1. Abschnitt Arena-Map komplett ersetzen -----------------------------
const section = [
  '## Karte: 120 × 120 m aus einem Seed',
  '',
  'Die gespielte Arena ist **120 × 120 m** groß und wird bei jeder Runde neu',
  'gewürfelt. Ein `mapSeed` (uint32) läuft durch einen **Mulberry32**-Generator;',
  'derselbe Seed liefert auf Server und Client **exakt dieselbe** Karte. Beide',
  'bauen ihre Rapier-Welt mit derselben Funktion (`buildMapPhysics` +',
  '`buildMapChests`), deshalb können die statischen Collider nicht auseinanderlaufen.',
  '`pnpm test:world` vergleicht beide Welten über 169 Raycasts und prüft den',
  'Determinismus (gleicher Seed = gleiche Karte, anderer Seed = andere Karte).',
  '',
  '```',
  'generateArenaMap(seed)          shared/map/MapGenerator.ts',
  '├── SeededRandom                Mulberry32 + fork(salt) je Sektor',
  '├── buildCore                   Wachturm, Tunnel, zwei Brücken, zwei Plattformen',
  '├── 8 Aussensektoren (3 × 3 à 40 m)',
  '│   ├── bunker | tunnel | bridge | watchpost     je zweimal, gedreht (0/90/180/270)',
  '│   └── 2–3 Deckungsgruppen     Felsen, Bäume, Container, Kisten, Fässer',
  '└── placeSpawns                 12 Spieler- und 6 Bot-Startpunkte',
  '```',
  '',
  '| Bauwerk | Aufbau |',
  '| --- | --- |',
  '| **Zentraler Wachturm** | Deck auf 5 m (14 × 14), Spitze auf 8 m (6 × 6), goldene Truhe oben. Vier diagonale Rampen (33°) führen vom Boden hinauf, zwei weitere vom Deck zur Spitze. |',
  '| **Tunnel-Durchgang (Kern)** | Durchgang in X-Richtung unter dem Deck: zwei niedrige Wände, vier Pfeiler, warme Lampen, versteckte Truhe. |',
  '| **Zwei erhöhte Brücken** | Deck auf 5 m von der Turmkante (x = ±7) auf die Seitenplattformen (x = 14…21) — Sniper im Osten, Minigun im Westen. |',
  '| **Bunker-Haus** | 8 × 8 m, drei Wände plus Türwand, begehbares Dach auf 3,2 m mit Rampe, Truhe innen. |',
  '| **Tunnel-Durchgang (Sektor)** | 16 m lang, 6 m breit, Dach auf 3 m — unten durchlaufen, über zwei Rampen oben drüber. |',
  '| **Erhöhte Brücke (Sektor)** | Deck auf 4,2 m mit Geländer, Stützen und Rampen an beiden Enden; oben liegt eine Waffe. |',
  '| **Wachposten** | 6 × 6 m Plattform auf 6,2 m, Geländer an drei Seiten, eine Rampe (38°). |',
  '',
  '**Deckung und Deko** stehen als `MapProp` in der Karte: Felsen (1,1–2,1 m hoch),',
  'Baumgruppen (4,2–6,4 m), Büsche (reine Deko, keine Kollision), Container',
  '(5,2 × 2,6 × 2,5 m), Holzkisten (2,2 × 2 × 2,2 m, begehbar) und Fassreihen. Der',
  'Client zeichnet sie als `THREE.InstancedMesh` — ein Draw-Call je Bauart.',
  '',
  '**Laufwege** sind Teil der Karte (`lanes`): ein 8 m breiter Randring (dort liegen',
  'die Startpunkte) und vier 5 m breite Trennstreifen bei x/z = ±24. Dort steht',
  '**kein** Prop; `pnpm test:world` tastet jede Mittellinie im NavGrid ab und',
  'schlägt fehl, sobald ein Weg blockiert ist.',
  '',
  '**Startpunkte und Truhen** sind exakt definiert und werden mitgeliefert:',
  '12 Spieler- und 6 Bot-Spawnpunkte im äußeren Ring (55–56 m vom Zentrum, ganze',
  'Meter, mindestens 3,2 m von jedem Prop entfernt) sowie sechs Truhen — die',
  'goldene auf der Turmspitze, je eine pro Bunker und pro Tunnel. Dazu kommen fünf',
  'feste Waffen-Spawns: Sniper, Minigun, Rakete, und je eine Waffe auf den beiden',
  'Sektor-Brücken.',
  '',
  'Alle Rampen liegen zwischen 25° und 38° und sind damit unter dem',
  '`maxSlopeClimbAngle` von 50° begehbar.',
  '',
  '### Alt-Arena als Werkzeugkarte',
  '',
  '`shared/map/ArenaLayout.ts` bleibt als **feste** 56-m-Arena erhalten — mit',
  '`buildArenaPhysics`/`buildChestPhysics`, `ARENA_SPAWN_POINTS` und den alten',
  'Decks. Im Spiel wird sie nicht mehr benutzt, sondern von den Rechentests',
  '(`pnpm test:map`, `pnpm test:arena-nav`, `pnpm test:pathing`). Das NavGrid kann',
  'beides: `new NavGrid()` = Alt-Arena (28 × 28 Zellen),',
  '`new NavGrid(WORLD.halfSize)` = gespielte Karte (60 × 60 Zellen).',
  '',
  '## Karten-Seed und Runden',
  '',
  'Der Server ist die einzige Quelle des Seeds: `GameState.mapSeed` (dazu `round`',
  'und `roundEndsAt`) steht im Schema, alle Clients lesen ihn dort.',
  '',
  '| Auslöser | Was passiert |',
  '| --- | --- |',
  '| Raumstart | neuer `mapSeed`, Karte + Collider + NavGrid + Truhen, Bots auf `map.botSpawns` |',
  '| Runde vorbei (`ROUND.lengthMs`, 4 min) | neuer Seed, neue Karte, Punkte zurück, Bauteile weg, alle an neue Startpunkte |',
  '| Nachricht `new-round` | dasselbe sofort (jede Person im Raum darf das) |',
  '| Join-Option `seed` | fester Seed statt Zufall (`?seed=12345` im Client) |',
  '',
  'Beim Wechsel wird die Rapier-Welt **neu gebaut**: alte Collider und',
  'Figurenkapseln verschwinden mit ihr, die Bots werfen Kapsel und Sensorik weg',
  '(`BotManager.resetWorld()`), das NavGrid entsteht aus der neuen Karte, der',
  '`LootManager` setzt Truhen und Waffen-Spawns neu. Clients erkennen den Wechsel',
  'am `mapSeed` und bauen Welt, Physik, Minimap und Entity-Caches ebenfalls neu',
  'auf — auch wenn sie das Ereignis `round-started` nicht mitbekommen haben.',
  '',
  '### Minimap',
  '',
  'Unten rechts sitzt eine runde Minimap (172 px): Bauwerksumrisse und Laufwege',
  'aus der Karte (einmal je Karte in ein Offscreen-Canvas gebacken), geschlossene',
  'Truhen als goldene Punkte, Mitspieler in 48 m Umkreis (Bots als rote Dreiecke,',
  'Menschen als Punkte), die eigene Position mit Blickkegel und aktive',
  '**Schuss-Pings** (aufsteigende Ringe, Explosionen dicker) für 1,4 s. Norden ist',
  'oben — nur der Kegel dreht sich. Darunter steht die Runde mit Restzeit.',
  '',
].join('\n');

{
  const start = text.indexOf('## Arena-Map');
  const end = text.indexOf('## Steuerung');
  if (start < 0 || end < 0) throw new Error('Abschnitt Arena-Map nicht gefunden');
  text = text.slice(0, start) + section + text.slice(end);
}

// --- 2. Aufbau-Baum -------------------------------------------------------
replace(
  '│   ├── map/ArenaLayout.ts      die Arena: Turm, Bruecken, Tunnel, Kisten, Truhen',
  [
    '│   ├── map/MapGenerator.ts     seed-basierte 120-m-Karte: Bauwerke, Deckung, Spawns',
    '│   ├── map/MapTemplates.ts     Bausteine, Props, Laufwege, MapDraft',
    '│   ├── map/ArenaLayout.ts      Alt-Arena (Werkzeugkarte) fuer Tests',
  ].join('\n'),
  'Baum shared'
);

replace(
  '│       ├── world/ArenaBuilder.ts   Meshes der Arena aus dem Layout',
  [
    '│       ├── map/WorldRenderer.ts   Meshes der Karte, InstancedMesh fuer Deckung',
    '│       ├── map/Minimap.ts         runde Minimap: Umrisse, Blips, Schuss-Pings',
    '│       ├── world/ArenaBuilder.ts   Alt-Name, reicht an WorldRenderer weiter',
  ].join('\n'),
  'Baum client'
);

replace(
  '└── scripts/smoke-test.mjs      automatischer Test mit zwei echten Clients',
  [
    '├── scripts/smoke-test.mjs      automatischer Test mit zwei echten Clients',
    '├── scripts/world.test.ts       Generator, Spawns, Truhen, Laufwege, Collider',
    '└── scripts/map-round.smoke.mjs Rundenwechsel am echten Server',
  ].join('\n'),
  'Baum scripts'
);

// --- 3. Klassentabelle ---------------------------------------------------
replace(
  '| `ArenaLayout` | Turm, Brücken, Tunnel, Kisten, Truhen – eine Liste, aus der **beide** Seiten bauen | Three.js, Rapier |',
  [
    '| `ArenaLayout` | Alt-Arena: Turm, Brücken, Tunnel, Kisten, Truhen (Werkzeugkarte) | Three.js, Rapier |',
    '| `generateArenaMap` | würfelt aus einem Seed Bauwerke, Deckung, Spawns und Truhen der 120-m-Karte | Three.js, Rapier |',
    '| `WorldRenderer` | Meshes der Karte, bündelt Deckung und Deko in `InstancedMesh` | Netzwerk |',
    '| `Minimap` | runde Karte im HUD: Umrisse, Blickkegel, Blips, Schuss-Pings | Spielregeln |',
  ].join('\n'),
  'Klassen'
);

replace(
  '| `ArenaBuilder` | Meshes der Arena aus dem Layout, Welt-UVs, Sonnenlicht, Tunnellampen | Netzwerk |',
  '| `ArenaBuilder` | Alt-Name für `WorldRenderer` (bleibt für bestehende Importe) | Netzwerk |',
  'ArenaBuilder-Zeile'
);

// --- 4. Steuerung --------------------------------------------------------
replace(
  '| **Shift** | Zielfernrohr (Sniper) bzw. Vorwärmen (Minigun) |',
  [
    '| **Shift** | Sprint – 1,45× Tempo, solange man läuft |',
    '| **F** | Zielfernrohr (Sniper) bzw. Vorwärmen (Minigun) |',
  ].join('\n'),
  'Steuerung Shift'
);

replace(
  '| **Waffen** | WASD · Leertaste · 1–6 · R · V · B · Rechtsklick Schnellbau, dazu bei Sniper „Shift Zielfernrohr" und bei Minigun „Shift Vorwärmen" |',
  '| **Waffen** | WASD · Shift Sprint · Leertaste · 1–6 · R · V · B · Rechtsklick Schnellbau, dazu bei Sniper „F Zielfernrohr" und bei Minigun „F Vorwärmen" |',
  'Aktionsleiste'
);

replace(
  '- **Zielfernrohr:** Shift mit dem Scharfschützen zieht das FOV auf 28°, blendet',
  '- **Zielfernrohr:** F mit dem Scharfschützen zieht das FOV auf 28°, blendet',
  'Zielfernrohr'
);

// --- 5. NavGrid-Raster ---------------------------------------------------
replace(
  '- Raster: 28 x 28 Zellen je 2 m (Arena 56 m), drei Ebenen. Begehbar ist nur, wo\n  es wirklich eine Flaeche gibt: der Boden ueberall, das Deck auf Turm,\n  Bruecken und Seitenplattformen, die Spitze oben. Unter einer Bruecke bleibt\n  der Boden frei - ein Bot laeuft dort weiter, statt auf die Bruecke zu springen.',
  [
    '- Raster: 60 x 60 Zellen je 2 m (Karte 120 m) mit einer Ebene je Deckhoehe',
    '  (Boden, Tunneldaecher 3 m, Bunkerdach 3,2 m, Bruecken 4,2 m, Turmdeck 5 m,',
    '  Wachposten 6,2 m, Spitze 8 m). Begehbar ist nur, wo es wirklich eine Flaeche',
    '  gibt; unter einer Bruecke bleibt der Boden frei - ein Bot laeuft dort weiter,',
    '  statt auf die Bruecke zu springen.',
  ].join('\n'),
  'NavGrid-Raster'
);

// --- 6. Tests -----------------------------------------------------------
replace(
  'pnpm test:map       # 123 Pruefungen: Symmetrie, Startpunkte, Truhen auf Grund,',
  [
    'pnpm test:world     # 47 Pruefungen: Determinismus, 120-m-Mass, Bauwerke, Spawns,',
    '                    #                   Truhen, Laufwege, Rampe + A*, Server = Client',
    'pnpm test:map       # 123 Pruefungen: Symmetrie, Startpunkte, Truhen auf Grund,',
  ].join('\n'),
  'Testen world'
);

replace(
  'pnpm test:nav       # drei Bots, 20 s: Strecke, Stillstand, Arena-Grenze',
  [
    'pnpm test:nav       # drei Bots, 20 s: Strecke, Stillstand, Arena-Grenze',
    'pnpm test:round     # Karten-Seed, Truhen, Rundenwechsel (neuer Seed, neue Spawns)',
  ].join('\n'),
  'Testen round'
);

// --- 7. Konstanten ------------------------------------------------------
replace(
  '| `ARENA` | halbe Kantenlänge, Gitter |',
  [
    '| `ARENA` | halbe Kantenlänge, Gitter (Alt-Arena, Werkzeugkarte) |',
    '| `WORLD` | gespielte Karte: halbe Kantenlänge 60, Sektor 40, NavGrid 2 m |',
    '| `ROUND` | Rundendauer (4 min) und damit der Takt der neuen Karten |',
  ].join('\n'),
  'Konstanten'
);

// --- 8. Ideen -----------------------------------------------------------
replace(
  '- Level-Dateien statt einer festen Arena in `ArenaLayout`',
  '- Handgebaute Karten zusätzlich zum Generator (derselbe `ArenaMap`-Typ)',
  'Ideen'
);

// --- 9. Hinweise --------------------------------------------------------
replace(
  '- Three.js liegt im Client-Bundle (ca. 650 kB), es braucht kein CDN und kein Internet.',
  [
    '- Three.js liegt im Client-Bundle, es braucht kein CDN und kein Internet.',
    '- Die große Karte kostet wenig: Bauwerke und Deckung laufen über',
    '  `InstancedMesh` (ein Draw-Call je Bauart), die Minimap backt ihre Umrisse',
    '  einmal je Karte in ein Offscreen-Canvas.',
  ].join('\n'),
  'Hinweise'
);

if (crlf) text = text.replace(/\n/g, '\r\n');
writeFileSync(path, text, 'utf8');
console.log('README aktualisiert.');
