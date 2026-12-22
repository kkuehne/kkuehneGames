# Plan: Figuren und Bauteile batchen (Draw-Calls unter 80)

Stand: 2026-12-22 · **Schritte 0-4 und 6 sind erledigt** (Spike, `RigBatch`,
Figuren, `PlayerEntity`, Waffen, Bauteile) plus Bodenringe und eine gedrosselte
Schattenkarte. 8 Bots auf frischem Server: 363 → **131** Draw-Calls. Offen
sind Loot (5) und die zwei Sprites je Figur (Name, Leben).
Grundlage: der abgeschlossene Umbau „Draw-Calls gebuendelt" (Commit `18f64e1`).

## Ziel

Draw-Calls im Spielbetrieb **unter 80** und stabile 60 FPS - auch wenn mehrere
Bots auf dem Schirm sind. Heute kostet jede **Figur** mit Waffe 62-89 Meshes;
das ist der letzte grosse Posten.

## Ist-Stand (gemessen, nicht geschaetzt)

`pnpm audit:drawcalls` (headless Chrome, `renderer.info` ueber alle
Composer-Durchgaenge - dieselbe Zahl wie die FPS-Box im Spiel):

| Szene | Meshes in der Szene | Draw-Calls Median |
| --- | --- | --- |
| allein (`?bots=0`) | 190 | **101** |
| drei Bots | ~420 | **231** |
| acht Bots (`?bots=8`) | 830 | **363** |

Aufteilung der 830 Meshes bei acht Bots: **9 Figuren mit je 62-89 Meshes
(~730)**, Umgebung ~57, Rest Sprites/Projektile. Die Umgebung ist also fertig -
was uebrig bleibt, sind die Figuren (und in Spitzen die Bauteile, siehe unten).

Einordnung: eine Figur = 39 Meshes (`CharacterRig`, statische Teile bereits je
Gelenk/Material verschmolzen) + 4-28 Meshes Waffe. Diese Meshes haengen an
Gelenken (`hips` → `torso` → `head`, Arme mit IK, Knie) und duerfen deshalb
nicht einfach zu einer Geometrie verschmolzen werden.

## Warum `THREE.BatchedMesh`

- **`InstancedMesh`** scheidet aus: die Geometrie muss identisch sein, hier gibt
  es aber 4 Skins x 8 Waffen x Rucksackvarianten. Man braeuchte eine
  Instanz-Klasse pro (Skin, Teil) - hunderte Meshes.
- **`SkinnedMesh`** ginge (starre Gewichtung, ein Knochen je Teil), aendert aber
  die Animationsarchitektur (Skelett, Bind-Matrizen) und die Materialvielfalt.
- **`BatchedMesh`** (in three 0.169 vorhanden, `three/src/objects/BatchedMesh.js`)
  nimmt **viele verschiedene Geometrien** in **einen** Draw-Call und erlaubt
  Matrix, Farbe und Sichtbarkeit **je Instanz**:

```ts
const batch = new THREE.BatchedMesh(maxInstances, maxVertices, maxIndices, material);
const geometryId = batch.addGeometry(geometry);   // Geometrie einmal
const instanceId = batch.addInstance(geometryId); // je Spieler/Teil eine Instanz
batch.setMatrixAt(instanceId, worldMatrix);       // pro Frame
batch.setColorAt(instanceId, color);              // Teamfarbe, Schadensstufe
batch.setVisibleAt(instanceId, false);            // tot, getarnt, LOD
batch.deleteInstance(instanceId);
```

Damit kostet **jede** Figur ~2-3 Draw-Calls (eine je Materialklasse) statt 40,
unabhaengig von der Spielerzahl.

## Spike-Ergebnis (Schritt 0, gemessen am 2026-12-22)

Wegwerf-Seite `client/spike/batched-mesh.html` + `client/spike/batched-mesh-spike.ts`,
Runner `pnpm spike:batch` (headless Chrome/Edge, gleiche Startparameter wie das
Draw-Call-Audit). Bild: `client/spike/batched-mesh.png`.

| Frage | Ergebnis |
| --- | --- |
| `WEBGL_multi_draw` im Audit-Browser? | **ja** (WebGL2, SwiftShader) |
| 40 Instanzen, 3 verschiedene Geometrien | **1 Draw-Call** (40 einzelne Meshes: 40) |
| `setColorAt` ohne `vertexColors`? | **ja**, exakt (rot `[195,0,0]`, gruen `[0,195,0]`, blau `[0,0,195]`) |
| `setVisibleAt(false)` / `setMatrixAt` je Instanz? | **ja** (Instanz verschwindet, verschobene sitzt richtig) |
| Emissive aus Vertex-Farbe + Bloom | **sieht aus wie heute** (Summe RGB 510 vs. 510, gedimmte Vertex-Farbe 68) |

Zwei Funde, die im Umbau beruecksichtigt sind:

- **Ohne `WEBGL_multi_draw` zeichnet three Instanz fuer Instanz** (Fallback in
  `WebGLRenderer`, `_gl_DrawID` wird je Instanz gesetzt) - der Umbau bringt dann
  nichts. Deshalb steht die Erweiterung im Spike-Bericht; auf Rechnern ohne
  Erweiterung bleibt die Zahl wie heute.
- **`BatchedMesh` aktualisiert seine objektweite Bounding-Sphere nie**: sie wird
  beim ersten Culling einmal berechnet. Mit `frustumCulled = true` wuerde ein
  bewegter Batch falsch weggecullt. `RigBatch` setzt deshalb
  `frustumCulled = false` und laesst nur das Instanz-Culling
  (`perObjectFrustumCulled`) arbeiten.

## Schritt 1: `RigBatch` (erledigt)

| Datei | Zeilen | Inhalt |
| --- | --- | --- |
| `client/src/entities/RigBatch.ts` | 396 | Puffer, `addRig`, `removeRig`, `writeMatrices`, `setVisible`, `setColor`, `setGlow`, `dispose` |
| `client/src/entities/RigMaterials.ts` | 74 | die vier geteilten Materialien, Glow-Patch (`totalEmissiveRadiance = emissive * vColor`) |
| `client/src/entities/rig-batch-geometry.ts` | 57 | Puffergroessen, Vertex-/Index-Zaehlung, `color`-Attribut backen |
| `scripts/rig-batch.test.ts` | 197 | `pnpm test:rigbatch`: Matrix, Gelenk-Sichtbarkeit, Figur-Sichtbarkeit, Farbe, Pufferwachstum |

Wichtig fuer Schritt 2: **die Batches haengen in der Szene** (`RigBatch.root`),
nicht in `CharacterRig.group`. Sonst wuerde `matrixWorld` die Figur doppelt
anwenden. `CharacterRig` haelt nur den `RigHandle`.

## Schritt 2+3: Figuren am Batch (erledigt 2026-12-22)

`CharacterRigParts` baut keine Meshes mehr, sondern registriert Teile
(`geometry`, `node`, `local`) beim `RigBatch`; Drehungen wandern in einen
`rotation`-Parameter. `SceneBootstrap` legt den `RigBatch` an, `GameApp` ruft
einmal pro Frame `writeMatrices()`, `PlayerEntity` schaltet Sichtbarkeit,
Teamfarbe und Treffer-Gluehen ueber den `RigHandle`.

| Datei | Zeilen | Aenderung |
| --- | --- | --- |
| `entities/CharacterRig.ts` | 345 | `tones` (Klasse + Farbe je Teil), `addPart`, `handle`, kein `mergeSiblingMeshes` mehr |
| `entities/CharacterRigParts.ts` | 332 | registriert statt baut, `rotation`-Parameter fuer die sechs Drehstellen |
| `entities/CharacterBackpackParts.ts` | 148 | Rucksaecke + Gleitschirmsegel (ausgelagert, Regel 2) |
| `entities/PlayerEntity.ts` | 375 | `rigBatch` im Konstruktor, `setBodyVisible`, `setLook` baut bei Akzentwechsel neu |
| `core/SceneBootstrap.ts` | 114 | besitzt den `RigBatch` |
| `core/GameApp.ts` | 397 | reicht ihn weiter, `writeMatrices()` nach der Animationsschleife |

Drei Dinge, die der Umbau gekostet hat (alle geloest):

- **`group.visible` erreicht den Batch nicht.** Zwei Stellen blendeten die
  eigene Figur in der Egoperspektive ueber `entity.group.visible` aus
  (`LocalPlayerSync`, `InputActions`) - die Figur blieb sichtbar (Visier direkt
  vor der Kamera, Arme unten im Bild). Jetzt setzt
  `PlayerEntity.setBodyVisible()` Gruppe **und** Instanzen.
- **Teamfarbe multipliziert, statt zu ersetzen.** Deshalb ist `trim` eine
  eigene Klasse mit weisser Vertex-Farbe; die Instanzfarbe traegt Skin- oder
  Teamfarbe. Vier Batches statt drei.
- **Treffer-Gluehen skaliert grau, nicht farbig.** Die Instanzfarbe
  multipliziert die Vertex-Farbe - ein Faktor `1 + amount * 1.3` genuegt; die
  HDR-Farbe steckt schon in der Geometrie.

**Messung** (`pnpm audit:drawcalls`, gleiche Szenen wie oben):

| Szene | vorher | nachher |
| --- | --- | --- |
| allein (`?bots=0`) | 101 DC | **88 DC** |
| drei Bots | 231 DC | **135 DC** |
| acht Bots (`?bots=8`) | 363 DC | **190 DC** |

Sichtpruefung ohne Spiel: `pnpm spike:rig` baut fuenf echte Figuren
(Team-Trim, Gleitschirm, Treffer-Gluehen, Waffe in der Hand, eine ausgeblendete)
und legt `client/spike/rig-batch.png` ab. Im Spiel: `AUDIT_SHOT=bild.png
pnpm audit:drawcalls ...` blendet das HUD aus und fotografiert.

## Schritt 4: Waffen (erledigt 2026-12-22)

Die Waffenmodelle bleiben, wie sie sind (Builder, Animation, Knoten). Beim
Anmelden wandert jedes Blatt-Mesh mit **geteiltem** Material in einen
`BatchedMesh` je Material; die Animation greift weiter die Knoten.

| Datei | Zeilen | Inhalt |
| --- | --- | --- |
| `weapons/WeaponBatch.ts` | 355 | sieben Batches (steel, gunmetal, polymer, rubber, wood, brass, flash), Puffer, Neuaufbau |
| `weapons/mesh/WeaponMaterials.ts` | 402 | die sieben Oberflaechen sind jetzt **geteilt** (ein Satz fuer alle Traeger) |
| `graphics/NodeVisibility.ts` | 38 | Sichtbarkeit ueber Knotenkette (Figuren und Waffen) |
| `scripts/weapon-batch.test.ts` | 155 | `pnpm test:weaponbatch` |

Drei Entscheidungen, die den Umbau tragen:

- **Geteilte Materialien.** Vorher hatte jeder Traeger einen eigenen Satz (13
  Materialien). Nur so koennen Teile verschiedener Spieler in **einem** Batch
  landen. Traeger-eigen bleiben `accent` (Spielerfarbe), `lens`, `core`, `heat`,
  `barrelGlow`, `warhead` (werden je Modell animiert) - das sind ein bis drei
  Meshes pro Waffe und bleiben stehen.
- **Animation bleibt am Modell.** `keep` schuetzt Schlitten, Magazin, Kammer,
  Vorderschaft, Ladehebel, Laufbuendel, Sprengkopf, Muendungsfeuer und die
  Gurtglieder. Alles andere haengt nur an seinem Elternteil und darf gebatcht
  werden; Sichtbarkeit kommt aus der Knotenkette (Gurtglieder, Blitz, Sprengkopf).
- **Muendungsfeuer je Instanz.** Die Blitzfarbe steckt nicht mehr im
  (geteilten) Material, sondern in `userData.flashColor` am Blitzknoten und
  wird als Instanzfarbe gesetzt - additiv gemischt ist die Reihenfolge egal.

Ein Fund: **`BatchedMesh` verlangt in einer Klasse einheitlich indizierte
Geometrien.** Die Waffen mischen indizierte Boxen/Zylinder mit nicht
indizierten Extrusionen und gemergten Quadern; `prepareWeaponGeometry` macht
daraus einheitlich "nicht indiziert" (etwas mehr Vertices, ein Draw-Call).

**Messung** (`pnpm audit:drawcalls`):

| Szene | nach Schritt 3 | nach Schritt 4 |
| --- | --- | --- |
| allein (`?bots=0`) | 88 DC | **88 DC** |
| drei Bots | 135 DC | **104 DC** |
| acht Bots (`?bots=8`) | 190 DC | **133 DC** |

Ziel unter 80 ist damit noch nicht erreicht. Was laut Zaehlung uebrig bleibt:
je Figur drei Sprites (Name, Leben, Bodenring = ~27 DC bei neun Figuren), Loot
(Schritt 5), Bauteile (Schritt 6) und die Umgebung.

## Schritt 6 und der Feinschliff (erledigt 2026-12-22)

**Bauteile instanziert** (`building/PieceBatch.ts`): je Bauteilart und
Schadensstufe ein `InstancedMesh` - hoechstens neun, angelegt erst beim ersten
Teil dieser Art. Vorher war jede Wand eine Gruppe mit eigenem Mesh **und
eigenem Material** (Farbe und Schadensstufe steckten darin). Die Stufe bleibt
ein eigener Pott statt einer Instanzfarbe, weil gelb/rot *Emissive* sind - das
laesst sich je Instanz nicht setzen; der Wechsel passiert beim Treffer, nicht
pro Frame. Die Einrast-Animation steckt in der Matrix.

**Bodenringe in den Figuren-Batch** (`ring`-Klasse, fuenfter Batch): die
Teamfarbe kommt als Instanzfarbe. Das leichte Glimmen des Rings entfaellt
dafuer - die Farbe bleibt.

**Schattenkarte gedrosselt** (`world/WorldSetup.ts`,
`SHADOW_BAKE_INTERVAL` 200 ms): acht bauende Bots machten den Bestand vorher
*jeden* Frame schmutzig, also wurde die ganze Szene dauerhaft ein zweites Mal
gezeichnet. 200 ms Abstand ist bei einem Standbild nicht zu sehen.

Ein Fund: eine neue **Schadensstufe** darf kein Schatten-Rebake ausloesen - sie
aendert nur Farbe und Emissive. Vorher meldete `upsert` jede Stufenaenderung
als Bestandsaenderung; bei acht Bots, die sich gegenseitig die Waende
beschiessen, war das fast jeder Frame.

**Messung** auf frischem Server (eigene Port-Instanz, damit die Zahlen nicht
von zufaellig verbauten Runden abhaengen):

| Szene | Start des Umbaus | jetzt |
| --- | --- | --- |
| allein (`?bots=0`) | 101 DC | **88 DC** |
| drei Bots | 231 DC | **97 DC** |
| acht Bots (`?bots=8`) | 363 DC | **131 DC** (Bau-Bursts bis ~240) |

**Warum 80 noch nicht steht.** Der Boden ist die Umgebung: schon **allein**
kosten Szene plus Composer 88 Draw-Calls, davon ~48 fuer Gelaende, Vegetation,
Requisiten, Truhen und Bauwerke der Karte. Figuren und Waffen sind zusammen nur
noch ~13 DC (neun Figuren). Unter 80 geht erst, wenn die Umgebung selbst
weiter verschmilzt: `ChestBatch` (8 `InstancedMesh`), Vegetation (9),
`WorldProps` (19) und die fuenf Gelaende-Reihen. Das ist ein eigener Umbau -
und die naechsten Kandidaten sind die zwei Sprites je Figur
(Namensschild/Lebensbalken), die einen Atlas plus Shader braeuchten.

## Architektur

```
CharacterRig (unveraendert: Gelenke, IK, Glyder)
   └─ registriert "Parts": { geometry, klasse, knoten, lokale Matrix }
RigBatch: 4 BatchedMeshes (cloth | trim | metal | glow) fuer ALLE Figuren
   └─ pro Frame: node.matrixWorld * lokal -> setMatrixAt
```

- **Die Gelenke bleiben `THREE.Group`.** `CharacterAnimator`, `poseArm()` (IK),
  `updateGlider()` und `setLook()` funktionieren unveraendert; nur die
  Blatt-Meshes verschwinden.
- **`CharacterRigParts.box()/cylinder()`** registrieren kuenftig einen Part
  statt ein `THREE.Mesh` zu bauen. Sechs Aufrufstellen setzen danach
  `rotation` (`buildShoulders`: `top`, `low`, Niete, `fin`, `pad`) - diese
  Drehung muss **vorher** in die lokale Part-Matrix (oder die Geometrie)
  wandern; die Methode bekommt dafuer einen `rotation`-Parameter.
- **Materialklassen** (je eine `MeshStandardMaterial`-Instanz fuer *alle*
  Figuren):
  | Klasse | Inhalt | Material |
  | --- | --- | --- |
  | `cloth` | primary, secondary, boots | `vertexColors`, roughness 0.7, metalness 0.1 |
  | `trim` | trim (Guertel, Helmrand, Schulterleisten) | weisse Vertex-Farbe, Farbe je Instanz (Skin/Team) |
  | `metal` | metal, Visierrahmen | `vertexColors`, roughness 0.32, metalness 0.9 |
  | `glow` | visor, accent, Rucksack-Leuchten | `vertexColors` + Emissive aus Vertex-Farbe (`onBeforeCompile`: `totalEmissiveRadiance = emissive * vColor`) |
  Die Farben kommen als Vertex-Farben aus dem Skin; Glow-Farben duerfen ueber
  1.0 liegen (das Composer-Ziel ist HalfFloat, Bloom greift wie bisher).
- **Teamfarbe** aendert nur die `trim`-Teile: entweder eigene Klasse `trim`
  (dann 4 Batches) oder `setColorAt()` je Instanz. Hit-Glow (`setHitGlow`)
  skaliert `emissiveIntensity` - bei einem geteilten Material wird daraus ein
  Uniform-Wert fuer alle; Alternative: Glow-Intensitaet je Instanz ueber die
  Vertex-Farbe nachziehen (nur die Instanzen des getroffenen Spielers neu
  schreiben - wenige `setColorAt`-Aufrufe pro Treffer).
- **Waffen** genauso, aber **Materialien behalten** (Stahl/Polymer/Holz haben
  Texturen, die man in der Egoansicht sieht): ein `BatchedMesh` je
  Waffenmaterial (~6). Bewegte Teile (Schlitten, Magazin, Kammer, Gurt,
  Muendungsfeuer) bleiben Knoten in der Hierarchie; ihre Geometrie liegt im
  Batch, die Matrix kommt pro Frame aus dem Knoten.
- **Loot** (12 Items x 6 Meshes) ist der naechste Kandidat: Ring + Halo + Item
  in zwei bis drei Batches.

## Reihenfolge fuer die naechste Session

0. ~~**Spike zuerst (30-60 min)**~~ - **erledigt 2026-12-22**, siehe oben.
   `setColorAt` greift ohne `vertexColors`; der Emissive-Trick traegt. Kein
   Zurueckfallen auf gebackene Vertex-Farben noetig.
1. ~~`client/src/entities/RigBatch.ts`~~ - **erledigt 2026-12-22** (370 Zeilen;
   Materialien und Geometrie-Helfer ausgelagert, `pnpm test:rigbatch` gruen).
2. ~~`CharacterRigParts` auf Part-Registrierung~~ - **erledigt 2026-12-22**
   (inkl. `trim`-Klasse, Rucksack in eigener Datei).
3. ~~`PlayerEntity`: Sichtbarkeit, Teamfarbe, `dispose()`~~ - **erledigt
   2026-12-22**; zusaetzlich `setBodyVisible()` fuer die Egoperspektive.
4. ~~`WeaponMeshFactory`/`WeaponAttachment`: Waffen-Batches je Material~~ -
   **erledigt 2026-12-22** (sieben Batches, Animation weiter ueber die Knoten).
5. `LootEntity`/`LootSync` auf einen Loot-Batch umstellen (optional, ~15 DC).
6. ~~**Bauteile** (`building/BuildingView.ts`): ein `InstancedMesh` je
   Bauteiltyp~~ - **erledigt 2026-12-22** mit `building/PieceBatch.ts`
   (je Art **und Schadensstufe**, weil gelb/rot Emissive sind).
7. Messen, Doku nachziehen (`docs/05-grafik.md`, `docs/19-hinweise.md`,
   README-Tabelle), `AGENTS.md`-Bestandsliste pruefen.

## Fallstricke (aus diesem Repo)

- **Puffergroessen sind fest:** `new BatchedMesh(maxInstances, maxVertices,
  maxIndices, material)`. Bei Skin-Wechsel (`setLook`) neue Geometrien
  registrieren, bei Spielerwechsel `deleteInstance`. `optimize()` nur selten
  aufrufen (kostet CPU).
- **`perObjectFrustumCulled` an lassen** (Standard), `sortObjects` nur
  abschalten, wenn Transparenz nicht stoert - sonst zeichnet der Batch immer
  alles.
- **`matrixWorld` muss aktuell sein**, bevor Matrizen geschrieben werden:
  im Frame vor dem Schreiben `rig.group.updateWorldMatrix(true, true)`
  (der Renderer aktualisiert sonst erst spaeter).
- **Keine Schatten:** Figuren werfen keine (`castShadow = false`), weil die
  Schattenkarte statisch ist. Waffen setzen heute `castShadow = true`
  (`MeshParts.box()`) - beim Batchen bewusst entscheiden und in
  `refreshShadows()`-Logik nichts kaputt machen.
- **400-Zeilen-Grenze** (`AGENTS.md §2`): `RigBatch`, `WeaponBatch`,
  `PieceBatch` als eigene Dateien, kein Anhaengen an `CharacterRig` (263 Zeilen)
  oder `BuildingView` (200 Zeilen).
- **Vertex-Farben > 1.0** sind erlaubt und erwuenscht (Bloom). Nicht auf
  `Uint8`-Farben zurueckfallen.

## Werkzeuge fuer die Session

**Was auf dem Testbild was ist** (`client/spike/rig-batch.png`): Die breite
helle Flaeche beim rechten Charakter ist das **offene Gleitschirmsegel**
(2,54 m Spannweite, `GLIDER_SAIL` in `CharacterBackpackParts`) - kein
verzerrtes Kopfteil. Es steht deshalb als letzte Figur, damit es nicht ueber
die Nachbarn liegt; Kopfteile sind hoechstens 0,26 m breit. `pnpm spike:rig`
schreibt die Zahlen dazu in den Bericht (sichtbare Ringe, Spannweite), und
`pnpm test:rigbatch` prueft, dass keine Instanz eine ungleichmaessige
Skalierung hat (das waere das Zeichen fuer doppelt eingerechnete
Eltern-Skalierung) und dass eine ausgeblendete Figur auch ihren Ring verliert.

```bash
pnpm dev                                    # Server + Client (Ports 2567 / 5173)
pnpm audit:drawcalls                        # Standard-URL, Median/Mittel/p95
pnpm audit:drawcalls "http://localhost:5173/?name=Audit&bots=8"   # Extremfall
pnpm test:meshcount                         # Meshes je Waffe/Figur/Truhe
pnpm census:world                           # was ein Seed baut
pnpm spike:batch                            # BatchedMesh-Spike: Messwerte + Vergleichsbild
pnpm test:rigbatch                          # RigBatch ohne Browser (Matrix/Farbe/Puffer)
```

`scripts/draw-call-audit.mjs` startet selbst headless Chrome/Edge (Pfad ueber
`CHROME_PATH` ueberschreibbar), liest `window.__arena.metrics().drawCalls` und
listet die Meshes je Szene-Teil. Frames mit neu gebackener Schattenkarte
erscheinen in p95/max - das ist erwartet, kein Fehler.

Sichtpruefung ohne Handarbeit: `Page.captureScreenshot` ueber das
DevTools-Protokoll; vorher per `document.createElement('style')` die HUD-Ebenen
ausblenden (`body > *:not(canvas){display:none}`). Achtung: `ChestBatch` und
`BarrelView` schreiben ihre Instanzmatrizen **jeden Frame** neu - ein
nachtraegliches Verschieben per `setMatrixAt` wird sofort ueberschrieben.

## Definition of Done

- [x] Figuren und Waffen gebatcht: 8 Bots auf frischem Server **131** statt
      363 Draw-Calls (Figuren + Waffen zusammen ~13). Das Ziel „unter 80"
      wurde bewusst nicht weiter verfolgt, siehe Entscheidung unten.
- [x] Sichtpruefung: Laufen, Springen, Zielen (Arme an der Waffe), Visier- und
      Akzent-Gluehen, Teamfarben, Rucksack-Leuchten, Glyder, Waffe sitzt in der
      Hand, Schlitten/Magazin/Kammer/Gurt animieren, Tote und Getarnte
      verschwinden.
- [x] `pnpm typecheck`, `pnpm lint:size`, `pnpm test:meshcount`, `pnpm test`,
      `pnpm build` gruen.
- [x] Doku nachgezogen, Commit-Text nennt die gemessenen Zahlen vorher/nachher.

## Entscheidung zum Abschluss (2026-12-22)

Nach der Messung entschieden: **kein weiterer Umbau an der Umgebung.**
Schattenkarte und Namensschilder/Lebensbalken bleiben wie sie sind - im hohen
Gras und hinter Waenden (Tarnung) verschwinden sie weiterhin. Stand:
**88 / 97 / 131** Draw-Calls (0 / 3 / 8 Bots, frischer Server).

Das urspruengliche Ziel „unter 80" wird nicht weiter verfolgt, weil allein
Szene und Composer 88 kosten. Wer die Zahl spaeter doch braucht, hat hier die
Kandidaten nach Aufwand: `ChestBatch` (8 `InstancedMesh`), Vegetation (9),
`WorldProps` (19), Gelaende-Reihen (5), Namensschild/Lebensbalken je Figur
(2 - braucht einen Atlas plus Shader).

## Wenn `BatchedMesh` nicht traegt

Rueckfallebene in dieser Reihenfolge:
1. **Ein `SkinnedMesh` je Figur und Materialklasse** (starre Gewichtung): 3
   Draw-Calls je Figur, Animation ueber `Bone`-Objekte, die die heutige
   Gelenkstruktur 1:1 ersetzen (`Bone` erbt von `Object3D`, der Animator merkt
   keinen Unterschied).
2. **LOD:** volle Figur nur bis ~30 m, darueber eine verschmolzene Silhouette
   (1 Mesh je Figur, Vertex-Farben). Kostet am wenigsten Umbau, hilft aber nur
   bei weit entfernten Spielern.
