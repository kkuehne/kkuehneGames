# Grafik-Pipeline

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [04-klassen.md](04-klassen.md) · weiter: [06-welt.md](06-welt.md)

EffectComposer, Bloom, Tonemapping, Schatten, Sichtweite, prozedurale Texturen und der Himmel.

Gerendert wird nicht mehr direkt, sondern durch einen `EffectComposer`:

```
Szene ──RenderPass──► HDR-Ziel (HalfFloat, 4× MSAA) ──UnrealBloom──► OutputPass ──► Bildschirm
```

- **Bloom** (`UnrealBloomPass`, Stärke 0,55 · Radius 0,62 · Schwelle 0,85) ist
  bewusst dezent: Es glühen Tracer, Mündungsfeuer, Explosionen, Loot-Ringe,
  die goldene Truhe und die Goldkanten des Turms – nicht die ganze Arena.
  Dafür bekommen diese Materialien HDR-Farben (Wert > 1), alles andere bleibt
  darunter. Der Bloom rechnet auf **halber Fenstergröße** (`BLOOM_SCALE`):
  ein Glow hat keine Details, die fünf Durchgänge kosten so ein Viertel der
  Pixel.
- **Tonemapping**: `ACESFilmicToneMapping` mit Belichtung 1,0, angewendet im
  `OutputPass`. Die Zwischenziele bleiben linear, deshalb brennen Lichter weich
  aus, statt hart zu klippen.
- **Pixeldichte**: `renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))`
  (`MAX_PIXEL_RATIO`). Ein 4K-Laptop mit Faktor 2 würde sonst viermal so viele
  Pixel rechnen wie ein 1080p-Schirm; 1.5 hält Kanten sauber und kostet
  deutlich weniger GPU-Zeit.
- **Schatten**: `PCFSoftShadowMap`, eine Sonne mit **1024er-Karte** und einem
  Fenster von ~155 m, das dem Spieler nachwandert (`WorldRenderer.setShadowFocus`).
  `renderer.shadowMap.autoUpdate = false`: die Karte wird nur neu gezeichnet,
  wenn `RenderPipeline.refreshShadows()` es anfordert – also bei Kartenstart,
  gebauten oder zerstörten Teilen, neuen Truhen, nachgeladenen Chunks und wenn
  das Fenster weitergeschoben wurde. Das spart einen kompletten Renderdurchgang
  pro Frame. Folge: Figuren, Explosiv-Fässer und Loot **werfen keinen Schatten**
  mehr (ein Standbild würde sie am Startpunkt festfrieren).

## Sichtweite

`camera.far` ist **230 m** und endet genau dort, wo der Nebel voll deckt
(`fogNear` 150 → `fogFar` 230). Was geclippt wird, ist vorher schon
Horizontfarbe – man sieht keinen Schnitt. Die Wolken reisen mit der Kamera
(70–160 m, 80–135 m hoch), damit sie innerhalb dieser Grenze bleiben.

## Was ein Draw-Call ist – und wie wir sie bündeln

Jedes Mesh mit eigenem Material ist ein Draw-Call. Die Regel im Client lautet
deshalb: **was sich nicht gegeneinander bewegt, wird verschmolzen; was sich nur
in der Lage unterscheidet, wird instanziert.**

| Was | Technik | Draw-Calls |
| --- | --- | --- |
| Bauwerke der Karte (378 Boxen) | je Material `mergeGeometries` (`map/WorldStructures.ts`) | ~14 |
| Requisiten (Felsen, Bäume, Kisten, Fässer) | `InstancedMesh` je Bauart (`map/WorldProps.ts`) | 7 |
| Pflanzen und hohes Gras (12.754 Stück) | `InstancedMesh` je Art (`graphics/FoliageBuilder.ts`) | 9 |
| Gelaende (25 Chunks) | je Reihe verschmolzen (`world/TerrainBatch.ts`) | 5 |
| Sprungpads (15) | zwei `InstancedMesh` (`world/JumpPadView.ts`) | 2 |
| Explosiv-Fässer | vier `InstancedMesh` (`entities/BarrelView.ts`) | 4 |
| Truhen (22) | acht `InstancedMesh` (`loot/ChestBatch.ts`) | 8 |
| Figur (Skin, Rucksack, Ring, 55 Teile) | fünf `BatchedMesh` je Materialklasse (`entities/RigBatch.ts`) | **5** (alle Figuren zusammen) |
| Waffe in der Hand (4–80 Teile) | sieben `BatchedMesh` je Material, Animation über Knoten (`weapons/WeaponBatch.ts`) | **7** (alle Waffen zusammen) |
| Bauteile (Wand/Boden/Rampe) | je Art **und Schadensstufe** ein `InstancedMesh` (`building/PieceBatch.ts`) | **≤ 9** (alle Bauteile zusammen) |

**Gelaende in Reihen.** Ein Chunk ist 64 m breit, sichtbar sind 5 × 5. Jeder
Chunk als eigenes Mesh kostete 25 Draw-Calls für ein Material. `TerrainBatch`
verschmilzt die fünf Chunks einer Reihe zu einer Geometrie – läuft der Spieler
nach Norden, wird genau eine Reihe neu gebaut (Millisekunden), die anderen vier
bleiben liegen.

**Truhen und Fässer instanziert.** Beide bestanden vorher aus einer Gruppe mit
fünf bis acht Meshes *pro Exemplar* und eigenen Materialien. `ChestBatch` und
`BarrelView` schreiben nur noch Instanzmatrizen: Der animierte Deckel steckt in
der Matrix, das Leuchtfeuer der goldenen Truhe schwebt über eine einzelne
Matrix pro Frame. Die Farben der Truhenbaender liegen als Vertex-Farben in der
Geometrie – deshalb genügen zwei Materialien (Holz, Metall).

**Figuren.** Die Gelenkkette (`hips` → `torso` → `head`, Arme, Knie) bleibt
`THREE.Group`, weil jedes Gelenk seine eigene Transformation braucht. Die
Teile selbst existieren nicht mehr als Mesh: `CharacterRigParts` baut nur noch
Geometrien und meldet sie mit Gelenk und lokaler Matrix beim `RigBatch` der
Szene an. Vier Materialklassen – `cloth`, `trim`, `metal`, `glow` – ergeben
**vier Draw-Calls für alle Figuren zusammen**, egal wie viele Bots laufen. Pro
Frame schreibt `writeMatrices()` `node.matrixWorld × local` je Teil; das
Instanz-Culling blendet Teile außerhalb des Bildes aus.

Zwei Feinheiten: `trim` ist eine eigene Klasse, weil die Teamfarbe diese Teile
*ersetzt* statt sie zu tönen (weiße Vertex-Farbe, Farbe je Instanz). Und das
Emissive der `glow`-Teile kommt aus der Vertex-Farbe
(`totalEmissiveRadiance = emissive * vColor`), damit Visier, Akzentleisten und
Rucksack-Lampen ihre HDR-Farbe behalten und der Bloom greift; das
Treffer-Glühen skaliert nur die Instanzfarben des getroffenen Spielers.

**Waffen.** Die Modelle selbst bleiben, wie die Builder sie bauen; beim
Anmelden wandert jedes Blatt-Mesh mit *geteiltem* Material in den
`WeaponBatch` (Stahl, Gunmetal, Polymer, Gummi, Holz, Messing,
Mündungsfeuer). Das geht nur, weil die Oberflächen-Materialien jetzt **einmal**
gebaut und von allen Trägern benutzt werden (`sharedWeaponMaterials()`);
träger-eigen bleiben nur die animierten (`lens`, `core`, `heat`,
`barrelGlow`, `warhead`) und die Akzentfarbe. Die Animation fasst weiterhin
Knoten an (Schlitten, Magazin, Kammer, Ladehebel, Laufbündel, Gurt), die
Sichtbarkeit kommt aus der Knotenkette – Gurtglieder verschwinden beim Feuern,
der Mündungsblitz blitzt kurz auf. Seine Farbe steckt als Instanzfarbe im
Batch (additiv gemischt, Reihenfolge egal).

**Bauteile.** Eine Wand war vorher eine Gruppe mit eigenem Mesh und eigenem
Material – Farbe *und* Schadensstufe steckten darin, also ein Draw-Call pro
Bauwerk. `PieceBatch` fasst je Bauteilart und Stufe alle Teile in einem
`InstancedMesh` zusammen; die Stufe bleibt ein eigener Topf, weil gelb und rot
Emissive sind und sich nicht je Instanz setzen lassen. Der Wechsel passiert
beim Treffer, nicht pro Frame. Die Einrast-Animation steckt in der Matrix –
eine von Bots zugebaute Festung kostet damit neun Draw-Calls statt einer pro
Wand.

## Texturen ohne Bilddateien

`TextureFactory` zeichnet vier Oberflächen auf ein Canvas (512 px) und leitet
aus einer Höhenkarte per Sobel eine Normalenkarte ab; dazu kommt eine
Rauheitskarte:

| Fläche | Muster | Material |
| --- | --- | --- |
| **Beton** | 4×4 Platten, Fugen, Ölflecken, feines Korn | metalness 0,04 · roughness 0,95 |
| **Metall** | gewellte Containerwand, Rahmen, Nieten, Kratzer, Rost | metalness 0,82 · roughness 0,42 |
| **Holz** | Planken mit Maserung und Ästen, Taktik-Schablone „ARENA" | metalness 0,06 · roughness 0,82 |
| **Gold** | gebürstetes Gold, klare Reflexe | metalness 1,0 · roughness 0,26 |

Die UVs der Boxen werden in `ArenaBuilder` auf Weltmaß skaliert (eine Kachel =
2–4 m). Deshalb sitzt die Textur auf einem 14-m-Deck genauso dicht wie auf
einem 0,6-m-Pfeiler.

## Himmel und Umgebung

`EnvironmentBuilder` baut `THREE.Sky` in einer eigenen Szene auf, backt sie mit
dem `PMREMGenerator` zu einer Environment-Map und setzt sie als
`scene.environment` (Intensität 0,62). Metall, Gold und die Waffen spiegeln
damit den echten Himmel. Der sichtbare Hintergrund ist ein prozeduraler
Sommerhimmelsverlauf mit hoher Sonne, tiefblauem Zenit und heller
Horizontkante – er bleibt unter der Bloom-Schwelle, damit nicht der ganze
Himmel milchig aufleuchtet. Ein linearer Nebel (150 → 240 m) gibt der
480-m-Welt Tiefe und deckt sich mit der Sichtweite der Kamera.

Darüber ziehen **große, stilisierte Wolken**: 20 Cumulus-Cluster aus je 5–8
abgeflachten Kugeln, alle in einem `InstancedMesh` (ein Draw-Call). Sie sind
mit `MeshBasicMaterial` bewusst flach und leicht blau getönt, driften langsam
über den Himmel und bleiben unter der Bloom-Schwelle. Die Sonnenrichtung aus
dem Himmel steuert auch das Richtungslicht, Schatten und Glanz liegen also auf
derselben Seite.

## Waffen-Texturen und Gegenlicht

Die Handwaffen benutzen eigene, feine PBR-Karten - die Welt-Texturen sind auf
Meter ausgelegt, eine Waffe ist deutlich kleiner.

| Karte | Inhalt |
| --- | --- |
| rushedSteel | feine waagerechte Schleiflinien, breitere Buendel, stumpfe Gebrauchsspuren, groessere Rauheitsflecken (polierte vs. matte Zonen) |
| 	acticalPolymer | feine Griffkoernung (2-4 px), Formnaehte, kurze Riefen |
| darkSteel | dieselbe Buerstung feiner und matter, staerkere Gebrauchsspuren - fuer Gehaeuse und Laufmantel, die fast schwarz sind |

TextureFactory.weaponMaps() zeichnet beide einmal und teilt sie: jede
WeaponMaterials-Instanz (je Traeger) erzeugt nur eigene Materialien, nicht
eigene Texturen. Stahl und Gunmetal tragen Bump und Rauheit der Stahlkarte,
Polymer und Gummi die Koernung. Messing (Patronen) liegt bei metalness 0,92
und roughness 0,18 - es spiegelt den Himmel als harter, kleiner Glanzpunkt.

Das Modell selbst bekommt plastische Kleinteile: **Lueftungsschlitze** im
Laufmantel (dunkler Schlitz plus Stahllippe), **Schraubenkoepfe mit Schlitz**
an den Gehaeuseseiten und eine **fein gerippte Picatinny-Schiene**
(Grundplatte, Seitenlippen, Rippen quer auf jedem Zahn). Schrauben, Schlitze
und Schienenzaehne werden je Baugruppe zu **einer** Geometrie verschmolzen
(mergeGeometries) - sonst waeren es schnell dreissig Draw-Calls pro Waffe.

Damit die Strukturen ueberhaupt Licht fangen, hat die Szene neben der warmen
Sonne ein **kuehles Gegenlicht** (WorldRenderer.buildLights, 1,15, ohne
Schatten): es streicht schraeg ueber die dunklen Waffenflaechen und macht
Schleiflinien und Koernung als Kante sichtbar. Die Umgebungskarte der Waffen
ist dafuer ebenfalls heller und kontrastreicher (Himmel, warme Horizontlinie,
dunkler Boden, harter Sonnenfleck).
