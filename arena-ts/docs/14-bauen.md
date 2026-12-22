# Bau-System

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [13-loot.md](13-loot.md) · weiter: [15-physik.md](15-physik.md)

Reines Maus-Bauen, Turbo-Bau, Raster, Stuetzpunkte, Rampen und Kollision.

Wie in Fortnite: Wände, Böden und Rampen aus dem Stand bauen, um Deckung zu
schaffen oder auf Kisten und Bauwerke zu kommen.

Es gibt **keinen Baumodus** mehr: die linke Maustaste schießt immer, die rechte
baut immer. Damit bleibt im Gefecht nichts hängen und **V** ist frei für die
Perspektive.

| Eingabe | Wirkung |
| --- | --- |
| **Linksklick** | schießen · **gehalten** = Dauerfeuer |
| **Rechtsklick** | bauen (drücken = ein Teil, halten = Turbo-Bau) |
| **Rechtsklick + Mausrad** | Wand → Boden → Rampe (Auswahl bleibt gespeichert) |
| **Mausrad** | ohne Rechtsklick: Waffe durchschalten |
| **R** | nachladen (Bauen hat keine Tasten mehr) |
| **N** | Schwierigkeit der KI durchschalten |

Bau-Tasten wie **B** und **Q** gibt es nicht mehr; auch **Y / X / C** und
**1 / 2 / 3** sind wieder reine Waffen- bzw. Charaktertasten.

## Turbo-Bau (gehaltene rechte Maustaste)

Ein **Druck** baut sofort ein Teil. Bleibt die rechte Maustaste gedrückt, baut
der Client alle **85 ms** (`TURBO_BUILD_INTERVAL_MS`) das aktuelle Zielfeld nach
— rund zwölf Teile pro Sekunde. Beim Laufen und Schwenken wandert das Feld von
selbst weiter: eine Wand oder ein Boden entsteht also im Rutsch, ohne
Einzelklicks. Ungültige Felder (belegt, ohne Halt, außerhalb der Arena) werden
übersprungen; der Server sieht nur echte Aufträge.

Der Server hat zwei Takte: **180 ms** für Einzelklicks (`BUILD_INTERVAL_MS`, gilt
für Bots und alte Clients) und **85 ms** für Aufträge mit `turbo: true`. Das
Baupaket verkürzt den Einzelklick-Takt auf 99 ms; der Turbo-Takt bleibt die
Obergrenze. Ohne den zweiten Takt würde jeder zweite Turbo-Auftrag an der Bremse
hängen.

## Bauen und Teilwechsel per Rechtsklick

Rechtsklick **drücken oder halten** baut das zuletzt gewählte Teil und zeigt
dabei immer die grün/rote Bauvorschau — auch mit Sniper oder Minigun.
Zielfernrohr und Vorwärmen liegen auf **Shift**. Während die rechte Taste
gedrückt ist:

- **Mausrad** wechselt Wand → Boden → Rampe → Wand und **merkt sich die Wahl**
  (`localStorage`, Schlüssel `arena.buildPiece`). Der nächste Rechtsklick baut
  sie sofort; Start ist die **Wand**.
- Ohne rechte Maustaste wechselt dasselbe Rad wie gewohnt die Waffe.

Geht während des Bauens der Fokus oder der Pointer Lock verloren, wird die
Vorschau verworfen und nichts weiter gebaut — kein Fehlklick beim Alt-Tab.
Unten im HUD steht dafür dauerhaft die kompakte Zeile
`[Rechtsklick] Bauen: Wand · [Rechtsklick + Mausrad] Teil wechseln`.

Das Zielfeld liegt 3,8 m vor dem **Auge**, entlang des ganzen Blickvektors –
waagerecht also 3,8 m × cos(Neigung), in der Höhe kommt die Neigung dazu. Damit
kann man sich über Rampen und Bodenplatten nach oben bauen. Die Rechnung steht in
`shared/building/BuildSnapping.ts` und läuft **auf Client und Server identisch**:
der Client schickt seine Blickdaten (`yaw`, `pitchUp`) mit, der Server rechnet
dasselbe Feld nach, statt dem Client zu glauben.

| Blick | Bodenplatte rastet ein |
| --- | --- |
| flach | nächstgelegene Etage: `Math.round(aimY / GRID_HEIGHT)` |
| steil nach unten (< 35°) | auf der Etage **unter den Füßen** – Abfangen im Fall |
| steil nach unten und **fest stehend** (< -30°) | **eine Etage tiefer** – Runterbauen an der Kante |
| nach oben (> 25°) | mindestens **eine Etage höher** |
| oberes Rampenende | **eine Etage über der Rampe** (`gridY + 1`) |

Beim Hochlaufen einer Rampe liegt der Zielpunkt am oberen Ende schon auf der
nächsten Etage – die Platte landet dort und nicht unten auf dem Boden. Zusätzlich
kennt das Einrasten die Rampe selbst (`BuildNeighbourhood.rampLevelAt`): steht man
oben auf ihr, gilt `Rampenetage + 1` auch bei steilem Blick nach unten. Wände und
Rampen bleiben bewusst auf der eigenen Fußebene und eine Zelle voraus; dort zählt
der Blickwinkel nicht mit, sonst würde man beim Schrägschauen in die eigene Zelle
bauen.

## Socket-System: eine Wahrheit für Client und Server

Seit dem Umbau vom 2026-12-22 gibt es **ein** Anschluss-System statt mehrerer
Sonderfälle. Drei Dateien in `shared/building/` teilen sich die Arbeit:

| Datei | Aufgabe |
| --- | --- |
| `BuildSocketGraph.ts` | Sockets je Bauteil (Weltanker, Schrittrichtung, Etagenversatz, geerbte Standhöhe) und die Graph-Abfragen „was steht in dieser Zelle / welcher Socket deckt diese Zelle“ |
| `SurfaceEdgeDetector.ts` | Kanten-Erkennung an Festungs-, Baumhaus- und Felskanten: Kantenlinie, `surfaceY`, Höhen-Offset und Fundament-Tiefe |
| `BuildPlacementSolver.ts` | `solveBuildPlacement()` — die eine Wahrheit: Socket → Kante → Raster, Ergebnis inklusive `baseY`, Unter-/Oberkante, Drehung und Socket |

`BuildPlacement.ts` bleibt als Kompatibilitäts-Einstieg (`computeBuildPlacement`,
`snapBuildTarget`) für Bots und Alttests; beide rufen nur den Solver auf.
Client (`BuildController`/`BuildPreview`) und Server (`BuildingSystem`) benutzen
exakt denselben Aufruf — Vorschau und Bauteil können nicht auseinanderlaufen.

### Geometrie einer 4 × 4 × 4 m-Zelle

| Bauteil | Größe | Lage |
| --- | --- | --- |
| **Boden / Dach** | 4,00 × 0,25 × 4,00 m | füllt die Zelle, Unterkante auf `baseY` |
| **Wand** | 4,00 × 4,00 × 0,28 m | auf einer **Zellkante**, 2,00 m von der Zellmitte |
| **Rampe** | 4,00 m breit | diagonal von `baseY` bis `baseY + 4,00 m` |

Weil die Wand auf der Kante steht (Drehung = Richtung dieser Kante: 0 = −Z,
90 = −X, 180 = +Z, 270 = +X), schließen vier Wände zusammen mit Boden und Dach
zu einer **dichten 1×1-Box**: Boden in der Zelle, vier Wände in den vier
Nachbarzellen (jede auf der zugewandten Kante), Dach eine Etage höher.

### Sockets

| Bauteil | Socket | Anschluss |
| --- | --- | --- |
| **Wand** | `roof` auf `baseY + 4,00 m` | Bodenplatte eine Etage höher — Blick > 30° nach oben schließt das Dach |
| **Aufwärts-Rampe** | `ramp-top` an der hohen Kante (`baseY + 4,00 m`), eine Zelle in Steigrichtung | nächste Rampe (gleiche Drehung) oder Bodenplatte, `+1` Etage |
| **Abwärts-Rampe** | `ramp-bottom` an der niedrigen Kante (`baseY`), eine Zelle in Fallrichtung | nächste Abwärts-Rampe, `−1` Etage |
| **Bodenplatte** | `edge` an allen vier Kanten (`baseY`) | Abwärts-Rampe mit ihrer Oberkante oder Bodenplatte eine Etage tiefer |

Hochbauen dockt an, sobald der Spieler mindestens **35 %**
(`RAMP_CHAIN_PROGRESS`) von der hohen Kante weg ist und der Blick nicht unter
−15° geht; Runterbauen ab **−20°**. Jeder Socket vererbt seine Standhöhe als
`baseY` — deshalb bleiben Ketten auch auf ungeraden Höhen (z. B. 14,3 m)
Kante an Kante.

**Bodenplatte auf einer Rampe:** oben (Blick ≥ −15°) rastet sie am oberen
Socket ein, ihre Unterkante liegt auf der Rampenoberkante (Etage + 1). Unten
(Blick < −20°) rastet sie am unteren Socket ein, und zwar mit ihrer
**Oberkante** auf der Rampenunterkante — dafür ragt sie eine Plattendicke
(0,25 m) in die Etage darunter, statt eine Stufe zu bilden.

### Kanten und Hang-Fundament

Steht der Spieler an einer Festungs-, Baumhaus- oder Felskante und es gibt dort
noch kein Bauteil, richtet `SurfaceEdgeDetector` das erste Teil an der
Kantenlinie und der Standfläche (`surfaceY`) aus; der Offset wandert als `baseY`
am Bauteil und wird an alle Folgeteile vererbt. Auf freiem Hanggelände erhalten
Wand und Rampe einen **1,20 m** tiefen Fundament-Sockel (`FOUNDATION_DEPTH`),
damit unter dem Bauteil keine Fuge zum abfallenden Boden entsteht.

### An der Kante stehen und bauen

Zwei Dinge hielten die Vorschau bisher genau dort rot, wo gebaut werden soll:

- **Die eigene Kapsel.** Eine Wand steht auf der Zellkante - also dort, wo der
  Spieler oft selbst steht. Sie ist 0,28 m dünn und schiebt ihn beim nächsten
  Schritt 0,14 m zur Seite; sie klemmt ihn nicht ein. Deshalb zählt eine Wand
  **nie** als Einklemmen, nur Böden (Decke über dem Kopf, Platte im Körper).
- **Der Bodenkontakt.** An Kanten, auf Rampen und im Sprint fällt `grounded`
  für einen Frame weg. `BUILD_GROUND_COYOTE_MS` (160 ms) hält „steht" kurz
  fest, damit die Vorschau nicht flackert und der Klick nicht ins Leere geht.

Vorschau und Server benutzen dieselbe Kapselprobe (`capsuleInsidePiece`) und
dieselbe Standzelle (`findSupport`) - was grün leuchtet, wird gebaut.

## Ausrichtung ohne Dreh-Taste

Weil Rechtsklick selbst baut, gibt es kein „R dreht das Bauteil“ mehr — das
Einrasten richtet jedes Teil passend zum Blick aus (`shared/building/
BuildSnapping.ts`, dieselbe Funktion auf Client und Server):

| Bauteil | Drehung |
| --- | --- |
| **Wand** | **auf der Zellkante vor dem Spieler** (`wallRotation`): 4,00 m lang, 4,00 m hoch, 0,28 m dick; die Drehung ist die Richtung dieser Kante — 0 = −Z, 90 = −X, 180 = +Z, 270 = +X, nie schief |
| **Rampe** (normal) | in Laufrichtung **hinauf** (`rampUpRotation`): hohe Kante vor dem Spieler |
| **Rampe** (Blick < -30°) | in Fallrichtung **hinunter** (`rampDownRotation`): hohe Kante zum Spieler |
| **Boden** | keine (0°) |

Die Drehung wandert als `rotationY` mit der Baunachricht zum Server, damit das
fertige Teil exakt so steht wie die Vorschau.

## Runterbauen (Turm, Mauer, Abbruchkante)

Zeigt der Blick **steiler als 30° nach unten** (`RAMP_DOWN_DEG`) und steht der
Spieler auf festem Grund, rastet **jedes Bauteil** eine Etage tiefer ein
(`gridY - 1`) und hängt an seiner Kante:

**Rampen sind der Abgang** und haben deshalb eine eigene, niedrigere Schwelle:
ab **25°** Blick nach unten (`RAMP_DESCEND_DEG`) führen sie **zwingend**
hinunter — ohne dass der Spieler fest stehen muss. Ihre hohe Kante endet bündig
auf seiner Standhöhe, die niedrige 4 m darunter. Die „Trittbrett"-Regel auf
Standhöhe gilt nur für **Bodenplatten**, nie für Rampen.

| Teil | Was passiert |
| --- | --- |
| **Rampe** | hohe Kante auf Spielerebene, niedrige 4 m darunter (`rampDownRotation`) — man läuft vom Turm hinunter |
| **Boden** | Platte eine Etage unter den Füßen — die nächste Stufe nach unten |
| **Wand** | hängt quer unter der Kante, ihre Oberkante endet auf Spielerebene |

Die Unterkante ist dabei `Spielerebene − 4 m`, mindestens aber das Gelände
(`buildBaseOffset` mit `max`): Steht man auf einer Kante mit Boden darunter,
setzt das Teil auf dem Boden auf und führt zur Kante hinauf; steht man auf einem
Turm, hängt es an dessen Kante und man kommt Etage für Etage herunter. Ein
zweites Teil darunter hängt wieder an der Plattform darüber — die Kette läuft
beliebig weiter.

Der Stützpunkt dafür ist die Kante **über** dem Feld
(`findSupport(..., { hanging: true })`): eine Platte oder Wand eine Etage höher
in der Nachbarzelle trägt das hängende Teil. Beim Einsturz (`touches`) zählt
diese Kante mit, das Teil fällt also mit seiner Plattform.

Dabei zählen **auch Karten-Decks** (die Arena-Etagen) als Kante: sie stehen
nicht im Bau-System, der Raum fragt seine Physik (`staticSupportAt` auf der
Zelle darüber). Genau das war der Unterschied zwischen „Turm aus eigenen
Platten" und „Plateau aus der Karte" — an letzterem war die Rampe vorher rot.

**Kein Zittern an der Schwelle.** Der Client entscheidet mit **Hysterese**, ob
er runterbaut: an ab **36°** Blick nach unten, aus erst unter **24°** — und nur
auf festem Grund. Die Entscheidung reist als `descend` in den Blickdaten mit,
der Server rechnet damit dasselbe Feld. Ohne sie würde die Vorschau bei jedem
Grad um die 30°-Schwelle zwischen zwei Etagen springen („zittern").

Dazu hält der Client einen Wechsel **140 ms** lang, bevor er greift: an einer
Kante fällt der Bodenkontakt regelmäßig für einen Frame weg — ohne Haltezeit
kippt der Wunsch dann jeden Frame und die Vorschau zittert weiter.

### Bau-Strich-Sperre (gehaltene rechte Maustaste)

Beim Drücken friert der Client zwei Dinge ein, bis die Taste wieder losgelassen
wird (`BuildController.beginStroke()`):

- **Runterbauen ja/nein** — eine Rampe kann mitten im Zug nicht von „nach oben"
  auf „nach unten" umschalten. Neue Entscheidung gibt es erst beim nächsten
  Drücken oder nach einem Mausrad-Wechsel.
- **Haupt-Baurichtung** (`dominantBuildDirection`): genau eine Achse (−1/0/1).
  Die Zielzelle wandert damit in einer geraden Reihe weiter, statt bei einer
  kleinen Drehung seitlich zu kippen.

Beides reist in den Blickdaten (`descend`, `strokeDirection`) mit — der Server
rechnet dasselbe Feld, Vorschau und Bauteil bleiben beieinander.

Beim **Drücken** wird der Wunsch immer aus dem **aktuellen Blick** neu
berechnet (Rampe: 25°-Regel, sonst Hysterese) — ein alter Zustand kann also
nicht in den nächsten Klick „hineinfrieren".

### Schonzeit und Teilwechsel im Zug

Die Maustasten sind strikt getrennt:

| Eingabe | Wirkung |
| --- | --- |
| **Rechtsklick** | nur Vorschau, **Bau beim Loslassen** — genau ein Teil |
| **Rechts + Mausrad** | Teil wechselt **live** in der Vorschau (Wand → Boden → Rampe); beim Loslassen wird das **neu gewählte** Teil gebaut |
| **Mittlere Maustaste (Mausrad-Klick) halten** | **Turbo-Bau sofort** (0 ms), danach alle 85 ms (`TURBO_REPEAT_MS`), Vorschau an |
| **1 / 2 / 3** (während der Vorschau) | Wand · Boden · Rampe direkt wählen — die Waffe bleibt, wo sie ist |

Rechtsklick baut also nie automatisch im Turbo — der liegt ausschließlich auf
der Mitteltaste. Zielfernrohr/Vorwärmen bleibt auf **Shift/F**.

### Kontextsensitive Hotbar (unten rechts)

Solange die Bau-Vorschau läuft, zeigt die Leiste unten rechts statt der
Waffen-Slots die **drei Bau-Slots** mit isometrischem Miniatur-Icon
(`Hud.setBuildSlots`): `[1] Wand`, `[2] Boden`, `[3] Rampe`. Das aktive Teil
hat einen grünen Rahmen. Nach dem Loslassen stehen dort sofort wieder die
Waffen-Slots (1 Spitzhacke, 2–4 Waffen).

Der Teilwechsel ist damit **live**: was in der Vorschau steht, wird beim
Loslassen auch gebaut — kein „altes Teil" mehr.

### Raster-Hysterese (0,35 m)

`SNAP_HYSTERESIS = 0.35`: Ein Feldwechsel passiert erst, wenn der Zielpunkt
mindestens 35 cm **hinter** der Rasterlinie liegt. Die zuletzt gezeigte Zelle
steht in `aim.snapFrom` und wird mitgeschickt, damit der Server nicht neben die
Vorschau baut. Ein Sprung um zwei Zellen (neuer Blick) wird sofort übernommen.

### Kein Stapeln auf das eigene Teil

Nach jedem platzierten Bauteil sperrt der Client **diese Zelle und die Etage
darüber für 180 ms** (`BUILD_PLACE_LOCK_MS`, `isBuildLocked`). Turbo-Building
zieht dadurch eine saubere Treppe oder Wandreihe, statt beim Weiterlaufen zwei
Rampen ineinander zu setzen.

### Kante trifft Raster: erst verbreitern, dann runterbauen

Die Arena-Etagen sind **nicht am Raster ausgerichtet** (eine Deckkante liegt
z. B. bei z = −31,6 m, die nächste Rasterlinie bei −30 m). Eine Rasterrampe
kann dort nicht bündig anschließen — sie steht 1,6 m vor der Kante.

Dafür gibt es den Blick **auf die eigenen Füße**: dann baut der Boden keine
Etage tiefer, sondern eine Platte **auf Standhöhe** („Trittbrett"), die die
Plattform bis zur nächsten Rasterlinie verlängert. Von dort sitzt die Rampe
exakt an der Linie.

Damit das geht, gilt eine Platte, deren **Oberkante höchstens eine Stufe
(0,45 m) über den Füßen** liegt, nicht mehr als Einklemmen — die Figur wird
einfach darauf gesetzt (`capsuleInsidePiece`). Decken über dem Kopf bleiben
weiter gesperrt.

**Im Fall gilt das nicht.** Wer in der Luft ist und nach unten schaut, bekommt
weiter eine Platte auf der **eigenen** Etage — sie soll den Sturz abfangen, nicht
verlängern. Unter Etage 0 gibt es kein Runterbauen; dort bleibt es beim normalen
Ziel. Die Rampe bringt ihre Drehung aus `rampDownRotation(yaw)` mit und schickt
sie im selben Feld an den Server.

Wichtig für die Höhen: `pitchUp` in `shared/` zählt **positiv nach oben**.
`InputController.pitch` zählt positiv nach unten und wird erst an der Grenze
umgedreht (`BuildController.computeAim`).

| Bauteil | HP | Form |
| --- | --- | --- |
| **Wand** | 300 | 4 × 4, 0,28 dick, steht auf der Zellkante, blockiert Bewegung |
| **Boden** | 240 | 4 × 4, begehbar |
| **Rampe** | 300 | 45°-Schräge über ein Feld, begehbar |

Die Haltbarkeit ist gegen die Waffen im Spiel gerechnet: Blaster 120 DPS,
Schrotflinte 144 pro Salve, Pistole 82 DPS. Eine Wand hält damit 2,5 s
Blasterfeuer, drei Schrot-Salven oder 17 Pistolentreffer aus - ein einzelner
Treffer reißt keine Deckung mehr ein. Raketen löschen Bauteile im Radius
weiterhin sofort (Druckwelle, siehe oben).

## Raster

### Eine Wahrheit: `solveBuildPlacement` in `BuildPlacementSolver.ts`

Client (Vorschau) und Server (Bauauftrag) rufen **dieselbe** Funktion auf
(`computeBuildPlacement` in `BuildPlacement.ts` ist nur der alte Name dafür):

```ts
solveBuildPlacement({ type, aim, pieceAt, groundY, surfaceAt }) → {
  gridX, gridY, gridZ, rotationY, baseY, bottom, top, descend, rampDown,
  roof, socket, foundation, edge, insideArena
}
```

`bottom = gridY * 4 + baseY` und `top = bottom + Höhe` — damit stehen die
Weltkoordinaten in der Antwort, nicht erst in der Darstellung. Auf flachem
Raster (`baseY = 0`) liegt eine Bodenplatte exakt auf `y = gridY * 4`
(0,3 m dick), eine Wand von `gridY * 4` bis `(gridY + 1) * 4`, eine Rampe
diagonal ebenso. Kein Client-Offset, keine Sonderregeln im Client.

**Andocken** (deterministisch vom Bauteil **unter** dem Spieler aus, Zielzelle
ist immer die nächste in Blickrichtung):

| Unter mir | Bodenplatte | Rampe | Wand |
| --- | --- | --- | --- |
| Aufwärts-Rampe (L) | `L + 1` | `L + 1`, gleiche Drehung | eigene Etage |
| Abwärts-Rampe (L) | `L` | `L − 1`, gleiche Drehung | eigene Etage |
| Bodenplatte (L) | `L` | Blick ≥ −20°: `L`, sonst `L − 1` | `L` |

Die Standhöhe (`baseY`) wird vom Bauteil unter mir übernommen — deshalb liegen
Reihen und Ketten exakt Kante an Kante, auch auf Hügeln und Decks.

`GRID_SIZE = 4`. Waagerecht rasten Bauteile auf den **Rasterlinien** ein (Feld `g`
liegt bei `g × 4`), damit ein Teil genau dort steht, wohin man zielt. Senkrecht wird
in Stufen geschichtet: Feld 0 = 0 bis 4, Feld 1 = 4 bis 8. Pro Feld ist **ein**
Bauteil erlaubt; der Server lehnt belegte Felder mit `belegt` ab, ebenso Felder
ausserhalb der Arena (`ausserhalb`) und mehr als 240 Teile (`limit`).

Das Raster reicht bis zum Kartenrand: 60 m Halbbreite / 4 m = 15 Felder je
Seite, also Feld -15 bis 14 — beide Kanten liegen exakt auf der Arenakante.

### Standhöhe auf unebenem Grund

Auf Hügeln, Plateaus und im Gefälle steht ein Bauteil auf der Standfläche seines
Feldes. Diesen Anteil trägt `baseY` — und zwar **relativ zur Etage**:

```
Boden des Bauteils = gridBase(gridY) + baseY
Standfläche        = max(Geländehöhe des Feldes, Ebene des Spielers)
baseY              = Standfläche − gridBase(gridY)     (ab 0)
```

Die Etage steckt also schon in `gridY`; `baseY` ist nur der Rest innerhalb der
Etage (`buildBaseOffset` in `shared/building/BuildingConfig.ts`). Vorher stand
in `baseY` die **absolute** Geländehöhe — die wurde zusätzlich zur Etage
addiert, dadurch schwebte jedes Teil auf einem Hügel eine volle Etage (4 m) über
dem Boden.

Weil die Ebene des Spielers mitzählt, sitzt ein Teil auch auf einem
**Plateau-Deck** (die Etagen der Arena sind statische Decks über dem Gelände)
oder auf der eigenen Wand satt auf, statt darüber zu schweben. An der
Abbruchkante zählt für die abwärts gerichtete Rampe nur das Gelände — sie soll
unten ansetzen und zur Kante hinaufführen. Die nächste Etage liegt immer exakt
4 m über der Wand, und die Stützpunkt-Prüfung vergleicht mit derselben
Etagenbasis (`groundLevelBase`).

## Verbindungs-Prüfung (Stützpunkte)

Ein Bauteil hängt nicht in der Luft. `shared/building/BuildSupport.ts` beantwortet
die Frage „darf hier gebaut werden?“ mit vier Quellen:

| Stützpunkt | Bedingung |
| --- | --- |
| **Boden** | Etage 0 |
| **Gelände** | Feld liegt bis 0,9 m (`SUPPORT_TERRAIN_TOLERANCE`) über der Geländehöhe |
| **Statik** | Deck, Mauer oder Kiste der Karte — der Raum fragt seine Rapier-Welt per Strahl durch die Zellsäule, **plus Ring 0,9 m außerhalb der Feldkante** (`supportProbePoints`, 9 Strahlen) |
| **Bauteil** | direkt darunter, waagerecht daneben auf derselben Etage, oder als **Kante** eine Etage tiefer (Dach auf Wänden, Platte über der Rampe) |
| **Standzelle** | Der Spieler steht fest und das Feld ist die Anschlusszelle vor seinen Füßen (auf Standhöhe oder eine Etage darunter) |

Die **0,9-m-Toleranz** (`SUPPORT_OVERLAP_TOLERANCE`) ist der Grund, warum die
Vorschau an Arena-Kanten nicht mehr rot bleibt: Decks, Brücken und Felskanten
der Karte liegen nicht auf dem 4-m-Raster. Derselbe Wert weitet die
Einsturz-Prüfung (`collapseUnsupported`) auf die echten Hüllen der Bauteile
aus, und Teile auf Karten-Decks gelten dort als tragfähig (der Raum fragt seine
Physik).

Die **Standzelle** ist das Sicherheitsnetz: wer auf festem Grund steht, kann
das Feld direkt vor sich immer bebauen — nur belegte Felder blockieren. Ohne
sie blieben Kanten mit größerem Versatz (z. B. 1,6 m wie an der Arena-Etage
22,12 m) trotz Toleranz rot.

Wände brauchen eine Fläche unter sich oder eine Wand neben sich — eine bloße
Kante trägt sie nicht. Client und Server rufen dieselbe Funktion auf: die
Vorschau ist **rot**, wo der Server mit `kein-halt` ablehnen würde, und der
Turbo-Bau überspringt solche Felder.

## Nicht in Figuren bauen

Ein Bauteil darf keine Figur einklemmen. `capsuleInsidePiece()` in
`shared/building/BuildingMath.ts` prüft die Kapsel (1,8 m stehend, 1,0 m
liegend) gegen das geplante Teil — Punkte entlang der Achse plus vier
Seitproben. Trifft es zu, ist die Vorschau **rot** und der Server antwortet mit
`kein-platz` („kein Platz - hier steht eine Figur").

Das ist die Lehre aus einem echten Fall: eine Bodenplatte auf Fußhöhe und eine
zweite knapp über dem Kopf ergaben 1,18 m Luft — weniger als die Kapsel. Die
Figur steckte fest und kam nicht mehr heraus. Rampen zählen bei der Prüfung
nicht mit, darunter zu stehen ist normal.

**Befreiung:** Steckt die eigene Kapsel trotzdem in einer Platte oder Wand
(alte Bauwerke, eingestürzte Teile), setzt der Client die Figur automatisch auf
die Oberkante des Bauteils — Etage für Etage, bis nichts mehr klemmt, und
meldet „Aus dem Bauteil befreit". Die neue Höhe geht mit dem nächsten
`state`-Paket an den Server.

## Weiche Vorschau und Einrast-Animation (Client)

- `BuildPreview` springt nicht mehr von Rasterpunkt zu Rasterpunkt, sondern zieht
  mit einem **60-ms-Lerp** (`BUILD_PREVIEW_LERP_MS`) hinterher. Beim Laufen und
  Schwenken wirkt das Bauen dadurch butterweich; ungültige Plätze sind rot und
  etwas blasser, gültige grün.
- `BuildingView` lässt jedes neue Teil in **80 ms** (`BUILD_PIECE_SNAP_MS`) von
  82 % auf 100 % wachsen — ein kurzes Einrasten statt eines ploppenden Quaders.
  Der Maßstab läuft pro Frame in `BuildingView.update(now)`.

## Server

`BuildingPiece` haelt Rasterposition, Drehung und HP. `BuildingSystem` verwaltet
alle Teile: `place()` prueft das Feld, `damageAtPoint()` wendet Projektil-Schaden an
und entfernt das Teil bei 0 HP. Traegt die Nachricht Blickdaten, rechnet `place()`
das Feld mit `snapBuildTarget()` aus `shared/` neu – dieselbe Funktion wie die
Vorschau des Clients. Mit `requireSupport` lehnt es zusätzlich Felder ohne
Stützpunkt ab (`kein-halt`); `rampLevelAt()` liefert die Rampenetage fürs
Hoch-Snapping. Die Client-Darstellung laeuft als
`MapSchema<BuildingPieceSchema>` im `GameState` – neue und zerstoerte Teile kommen
somit ohne Zusatznachricht bei allen an.

## Client

- `BuildController` – Modus, Bauteil, Drehung, Zielfeld vor der Figur (Blickdaten
  für `snapBuildTarget()`; eine abwärts gerichtete Rampe bringt ihre Drehung mit)
- `BuildPreview` – halbtransparentes Modell, grün wenn frei **und** getragen, rot sonst
- `BuildingView` – Modelle der platzierten Teile, faerbt sie nach HP ein, 80-ms-Einrasten
- Physik: `sampleBuildingSurface()` liefert die begehbare Flaeche, `moveAlongSurfaces()`
  schiebt entlang steiler Kanten, `resolvePieceCollisions()` schiebt aus Wänden heraus

## Rampen und Kollision

Die Rampe ist eine 45°-Schräge über ein Feld: an der einen Kante auf Bodenhöhe, an
der anderen eine Rasterhöhe (4) darüber. Die Lauffläche ist eine **Höhenfunktion**,
keine Physik-Simulation – das reicht, um flüssig hoch- und runterzulaufen:

| Konstante | Wert | Zweck |
| --- | --- | --- |
| `STEP_HEIGHT` | 0,65 | höhere Stufen werden nicht bestiegen, sondern blockieren |
| `SNAP_DOWN_DISTANCE` | 0,90 | bergab bleibt man am Boden kleben statt zu hüpfen |

Drei Details, die das Laufen flüssig machen:

1. **Kein Hochteleportieren.** `sampleBuildingSurface()` bewertet Flächen aus Sicht
der Füße: liegt eine Fläche mehr als `STEP_HEIGHT` über einem, wird sie nicht
genommen, sondern die Bewegung blockiert. Sonst würde man an der hohen Rampenkante
vier Einheiten nach oben springen.
2. **Entlangrutschen.** `moveAlongSurfaces()` versucht erst den vollen Schritt, dann
einzeln X und Z – man bleibt also nicht hart an einer Kante hängen.
3. **Kleben bergab.** Wer den Bodenkontakt hatte und höchstens `SNAP_DOWN_DISTANCE`
über der Fläche liegt, wird auf sie gesetzt, statt zu fallen.

Die Höhe wird ausserhalb der Grundfläche auf die Kante geklemmt und **nicht**
fortgeschrieben – daneben steht man auf dem Boden, nicht auf der verlängerten Schräge.

## Rampen-Kette (beliebig viele Etagen)

Steht der Spieler **auf einer Rampe** und baut die nächste, setzt sie bündig an
der vorigen an — aufwärts wie abwärts, ohne Lücke:

| Blick | Bedingung | Ergebnis |
| --- | --- | --- |
| nicht nach unten (< −25° ist „runter") | steht auf der **oberen Hälfte** einer Aufwärts-Rampe (Etage `L`) | neue Rampe auf **`L + 1`** in der nächsten Zelle in Blickrichtung; Unterkante = Oberkante der alten |
| nach unten (< −20°, `RAMP_CHAIN_DOWN_DEG`) | steht auf einer Abwärts-Rampe (Etage `L`) und ist **mindestens 35 %** hinabgelaufen (`RAMP_CHAIN_PROGRESS`) | neue Rampe auf **`L − 1`**, **eine Zelle in Laufrichtung**, **identische Drehung**; Oberkante = Unterkante der alten |

Beide übernehmen die **Standhöhe** der alten Rampe (`baseY`), damit die Kette
auch auf Hügeln und Decks lückenlos bleibt. Die Zielzelle ist immer die
**nächste Zelle in Laufrichtung der Rampe** (`rampHighDirection`, Gegenrichtung
zeigt bergab), nicht das 3,8-m-Blickziel — so rutscht keine Rampe in die eigene
Zelle und die Treppe bleibt gerade.

Abwärts wird die Zelle **deterministisch** aus der bestehenden Rampe berechnet:
`(gridX + forwardGridX, gridY − 1, gridZ + forwardGridZ)` mit **derselben
Drehung**. Dadurch sitzt die neue Oberkante exakt auf der alten Unterkante —
kein Versatz, kein Spalt. Unter 35 % gelaufen greift die Kette noch nicht; dann
gilt die normale Blick-Projektion (Kante einer Bodenplatte).

Der Stützpunkt passt dazu: aufwärts trägt die **Kante der Rampe darunter**
(`corner`), abwärts die **hängende Kante** der Rampe darüber (`hanging`).

### Bodenplatte am Rampenende

Auch eine Bodenplatte dockt deterministisch an, wenn man auf einer Rampe steht
(mindestens **35 %** von dem Ende weg, `RAMP_CHAIN_PROGRESS`):

| Blick | Stelle | Zelle | Unterkante |
| --- | --- | --- | --- |
| nach vorn (≥ −15°) | oberes Ende der Aufwärts-Rampe | `(gridX + highX, gridY + 1, gridZ + highZ)` | = Oberkante der Rampe |
| nach unten (< −20°) | unteres Ende der Abwärts-Rampe | `(gridX − highX, gridY, gridZ − highZ)` | = Unterkante der Rampe |

`highX/highZ` ist dabei die Richtung der hohen Rampenkante
(`rampHighDirection`). Die Platte übernimmt die Standhöhe der Rampe, sitzt also
Kante an Kante — oben als Fortsetzung der Plattform, unten als Ablage am
Rampenfuß.

### Zellen sind deterministisch

Wände und Rampen rasten **genau eine Zelle** vor dem Spieler ein (in der
Hauptrichtung bzw. der im Zug gewählten Achse), nicht mehr über eine 3,8-m-
Projektion. Vorher lag das Teil je nach Stand im Feld mal eine, mal zwei Zellen
entfernt — Reihen waren dadurch schief und hatten Lücken. Eine Zelle voraus ist
immer angrenzend: gerade Wandreihen, lückenlose Rampen-Ketten, keine
Diagonalfelder.

**Bauhöhe:** `MAX_BUILD_HEIGHT = 80` m = **20 Etagen** (`GRID_LIMIT_Y`). Höher
lehnt der Server mit `ausserhalb` ab.
