# Plan: Navigation und Bau-Blueprints

Stand: 2026-12-19 · **Umgesetzt in diesem Lauf** (NavGrid, A*, Wegpunkt-Follower,
Bau-Blueprints, Tests). Der Plan unten bleibt als Grundlage stehen; die Abweichungen
stehen im Abschnitt „Was anders umgesetzt wurde“.

## Nachtrag 2026-12-20: KI-Upgrade auf der neuen Arena-Map

Die Punkte aus "Offene Punkte" sind erledigt:

- **2-m-Raster mit Ebenen** statt 1 m: `NavGrid` hat jetzt Boden, Deck (4,4 m) und
  Turmspitze (7,4 m). Begehbare Flaechen kommen aus `ARENA_NAV_DECKS`, Rampen aus
  `ARENA_NAV_RAMPS` als Kanten zwischen den Ebenen. Der Tunnel-Durchgang bleibt
  offen, weil feste Hindernisse ueber die Zellmitte geprueft werden (dickere
  Sperren fuer duenne, gebaute Waende bewusst ueberlappend).
- **Dynamische Waende** blockieren ihre Ebene (Deck-Wand sperrt nicht den Boden)
  und nutzen eine Referenzzaehlung, damit eine zerstoerte Wand keine Zelle
  freigibt, die noch von einer anderen gehalten wird. Gebaute Boeden und Rampen
  aktualisieren das Raster ebenfalls.
- **Anti-Feststecken im BotBrain** (nicht mehr im Controller): 450 ms ohne
  Bewegung mit Pfad -> Pfad verwerfen, einmal springen, neu rechnen.
- **TURTLE_BOX** ersetzt DEFENSIVE_BOX: unter 45 HP vier Waende plus Dach im
  220-ms-Takt.
- **ARCHITEKT_FORTRESS** ersetzt HIGHGROUND_RAMP: drei Stuetzwande, Rampe, Tor
  auf y > 2, dann Plattform und drei Bruestungen. Am Arena-Rand wird die Basis
  nach innen geklemmt und die Rampe gedreht.
- Neue Tests: `pnpm test:arena-nav` (Tunnel, Rampe, Bruecke) und
  `pnpm test:blueprint` mit schrittweiser Konstruktion ueber das echte
  `BuildingSystem` inklusive Tor.
## Was anders umgesetzt wurde

| Plan | Umsetzung | Warum |
| --- | --- | --- |
| Zellen 2 m, 28 × 28 | **1 m, 56 × 56** | 0,3 m dicke Waende ergeben im 2-m-Raster eine 4 m breite Sperre; mit 1 m bleibt der Umweg nah an der Wand. 3136 Zellen sind fuer A* unkritisch. |
| Ziel blockiert → Nachbarzelle | `nearestFreeCell()` sucht in Ringen (max. 4) | Gleiches Verhalten, aber auch fuer den Startpunkt nutzbar (Bot steht in einer verdickten Zelle). |
| `path` im Intent | Umgesetzt, zusaetzlich Cache (1,5 s) und 300 ms Sperre nach erfolgloser Suche | Ohne Sperre wuerde ein unerreichbares Ziel jeden Tick A* ausloesen. |
| Bei `horizontalRatio < 0.45` neu rechnen | Controller zaehlt 3 Ticks, verwirft den Pfad und springt einmal | Ein Sprung loest kleine Kanten (Kisten), der Neuaufbau uebernimmt den Rest. |
| DEFENSIVE_BOX ab HP < 45 | Ausloeser bleibt bei HP < 50 bzw. Treffer (bestehender Zustandsautomat) | Kein Grund, die Schwelle zu verschieben - Tests und Balancing haengen daran. |
| Bau ueber `requestBuild` | Signatur traegt jetzt den Bauteil-Typ (`type` zuerst) | Vorher konnte der Bot nur Waende bauen, Blueprints brauchen Boden/Rampe. |

## Was der Architekt baut

`createHighgroundRamp()` liefert zwei Schritte: Rampe eine Zelle in Gegnerrichtung
(hohe Kante zeigt vom Bot weg) und eine Deckungswand eine Ebene hoeher, zwei Zellen
weiter. Die Rampe allein reicht nicht - ohne Wand steht der Bot oben frei.

## Offene Punkte nach diesem Lauf

- Bots bauen im Kampf nur, wenn sie Schaden nehmen; ein Blueprint fuer Angriffe
  (Rampe zum Hochgrund beim Gegner) waere der naechste Schritt.
- NavGrid ist zweidimensional: eine Wand auf `gridY > 0` blockiert auch am Boden.
  Erst relevant, wenn Bots mehrere Etagen bauen.
- Der Client zeigt keine Debug-Ansicht des Rasters (bewusst, kein Spielinhalt).

---

## Urspruenglicher Plan (Archiv)

## Ausgangslage

`server/src/ai/` enthält:

- `BotManager.ts` — hält die Bots, spawnt sie in den Zustand
- `BotController.ts` — führt aus: Rapier-Bewegung, Zielen mit Trägheit, Schießen
- `BotBrain.ts` — Zustandsautomat PATROL / ENGAGE / FLANK / BREACH / DEFEND_BUILD
- `BotPerception.ts` — Raycast-Sensorik (freie Sicht / statische Box / Bauteil)

Was fehlt: FLANK und PATROL laufen heute **geradeaus** auf ein Ziel zu und probieren
bei Blockade 90°-Drehungen. Über zwei Ecken findet der Bot keinen Weg. Und
DEFEND_BUILD setzt genau **eine** Wand.

Zwei Stellen im Raum sind die Hooks für dynamische Rasterupdates:

- `GameRoom.placePiece()` — nach `this.state.buildings.set(...)`
- `GameRoom.damagePieceById()` — beim Zerstören (vor `this.physics.removeCollider`)

## 1. Navigations-Raster — `server/src/ai/NavGrid.ts`

```
Zellgröße 2 m, Arena 56 × 56 → 28 × 28 Zellen
Zelle (cx, cz) bei Weltkoordinate (cx*2 + 1, cz*2 + 1)
```

- `blocked: Uint8Array` plus `pieceCells: Map<string, number[]>` für Rücknahme
- `rebuild(crates)` beim Start: Zelle blockiert, wenn eine Kiste sie überlappt
- `addPiece(id, piece)` / `removePiece(id)`: **nur Wände blockieren**,
  Böden und Rampen bleiben begehbar (Rampen werden über Physik erklommen)
- `worldToCell(x, z)` / `cellCenter(cx, cz)` / `isBlocked(cx, cz)`

## 2. A* — `server/src/ai/Pathfinder.ts`

- 4-Nachbarn, Manhattan-Heuristik, binärer Heap für die offene Liste
- `findPath(from, to): Vec3Like[] | null` — Weltpunkte (Zellmitten), Start/Ziel
  werden auf die nächste freie Zelle gezogen
- `simplify(path)`: kollineare Zwischenpunkte entfernen, damit der Follower keine
  Zickzack-Mikroschritte läuft
- Notfall: ist das Ziel blockiert, nächste freie Nachbarzelle nehmen

## 3. Wegpunkt-Follower — in `BotController`

- `BotIntent` bekommt `path: Vec3Like[] | null` (null = wie bisher Richtung)
- Follower-Regeln:
  - Ziel erreicht bei < 0,8 m → nächster Wegpunkt
  - `horizontalRatio < 0.45` über 3 Ticks → Pfad neu berechnen (Anstoßen an Kante)
  - Pfad älter als 1,5 s → neu berechnen (Welt hat sich geändert)
- Im Brain: FLANK und PATROL liefern Pfade, ENGAGE bleibt bei freier Richtung
  (Kampfverhalten soll direkt bleiben, nicht rastergeführt)

## 4. Bau-Blueprints — `server/src/ai/BuildBlueprints.ts`

Statt einer Einzelwand eine Sequenz, Schritt-Takt 250 ms:

| Blueprint | Auslöser | Felder | Ablauf |
| --- | --- | --- | --- |
| `DEFENSIVE_BOX` | HP < 45 | Boden, Wand links, rechts, vorne, Dach | rund um die eigene Zelle |
| `HIGHGROUND_RAMP` | nur `[BOT] Architekt` | Rampe in Spielerrichtung + Deckungswand oben | hochlaufen bis y > 2, dann Wand |

- `BuildBlueprint` als Klasse mit `steps`, `nextStep(now)`, `isDone`
- Ausführung über den vorhandenen `requestBuild`-Callback des Raums
  (`placePiece` existiert bereits und macht Schema + Physik + Broadcast)
- Im Brain als Unterzustand, damit der Bot während des Bauens nicht wegläuft

## 5. Tests (wie gehabt: deterministisch, ohne Browser)

`scripts/pathing.test.ts`:

- Route über zwei Ecken findet einen Weg (Labyrinth aus Wänden)
- Wand blockiert, Rampe blockiert **nicht**
- Zerstörte Wand öffnet den Weg sofort (Raster-Update)
- Ziel in blockierter Zelle → nächste freie Zelle

`scripts/blueprint.test.ts`:

- `DEFENSIVE_BOX` liefert 5 Felder in der richtigen Reihenfolge
- Takt von 250 ms wird eingehalten
- `HIGHGROUND_RAMP` endet mit Deckungswand

Danach: `pnpm typecheck`, `pnpm test:brain`, `pnpm test`, Browser-Check.

## Reihenfolge der Arbeit

1. NavGrid + Pathfinder + Test (in sich abgeschlossen, sofort prüfbar)
2. Wegpunkt-Follower im Controller, FLANK/PATROL umstellen
3. BuildBlueprints + Anbindung im Brain
4. Doku in der README, Commit
