# Karten-Seed, Runden und Siegerpodest

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [07-werkzeugkarte.md](07-werkzeugkarte.md) · weiter: [09-steuerung.md](09-steuerung.md)

Deterministische Karten, der geschlossene Runden-Loop, Minimap und HUD-Zonen.

## Karten-Seed und Runden

Der Server ist die einzige Quelle des Seeds: `GameState.worldSeed` (dazu `round`
und `roundEndsAt`) steht im Schema, alle Clients lesen ihn dort. `mapSeed` bleibt
als Altname mit demselben Wert im Schema, damit ältere Clients weiter funktionieren.

| Auslöser | Was passiert |
| --- | --- |
| Raumstart | neuer `worldSeed`, Karte + Collider + NavGrid + Truhen, Bots auf `map.botSpawns` |
| Runde vorbei (`ROUND.lengthMs`, 4 min) | neuer Seed, neue Welt, Punkte zurück, Bauteile weg, alle an neue Startpunkte |
| Kill-Limit erreicht (Endlos = aus) | Siegerehrung, nach 10 s neuer Seed und komplett neue Welt |
| Nachricht `new-round` | dasselbe sofort (jede Person im Raum darf das) |
| Join-Option `seed` | fester Seed statt Zufall (`?seed=12345` im Client) |

Beim Wechsel wird die Rapier-Welt **neu gebaut**: alte Collider und
Figurenkapseln verschwinden mit ihr, die Bots werfen Kapsel und Sensorik weg
(`BotManager.resetWorld()`), das NavGrid entsteht aus der neuen Karte, der
`LootManager` setzt Truhen und Munitionskisten neu. Clients erkennen den Wechsel
am `worldSeed` und bauen Welt, Physik, Minimap und Entity-Caches ebenfalls neu
auf — auch wenn sie das Ereignis `round-started` nicht mitbekommen haben.

### Minimap

Oben links sitzt eine runde Minimap (136 × 136 px): Bauwerksumrisse und
Laufwege aus der Karte (einmal je Karte in ein Offscreen-Canvas gebacken),
geschlossene Truhen als goldene Punkte, Mitspieler in 48 m Umkreis (Bots als
rote Dreiecke, Menschen als Punkte), die eigene Position mit Blickkegel und
aktive **Schuss-Pings** (aufsteigende Ringe, Explosionen dicker) für 1,4 s.
Norden ist oben — nur der Kegel dreht sich. Darunter steht die Runde mit
Restzeit.

### HUD-Zonen

Das Overlay (`client/src/styles/hud.css`) ist ein 3×3-Grid mit sechs festen
Rand-Zonen statt frei positionierter Einzelboxen. Alle Zonen haben
`pointer-events: none`; nur die Debug-Buttons schalten sich frei. Dadurch
überlagern sich Panels auch bei 1280 × 720 nicht.

| Zone | Inhalt |
| --- | --- |
| **oben links** | Minimap, darunter FPS, Bot-Zahl mit `+`/`−`, Endlos- und Friendly-Fire-Schalter |
| **oben Mitte** | Kompass (Labels weichen einander aus), darunter `BLAU : ROT` samt Kill-Limit |
| **oben rechts** | Scoreboard (Top 5), darunter Kill-Feed (max. 3 Einträge) |
| **unten links** | Tarn-Badge, Buff-Badges, Rüstung, blauer Schild, grüner HP-Balken |
| **unten rechts** | Rucksack mit `[F]`-Balken, darunter Waffe und Slots 1-5 mit Munition |
| **unten Mitte** | Bau-Zeile `[Rechtsklick] Bauen: …`, kontextabhängige Tastenleiste (max. 520 px), Verbindungsstatus |

Temporäre Hinweise (`[E] Loot-Kiste öffnen`, `[Leertaste] Gleitschirm`,
Pickup-Meldungen) liegen in einer eigenen Zone direkt unter dem Fadenkreuz und
haben eine höhere Z-Ebene als die Rand-Zonen. Das **Siegerpodest**
(`MatchEndOverlay`) liegt als eigene Ebene darüber und fängt keine Klicks ab.

## Geschlossener Runden-Loop

Eine Runde läuft nicht mehr aus, sie wird **entschieden**. `server/match/MatchManager.ts`
hält die Phase, der Raum führt sie aus:

```
playing ──(Siegbedingung)──► ended (10 s Siegerehrung) ──► neue Welt ──► playing
```

| Modus | Siegbedingung | Ziel |
| --- | --- | --- |
| **Jeder gegen jeden** | ein Spieler erreicht die Kills | **15** (`MATCH.ffaKillsToWin`) |
| **Blau gegen Rot** | ein Team erreicht die Team-Kills | **25** (`MATCH.teamKillsToWin`) |

Das Ziel steht als `GameState.killLimit` im Schema (15 bzw. 25). Steht der
Schalter **Endlos** auf *an*, beendet das Erreichen des Limits die Runde nicht —
dann wechselt nur `new-round` oder der Rundentimer die Welt.

### Phase im Schema

`GameState.matchPhase` ist `'playing'` oder `'ended'`. Dazu kommen
`winnerTitle` (Anzeigetitel des Siegers), `resetCountdown` (Restsekunden bis zur
neuen Welt) und `killLimit`. In `ended` gilt:

- **kein Schaden** mehr (`applyDamage` steigt aus), **kein Schuss** und **kein Bau**
  (auch die Bots nicht) — die Bots laufen nur noch aus.
- Der Rundentimer steht; es kann kein Kartenwechsel dazwischenfunken.

### Siegerpodest (10 s)

`MatchManager.evaluate()` liefert bei einem Sieg ein `MatchResult`:

- **Sieger** — Spieler (FFA) oder Team (Blau/Rot), samt Kills und Ziel,
- **Top 3** — nach Kills absteigend, bei Gleichstand weniger Tode zuerst,
  danach mehr Support-Punkte; je Platz `kills`, `deaths` und `support`,
- **`winnerTitle`** — „Rundensieg: Anna" bzw. „Team-Sieg: Team Blau",
- **`restartAt`** — Serveruhr, `now + MATCH.podiumMs` (10 000 ms).

Der Raum schickt das als `match-ended` an alle; `MatchEndOverlay` zeigt den
Sieger und Siegerteam, die drei Podestplätze (2 – 1 – 3) in **Gold, Silber und
Bronze** mit Kills, Toden und Support-Punkten sowie den Countdown
„Neue Welt wird generiert in 10s…".

`deaths` und `support` stehen dafür im `Player`-Schema. Tode zählt jede
Eliminierung; Support-Punkte kommen aus Assists (wer das Opfer in den letzten
8 s getroffen hat), aus Team-Heilungen und aus dem eigenen Team-Paket, das ein
Kamerad aufhebt.

### Neue Welt beim Reset

Nach den 10 s ruft `GameRoom.resetArena()` auf. Der Server würfelt mit
`nextWorldSeed()` einen **anderen** `worldSeed`, schreibt ihn ins Schema und
baut die komplette Open World neu auf:

1. **alle Bauteile löschen** — Schema, `NavGrid` und Rapier-Collider,
2. Projektile, abgeworfene Team-Pakete und alte Fall-Zustände räumen,
3. alte Rapier-Welt samt Terrain-/Objekt-Collidern verwerfen (`PhysicsWorld.dispose`),
4. **Terrain, Festungen, Felsbogen, Truhen, Fässer und NavGrid** aus dem neuen
   Seed generieren (`generateOpenWorld`) — inklusive neuer Höhen, Bauplätze und
   Loot-Positionen,
5. **Punkte/HP zurück**: `score`/`deaths`/`support` = 0, `blueScore`/`redScore` = 0,
   volle HP, Schild 0, Waffen wie beim Start,
6. **neu spawnen**: alle an sichere Land-Startpunkte der neuen Map, Bots mit
   neuer Kapsel.

Danach steht `matchPhase` wieder auf `'playing'`, `winnerTitle` ist leer,
`resetCountdown` steht auf 0, `round` ist eins weiter und `roundEndsAt` neu
gesetzt. Der Client erkennt den neuen `worldSeed` und baut Chunks,
Terrain-Meshes, Bäume/Felsen (`InstancedMesh`), Schatten, Minimap-Konturen und
Entity-Caches ebenfalls frisch auf (`GameApp.applyWorld`).

```bash
pnpm test:turbo       # Hoch-/Runter-Snapping, Stützpunkte, Siegbedingung, Podest, Reset
pnpm test:round-loop  # Kill-Limit, Endlos, Support, neuer worldSeed, Welt-Neubau
```
