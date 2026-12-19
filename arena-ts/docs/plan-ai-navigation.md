# Plan: Navigation und Bau-Blueprints

Stand: 2026-12-19 · Ziel: Bot-KI mit echter Wegfindung über Ecken und mehrstufigen
Bau-Sequenzen. Noch **nicht** implementiert — dieser Plan ist die Grundlage für den
nächsten Arbeitsschritt.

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
