# Plan: Figuren und Bauteile batchen (Draw-Calls unter 80)

Stand: 2026-12-22 · **Vorbereitung fuer die naechste Session** (noch nicht umgesetzt).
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

## Architektur

```
CharacterRig (unveraendert: Gelenke, IK, Glyder)
   └─ registriert "Parts": { geometry, klasse, knoten, lokale Matrix }
RigBatch (neu): 3 BatchedMeshes (cloth | metal | glow) fuer ALLE Figuren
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
  | `cloth` | primary, secondary, trim, boots | `vertexColors`, roughness 0.7, metalness 0.1 |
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

0. **Spike zuerst (30-60 min):** in einer Wegwerf-Seite pruefen, ob in three
   0.169 `BatchedMesh` + `setColorAt` mit `MeshStandardMaterial` (ohne
   `vertexColors`) wirklich faerbt, und ob der Emissive-Trick aus Vertex-Farben
   mit Bloom aussieht wie heute. Wenn `setColorAt` nicht greift: Vertex-Farben
   fest in die Geometrie backen (dann je Skin eine Geometrie-Variante, ~4x
   mehr Geometrien, aber gleiche Draw-Call-Zahl).
1. `client/src/entities/RigBatch.ts` (neu, < 250 Zeilen): Puffer, `addRig`,
   `removeRig`, `writeMatrices`, `setVisible`, `setColor`, `dispose`.
2. `CharacterRigParts` auf Part-Registrierung umstellen, `CharacterRig`
   erzeugt die drei Batches und haengt sie in `this.group`; der
   `mergeSiblingMeshes`-Aufruf in `CharacterRig` entfaellt dann.
3. `PlayerEntity`: Sichtbarkeit (tot/getarnt/LOD) ueber `setVisibleAt`,
   Teamfarbe ueber `setColorAt`/`setColor`, `dispose()` raeumt die Instanzen ab.
4. `WeaponMeshFactory`/`WeaponAttachment`: Waffen-Batches je Material,
   Animation weiter ueber die Knoten (`slide`, `magazine`, `bolt`, `pump`,
   `charge`, `belt.links`, `warhead`, `flash`).
5. `LootEntity`/`LootSync` auf einen Loot-Batch umstellen (optional, ~15 DC).
6. **Bauteile** (`building/BuildingView.ts`): dort entsteht heute je Bauteil
   eine Gruppe mit **eigenem Mesh und eigenem Material**. Baut ein Bot viel,
   steigt die Zahl entsprechend (Spitzenframes mit 8 Bots: bis 722 DC). Fix:
   ein `InstancedMesh` je Bauteiltyp (Wand/Boden/Rampe) + `setColorAt` fuer die
   Schadensstufe (gelb/rot), Matrix bei Platzierung/Zerstoerung aktualisieren.
   Keine Animation, kein Rig - der einfachste grosse Gewinn nach den Figuren.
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

```bash
pnpm dev                                    # Server + Client (Ports 2567 / 5173)
pnpm audit:drawcalls                        # Standard-URL, Median/Mittel/p95
pnpm audit:drawcalls "http://localhost:5173/?name=Audit&bots=8"   # Extremfall
pnpm test:meshcount                         # Meshes je Waffe/Figur/Truhe
pnpm census:world                           # was ein Seed baut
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

- [ ] `pnpm audit:drawcalls "http://localhost:5173/?name=Audit&bots=8"` zeigt
      einen Median **unter 80**.
- [ ] Sichtpruefung: Laufen, Springen, Zielen (Arme an der Waffe), Visier- und
      Akzent-Gluehen, Teamfarben, Rucksack-Leuchten, Glyder, Waffe sitzt in der
      Hand, Schlitten/Magazin/Kammer/Gurt animieren, Tote und Getarnte
      verschwinden.
- [ ] `pnpm typecheck`, `pnpm lint:size`, `pnpm test:meshcount`, `pnpm test`,
      `pnpm build` gruen.
- [ ] Doku nachgezogen, Commit-Text nennt die gemessenen Zahlen vorher/nachher.

## Wenn `BatchedMesh` nicht traegt

Rueckfallebene in dieser Reihenfolge:
1. **Ein `SkinnedMesh` je Figur und Materialklasse** (starre Gewichtung): 3
   Draw-Calls je Figur, Animation ueber `Bone`-Objekte, die die heutige
   Gelenkstruktur 1:1 ersetzen (`Bone` erbt von `Object3D`, der Animator merkt
   keinen Unterschied).
2. **LOD:** volle Figur nur bis ~30 m, darueber eine verschmolzene Silhouette
   (1 Mesh je Figur, Vertex-Farben). Kostet am wenigsten Umbau, hilft aber nur
   bei weit entfernten Spielern.
