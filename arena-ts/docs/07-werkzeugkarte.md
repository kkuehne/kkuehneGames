# Werkzeugkarte: 120 x 120 m aus einem Seed

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [06-welt.md](06-welt.md) · weiter: [08-runden.md](08-runden.md)

Die kleine Testkarte mit Wachturm, Bunkern, Bruecken und Wachposten - Grundlage vieler Tests.

## Werkzeugkarte: 120 × 120 m aus einem Seed

Die gespielte Arena ist **120 × 120 m** groß und wird bei jeder Runde neu
gewürfelt. Ein `mapSeed` (uint32) läuft durch einen **Mulberry32**-Generator;
derselbe Seed liefert auf Server und Client **exakt dieselbe** Karte. Beide
bauen ihre Rapier-Welt mit derselben Funktion (`buildMapPhysics` +
`buildMapChests`), deshalb können die statischen Collider nicht auseinanderlaufen.
`pnpm test:world` vergleicht beide Welten über 169 Raycasts und prüft den
Determinismus (gleicher Seed = gleiche Karte, anderer Seed = andere Karte).

```
generateArenaMap(seed)          shared/map/MapGenerator.ts
├── SeededRandom                Mulberry32 + fork(salt) je Sektor
├── buildCore                   Wachturm, Tunnel, zwei Brücken, zwei Plattformen
├── 8 Aussensektoren (3 × 3 à 40 m)
│   ├── bunker | tunnel | bridge | watchpost     je zweimal, gedreht (0/90/180/270)
│   └── 2–3 Deckungsgruppen     Felsen, Bäume, Container, Kisten, Fässer
└── placeSpawns                 12 Spieler- und 6 Bot-Startpunkte
```

| Bauwerk | Aufbau |
| --- | --- |
| **Zentraler Wachturm** | Deck auf 5 m (14 × 14), Spitze auf 8 m (6 × 6), goldene Truhe oben. Vier diagonale Rampen (33°) führen vom Boden hinauf, zwei weitere vom Deck zur Spitze. |
| **Tunnel-Durchgang (Kern)** | Durchgang in X-Richtung unter dem Deck: zwei niedrige Wände, vier Pfeiler, warme Lampen, versteckte Truhe. |
| **Zwei erhöhte Brücken** | Deck auf 5 m von der Turmkante (x = ±7) auf die Seitenplattformen (x = 14…21) — Sniper im Osten, Minigun im Westen. |
| **Bunker-Haus** | 8 × 8 m, drei Wände plus Türwand, begehbares Dach auf 3,2 m mit Rampe, Truhe innen. |
| **Tunnel-Durchgang (Sektor)** | 16 m lang, 6 m breit, Dach auf 3 m — unten durchlaufen, über zwei Rampen oben drüber. |
| **Erhöhte Brücke (Sektor)** | Deck auf 4,2 m mit Geländer, Stützen und Rampen an beiden Enden; oben liegt eine Waffe. |
| **Wachposten** | 6 × 6 m Plattform auf 6,2 m, Geländer an drei Seiten, eine Rampe (38°). |

**Deckung und Deko** stehen als `MapProp` in der Karte: Felsen (1,1–2,1 m hoch),
Baumgruppen (4,2–6,4 m), Büsche (reine Deko, keine Kollision), Container
(5,2 × 2,6 × 2,5 m), Holzkisten (2,2 × 2 × 2,2 m, begehbar) und Fassreihen. Der
Client zeichnet sie als `THREE.InstancedMesh` — ein Draw-Call je Bauart.

**Laufwege** sind Teil der Karte (`lanes`): ein 8 m breiter Randring (dort liegen
die Startpunkte) und vier 5 m breite Trennstreifen bei x/z = ±24. Dort steht
**kein** Prop; `pnpm test:world` tastet jede Mittellinie im NavGrid ab und
schlägt fehl, sobald ein Weg blockiert ist.

**Startpunkte und Truhen** sind exakt definiert und werden mitgeliefert:
12 Spieler- und 6 Bot-Spawnpunkte im äußeren Ring (55–56 m vom Zentrum, ganze
Meter, mindestens 3,2 m von jedem Prop entfernt) sowie sechs Truhen — die
goldene auf der Turmspitze, je eine pro Bunker und pro Tunnel. Dazu kommen
Waffen-Anker fuer freie Flaechen; welche Waffe aus einer Truhe faellt, wird
beim Oeffnen zufaellig und gewichtet gewuerfelt.

Alle Rampen liegen zwischen 25° und 38° und sind damit unter dem
`maxSlopeClimbAngle` von 50° begehbar.

### Landschaft: Hügel, Senken und Felsrücken

Der flache Boden ist ersetzt. `shared/terrain/TerrainGenerator.ts` baut aus dem
`mapSeed` eine **Höhenkarte mit 65 × 65 Stützpunkten** (Zellweite 1,875 m) über
die ganze Karte:

```
TerrainGenerator(seed)                 shared/terrain/TerrainGenerator.ts
├── Value-Noise, 4 Oktaven, smoothstep  sanfte Hügel (bis +2,3 m) und Senken (bis −1,4 m)
├── tanh-Gain                           volle Amplitude ohne harte Plateaus
├── Randfade (6–11 m zur Kante)         Startring und Kartenkante bleiben flach
└── addRockRidges()                     kurze Felsrücken mit Kanten über 45°

TerrainGenerator.fromMap(map)
├── flattenMap(map)                     Plateaus unter Bauwerken, Truhen, Spawns
│                                       und Laufwegen (flattenArea / flattenRect)
└── addRockRidges()                     erst danach - so bleibt die Kante stehen
```

`getHeightAt(x, z)` interpoliert **bilinear** zwischen den Stützpunkten und ist
die eine Wahrheit für Client-Mesh, Rapier-Heightfield, Bau-System und
Bot-Navigation. `flattenArea(x, z, radius, falloff)` zieht einen Bereich auf 0
(die Standhöhe, mit der der Kartengenerator rechnet) und blendet über `falloff`
Meter weich in die Landschaft zurück.

| Bereich | Warum eingeebnet |
| --- | --- |
| Bauwerk-Boxen (Turm, Brücken, Bunker, Rampen) | kein Fundament im Hang, Rampenfüße auf 0 |
| Laufwege | sandige Pfade, garantiert begehbar |
| Startpunkte und Bot-Spawns | niemand startet im Gefälle |
| Truhen und Waffen-Anker | stehen exakt auf ihrer Höhe |

Deckung und Deko (Felsen, Kisten, Container) werden dagegen **auf die
Geländehöhe gesetzt** (`prop.y + getHeightAt`), damit nichts schwebt oder
versinkt.

### Vegetation

`shared/terrain/FoliageGenerator.ts` würfelt aus dem Seed **Bäume, Palmen,
Felsen und Grasbüschel** (fläche skaliert: rund 1.250 Bäume, 360 Palmen,
930 Felsen und 6.100 Grasbüschel auf 480 m). Geprüft wird gegen Bauwerke,
Deckung, Truhen, Startpunkte, Decks und die Laufwege (mit Puffer, damit kein
Stamm eine Zelle sperrt); Bäume meiden zu steile Hänge, **Palmen stehen nur am
Strand** (0,7 bis 4,2 m über dem Wasser). Die Liste ist auf Server und Client
identisch:

- **Client** (`client/src/graphics/FoliageBuilder.ts`): je Art ein
  `THREE.InstancedMesh` — Stamm plus zwei Kronen, Palmen mit sechs flachen
  Wedeln, Felsen als Dodekaeder, Gras als kleine Kegel (ohne Schatten, ohne
  Collider).
- **Beide Seiten** (`addFoliageColliders`): Bäume und Palmen bekommen einen
  **Zylinder-Collider** für den Stamm, große Felsen eine Box. Kleine Steine und
  Gras bleiben Deko.

### Schachbrett-Klippen und leuchtende Rasenkanten

Das Gelaende faerbt nicht mehr nur nach Hoehe, sondern auch nach Neigung
(`client/src/world/TerrainRenderer.ts`):

- **Klippen** (Steigung über 1,05) bekommen ein **Schachbrett** aus hellem Fels
  und dunkler Erde (4-m-Felder). So sieht jede Felswand stilisiert aus, statt
  als glatte graue Flaeche.
- **Rasenkanten** direkt auf der Klippenkrone leuchten hellgruen
  (`BIOME.grassEdge`). Sie markieren begehbare Plateaus und Kanten von weitem.
- Sand, Gras, Fels und Schnee liegen weiter exakt auf den Hoehen aus
  `OPEN_WORLD` - Farbe und Form koennen nicht auseinander laufen.

### Alt-Arena als Werkzeugkarte

`shared/map/ArenaLayout.ts` bleibt als **feste** 56-m-Arena erhalten — mit
`buildArenaPhysics`/`buildChestPhysics`, `ARENA_SPAWN_POINTS` und den alten
Decks. Im Spiel wird sie nicht mehr benutzt, sondern von den Rechentests
(`pnpm test:map`, `pnpm test:arena-nav`, `pnpm test:pathing`). Das NavGrid kann
beides: `new NavGrid()` = Alt-Arena (28 × 28 Zellen),
`new NavGrid(WORLD.halfSize)` = gespielte Karte (60 × 60 Zellen).
