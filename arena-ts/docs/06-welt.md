# Offene Welt: 480 x 480 m aus einem Seed

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [05-grafik.md](05-grafik.md) · weiter: [07-werkzeugkarte.md](07-werkzeugkarte.md)

Landschaft, Festungen, Felsbogen, Plateau-Arena, Wasser, Sprungpads, hohes Gras, Faesser, Kompass und die 30-Hz-Interessen-Zonen.

Die gespielte Welt ist keine reine 120-m-Arena mehr. `shared/world/WorldGenerator.ts`
baut aus **einem** `mapSeed` eine offene Landschaft mit Seen, Huegeln, Bergen,
vier Festungen und der 120-m-Plateau-Arena im Zentrum. Server (Rapier) und
Client (Three.js) rufen dieselbe Funktion auf - dieselbe Hoehe, dieselben
Mauern, dieselben Truhen.

```
generateOpenWorld(seed)              shared/world/WorldGenerator.ts
  sampleOpenHeight(x, z)             Multi-Oktaven-Noise (5 Oktaven + Ridged)
  pickSites                          4 Bauplaetze, flachster Punkt im Umkreis
  TerrainGenerator (shaper)          241 x 241 Stuetzpunkte, 2-m-Zellen
  flattenArea(site, 30 m, 16 m)      Festungsplateaus auf Gelaendehoehe
  buildFortress                      Mauern, Tuerme, Tor, Wehrgang, Bruecken,
                                     Bergfried, Rampen, 4 goldene Truhen
  buildJumpPads                      Festungs-, Berg-, Seeufer- und Felsbogen-Pads
  buildRockArch                      Felsring, Krone, Holzbruecke, goldene Truhe
  buildTreehouseVillage              3-4 Baumhaeuser, Haengebruecken, Aufstiegs-Rampe
  generateBarrels                    dynamische Explosiv-Faesser
```

## Landschaft

| Zone | Hoehe | Farbe im Client |
| --- | --- | --- |
| **See** | unter 0 (bis -14 m) | dunkler Sand/Schlamm, Wasserflaeche bei y = 0 |
| **Sandstrand** | 0 - 1,8 m | heller Sand |
| **Huegel** | 1,8 - 16 m | saftiges Gras, trockener auf den Kuppen |
| **Fels** | 16 m und steile Haenge | grauer Fels |
| **Schnee** | ab 36 m, nicht an Waenden | weiss |

Zwei Masken verhindern, dass jede Kuppe ein Achttausender wird: Berge entstehen
nur in "Ruecken" (grosse Maske) und nur oberhalb der mittleren Landhoehe. Ein
Testlauf auf Seed 20261220 ergibt rund 11 % Wasser, 61 % Huegel und 28 % Berg -
Seen, Wiesen und Gipfel in einem Bild.

## Festungen

Vier Bauplaetze liegen auf den Diagonalen. `pickSite` sucht je Festung den
flachsten Punkt im Umkreis von 30 m und ebenet ihn auf die **Gelaendehoehe** ein
- eine Bergfestung steht auf ihrem Plateau, nicht auf einem 40-m-Sockel.

Jede Festung (56 x 56 m Grundflaeche):

- **Mauern** 11 m hoch mit Brustwehr, im Sueden das **Tor** mit Torhaus-Tuermen
- **vier Ecktuerme** 16 m, ueber je eine Rampe vom Wehrgang erreichbar
- **Wehrgang** auf der Mauerkrone, zwei Rampen vom Hof hinauf (34 Grad)
- **Bergfried** mit zwei Terrassen (8 m und 16 m) und Goldkanten
- **zwei Bruecken**: Wehrgang-Bruecke zwischen den Nordtuermen und ein Viadukt
  vom Bergfried-Gipfel dorthin
- **vier goldene Truhen** (Gipfel, untere Terrasse, Bruecke, Turm); die
  Waffen darin werden beim Oeffnen zufaellig gewuerfelt

## Chunks im Client

`client/src/world/ChunkManager.ts` teilt die Welt in **64 x 64 m**-Chunks
(480 / 64 = 7,5 - die Randchunks sind halb so breit, das Raster bleibt
quadratisch). Geladen wird ein 5 x 5-Fenster um den Spieler:

- je Chunk ein Gelaende-Mesh mit Biomfarben (`world/TerrainRenderer.ts`)
- je Chunk ein **eigenes Rapier-Heightfield** (`PhysicsWorld.addTerrainRegion`)
- beim Verlassen: Mesh aus der Szene, Collider aus der Physik

Der Server baut stattdessen **ein** globales Heightfield - eine Welt, alle
Spieler. Die Stuetzpunkte liegen auf demselben 2-m-Raster, deshalb treffen
Server-Raycasts und Client-Chunks identisch (`pnpm test:openworld` vergleicht
400 Strahlen).

## Felsbogen: das Wahrzeichen ueber dem Hauptsee

`shared/world/Landmarks.ts` setzt auf ein markantes Bergplateau ueber dem
**groessten zusammenhaengenden See** ein gewaltiges Fels-Ring-Monument:

- **Ring**: 21 Felsbloecke um einen Kreis (Radius 7 m), um X geneigt, mit
  einem offenen **Ringloch** von rund 12 m Durchmesser. Die unteren Bloecke
  fehlen absichtlich - der Bogen ist am Boden **durchlaufbar**.
- **Bogenfuesse**: unter den beiden untersten Ringbloecken sitzen eigene
  Steinsaeulen, die bis auf das Plateau reichen. Kein Seitensegment haengt
  in der Luft; `pnpm test:openworld` prueft die Auflage geometrisch.
- **Krone**: die Oberkante des Rings ist begehbar; eine **goldene LootChest**
  und ein fester Sniper-Spawn stehen ganz oben.
- **Holzbruecke**: von der Krone zu einer Holzplattform, getragen von zwei
  Pfeilern; eine 37-Grad-Rampe fuehrt vom Plateau hinauf.
- **Felsbrocken** ringsum als stilisierte Schachbrett-Klippen.

Die grossen Boegen (Ring, Saeulen, Fuesse) und die Bruecken werfen Schatten -
auch einzelne Zierteile in `WorldRenderer` werden dafuer explizit auf
`castShadow` gesetzt.

Die Platzierung ist deterministisch: `findMainLakeCenter()` sucht per
Breitensuche das groesste Wassergebiet, `pickRockArchSite()` den hoechsten
Gipfel in seiner Naehe (mindestens 1,5 m ueber der Umgebung, 82 m Abstand zu
den Festungen). Das Plateau wird vor dem Kartenentwurf eingeebnet.

Alle Teile sind normale `ArenaBox`-Bausteine und `deck`-Flaechen. Damit baut
`buildMapPhysics()` auf Server und Client **exakt dieselben Rapier-Collider** -
der Bogen ist keine Deko. `pnpm test:openworld` laesst eine Figur hindurchlaufen,
ueber die Rampe steigen und prueft, dass das Ringloch wirklich frei ist.

## Baumhaus-Dorf mit Haengebruecken

`shared/world/TreehouseVillage.ts` setzt auf einen **bewaldeten Huegel** abseits
von Wasser, Festungen, Felsbogen und Arena ein Dorf aus **3-4 grossen
Baumhaeusern**. Die Veranden liegen 12-16 m ueber dem jeweiligen Boden, die
Baumhaeuser stehen im Kreis und haengen als geschlossener Ring aneinander.

```
pickVillageSite        trockener, flacher Huegel (Seed-Zuschlag, kein Zufall)
layoutTreehouses       4 versuchen, sonst 3; Abstand, Wasser, Steilheit geprueft
planRamp               Aufstieg vom Boden: 40 Grad, Fuss auf echter Gelaendehoehe
buildBridge            Planke fuer Planke auf einer Sinuskurve (0,6 m Durchhang)
```

- **Veranda** 5,6 m Radius mit Holzgelander; die Luecken liegen genau dort, wo
  Bruecke oder Rampe ansetzen.
- **Kabine** mit Fachwerk, offener Tuer zur Dorfmitte, Schraegdach, einem rund
  **blau schimmernden Bullauge** an der Rueckwand und kleinen blauen Fenstern.
  In jeder Kabine steht eine **goldene LootChest** (`map.chests`).
- **Krone** aus drei gruenen Ballen ueber dem Dach, der Stamm reicht vom Boden
  bis in die Krone.
- **Haengebruecken** aus einzelnen Brettern (2,4 m breit, 0,52 m lang) mit zwei
  Seilpaaren und Pfosten. Jede Planke ist ein eigenes Bauteil mit **120 HP**:
  `server/src/building/BridgePlankSystem.ts` haelt Collider, Trefferpunkte und
  NavGrid-Zellen, ein Treffer oeffnet die Luecke ueber dem Abgrund.

Die Veranden sind eigene NavGrid-Ebenen (`deck`, `nav: true`), die Planken
machen ihre Zellen begehbar (Referenzzaehlung wie gebaute Boeden). Steigt eine
Bruecke von einer tieferen auf eine hoehere Veranda, verbindet eine Kante die
beiden Ebenen - wie bei einer Rampe. Faellt eine Planke, verschwindet ihr
Collider, ihre Zellen werden gesperrt und alle Clients bekommen
`bridge-plank-destroyed`.

**Respawn** landet immer auf einer Veranda: `treehouseRespawnPoint()` zieht ein
zufaelliges Haus und einen zufaelligen Punkt im Veranda-Ring (0,7 m Abstand zur
Kabinenwand und zur Deckkante, Hoehe = `deckY`). Ohne Dorf (Werkzeugkarte) gilt
weiter der Karten-Spawn.

Optik und Collider kommen aus derselben Datei (`shared/world/TreehousePhysics.ts`);
die Modelle baut der Client (`client/src/world/TreehouseBuilder.ts` plus
`TreehouseCabinBuilder.ts`) und verschmilzt sie je Material. Die Planken sind
**ein** `InstancedMesh` (rund 150 Planken, ein Draw-Call); eine zerstoerte
Planke bekommt Skalierung 0 und ist damit ohne Mesh-Umbau weg. Die Landmarke
`treehouse` traegt das Dorf auf **Kompass** (gruener Ring) und **Minimap**
(gruener Fleck mit Baum-Symbol).

## Tropical-Plateau-Arena im Zentrum

Im Zentrum der offenen Welt steht die gespielte **120 x 120 m Arena**: eine
gestufte Plateau-Landschaft im bunten *Tropical Plateau / Green Hill*-Look.
`shared/map/ArenaLayout.ts` baut sie als normale `ArenaBox`-Daten in den
Kartenentwurf; Server (Rapier), Client (Three.js), NavGrid und LootManager
lesen dieselbe Liste.

```
buildTropicalPlateau(draft, { x: 0, z: 0, baseY })
├── Hauptplateau 60 x 44 m auf 6,3 m      brauner Klippensockel + Rasenkante
├── Nordterrasse 48 x 20 m auf 12,3 m    Felsbogen, Truhe, Palmen
├── Suedterrasse 48 x 20 m auf  9,3 m    Bruecke, Blueten, Blaster
├── Ostterrasse  20 x 32 m auf  8,3 m    Minigun, Palmen
├── Westterrasse 20 x 32 m auf  4,3 m    Rakete, Palmen
├── Hoehlentunnel 9 x 44 m               Boden 0, Decke 4,8, warme Lampen
├── vier Holzbruecken mit Seilgeländern  Hauptplateau <-> Terrassen
├── Bodenrampen                          aussen an die Plateaus
└── Felsbogen (Ring-Tor) 14 m hoch       Krone mit goldener Truhe
```

**Klippen und Rasen.** Jede Ebene besteht aus einem `cliff`-Sockel (braunes
Schachbrett aus Erdbloecken, Fugen als BumpMap) und einer `grass`-Platte, die
rundum 45 cm uebersteht. Die leuchtend gruene Kante markiert begehbare
Plateaus schon von weitem. `TextureFactory` zeichnet beide Oberflaechen als
Canvas: 4 x 4 Steinbloecke mit Rissen, Moos und Fugen bzw. 9.000 kurze Halme
in drei Gruentoene.

**Felsbogen und Truhe.** Auf der Nordterrasse steht ein Ring aus 22
Klippenbloecken (Radius 6,2 m). Der untere Teil fehlt, damit man **durch** den
Bogen laufen kann; die Krone ist ueber eine 36-Grad-Holzrampe begehbar und
traegt eine goldene LootChest. Ein warmer Goldschein in `WorldRenderer` macht
sie aus der Ferne sichtbar.

**Tunnel.** Das Hauptplateau ist um den Tunnel herum in drei Sockel geteilt
(links, rechts, Decke). Der Hohlraum ist ein echter Durchgang auf Bodenhoehe,
mit Holzbalken, Goldlampen und einem Portal an beiden Enden. `pt-tunnel-*`
liegt in der Physik als Wand/Decke, nie als Block im Durchgang.

**Physik und Bots.** Alle Plateaus, Bruecken, Rampen, der Bogen und der Tunnel
sind regulaere `ArenaBox`-Koerper; `buildMapPhysics()` erzeugt auf Server und
Client identische Rapier-Collider. Die Terrassen und Rampen tragen
`nav: true`, deshalb baut `GameRoom` daraus die NavGrid-Ebenen. Die
Startpunkte tragen ihre Deckhoehe (`SpawnPoint.y`) - sonst wuerde der Server
die Figur auf die eingeebnete Basis *unter* die Klippe setzen.
`pnpm test:openworld` laesst eine Figur durch den Tunnel, ueber die
Nordbruecke und die Bogenrampe laufen; `pnpm test:nav` prueft die Bots live.

## Wasser, Schwimmen, Sprungpads

- **Wasser**: eine Ebene bei y = 0 mit Wellen-Textur, glänzend (roughness 0,08,
  metalness 0,35) und halbtransparent - Seen und Kueste sind von weitem zu sehen.
- **Schwimmen**: steht die Figur unter Wasser, laeuft sie mit 52 % Tempo
  (`shared/movement/MovementConfig.ts`). Auftrieb zieht sie an die Oberflaeche,
  Leertaste hebt an, Sprint bringt im Wasser nichts.
- **Sprungpads**: eines vor jeder Festung (zielt auf die naechste), eines im Hof,
  **direkt vor dem Felsbogen** (schiesst durch das Ringloch), bis zu vier auf
  den hoechsten Gipfeln und bis zu drei **am Seeufer**. Ein Absprung schiesst
  32 m/s nach oben und schiebt seitlich; waehrend des Flugs ist die Schwerkraft
  auf 42 % reduziert - ein Sprung traegt rund 100 m weit. Nach einem Pad-Flug
  gibt es keinen Fallschaden; ein normaler Sturz dagegen schon (siehe
  *Rucksaecke und Fallschaden*).

## Hohes Gras und Tarnung

Auf den gruenen Huegeln waechst **dichtes, huftiefes Gras** (1,25 m), und es
ist **kein Zierrat**: wer darin steht, ist fuer Gegner schwer zu sehen.

- **Zonen** (`shared/world/WorldGenerator.ts`): `generateTallGrassZones()`
  wuerfelt aus dem `worldSeed` bis zu 64 zusammenhaengende Flaechen
  (Radius 8-17 m) auf Wiesen zwischen 1,2 m und 17 m Hoehe, nie auf steilen
  Haengen, nie unter Wasser, mit Abstand zu Festungen, Felsbogen und der
  Plateau-Arena. `TallGrassField.contains()` macht daraus eine Kreisabfrage
  mit leicht ausgefranster Kante; **Server und Client rufen dieselbe Funktion
  auf** und sind sich deshalb immer einig, wo das Gras steht.
- **Optik** (`client/src/graphics/TextureFactory.ts` & `FoliageBuilder.ts`):
  eine prozedurale Grasbueschel-Textur mit Alpha-Ausschnitt (dunkelgruen am
  Boden, leuchtend saftig-gruen an den Spitzen) liegt auf zwei **gekreuzten
  Ebenen**; jede Grasflaeche wird mit `THREE.InstancedMesh` gestreut (rund
  15.000 Bueschel, **ein Draw-Call**). Ein kleiner Vertex-Shader
  (`onBeforeCompile`) wiegt die Spitzen im Wind - die Phase kommt aus der
  Instanzposition, damit die Wiese wellt statt im Gleichtakt zu zappeln.
- **Tarnung** (`server/src/rooms/GameRoom.ts`): steht eine Figur (Spieler
  **oder** Bot) in einer Zone und hat seit **2 Sekunden** nicht geschossen,
  setzt der Server `concealed`. Der Client blendet daraufhin fuer Gegner
  `Nameplate3D` und `HealthBar3D` aus; der Getarnte selbst sieht im HUD das
  Badge **„Im hohen Gras getarnt"**. Ein Schuss reisst die Tarnung sofort
  auf.
- **Bots** (`server/src/ai/BotPerception.ts`): `canSpot()` deckelt die
  Entdeckungsreichweite auf **unter 4 m**, solange das Ziel getarnt ist.
  Auf mittlere Distanz gibt es kein Ziel zum Anvisieren - der Zustandsautomat
  faellt auf `PATROL` zurueck, statt in die Wiese zu schiessen. Erst wer
  schiesst, wird wieder auf volle Sichtweite erkannt.

`pnpm test:stealth` prueft Determinismus, Wasser-/Fels-Ausschluss, die
2-Sekunden-Regel und dass Bots getarnte Spieler auf 12 m nicht anvisieren,
auf 3,5 m aber schon. `pnpm test:stealth-live` faehrt denselben Ablauf gegen
einen echten Server: Figur in die Graszone setzen, `concealed` im Schema
lesen, schiessen, Tarnung faellt, zwei Sekunden spaeter ist sie zurueck.

## Explosiv-Faesser, Druckwellen und Rocket-Jumps

Rote Faesser sind **keine Deko**: `server/src/world/BarrelSystem.ts` legt je
Welt bis zu 16 dynamische Rapier-Zylinder an (zwei je Festung, zwei am
Felsbogen, vier am Seeufer, zwei im freien Feld). Der Server ist autoritativ,
der Client spiegelt Position und Rotation aus `state.barrels` und haelt jeden
Koerper als kinematischen Zylinder in seiner lokalen Physik.

- **Treffer** kosten 40 HP; bei 0 HP zuendet das Fass.
- **Druckwelle**: 6,5 m Radius, 58 Basisschaden, Deckungspruefung wie bei
  Raketen. Andere Faesser bekommen einen echten Rapier-Impuls und zuenden im
  inneren Bereich nach (Kettenreaktion, maximal drei Stufen).
- **Rocket-Jump**: `shared/physics/ExplosionImpulse.ts` liefert fuer Spieler,
  Bots und Objekte denselben Wegstoss. Der Client wendet ihn auf die eigene
  Figur an, sobald das `explosion`-Ereignis eintrifft - eine Rakete vor die
  Fuesse katapultiert nach oben, ohne auf den Server zu warten.
- **Bots** fliegen mit: `BotController.applyExplosionImpulse()` addiert die
  Geschwindigkeit und laesst sie schnell abklingen. Kein Fallschaden.

## Struktur-Einsturz per BFS

`BuildingSystem.collapseUnsupported()` laeuft nach jedem zerstoerten Bauteil:

1. Breitensuche ab allen bodennahen Teilen (`gridY === 0`).
2. Kanten sind Nachbarn auf derselben Etage, dieselbe Spalte eine Etage
   hoeher/tiefer und - bei Rampen - die diagonale hohe Kante.
3. Was nicht erreichbar ist, wird sofort entfernt; der Raum zieht Schema,
   NavGrid und Rapier-Collider nach und sendet `build-collapsed`.

Damit faellt eine Bruecke, wenn man ihre Stuetze wegschiesst - auch mehrere
Teile gleichzeitig. `pnpm test:impulse` prueft Stuetze, zweite Stuetze, Rampe
und Kettenreaktion der Faesser.

## Kompass

`client/src/ui/CompassHUD.ts` zeichnet eine Leiste oben im HUD (120 Grad breit):

- Himmelsrichtungen N/NO/O/SO/S/SW/W/NW mit Gradstrichen
- **Mitspieler** als Punkte (Bots rot, Menschen in ihrer Farbe)
- **Festungen** als goldene Rauten mit Entfernung; liegt eine ausserhalb des
  sichtbaren Winkels, klemmt sie am Rand und zeigt mit einem Pfeil dorthin
- **Felsbogen** als offener Goldring mit Label und Entfernung, ebenfalls am
  Rand festgeklemmt
- Sprungpads als kleine cyanfarbene Punkte

Norden ist -Z (wie auf der Minimap), die Leiste dreht mit der Blickrichtung.
Die Textlabels werden kollisionsfrei gesetzt: liegen zwei Marker eng
beieinander, behaelt der **naechste** seinen Text, der weiter entfernte laesst
ihn weg - die Symbole selbst bleiben sichtbar. Die Platzierung ist eine reine
Funktion (`layoutCompassLabels`) und wird von `pnpm test:compass` geprueft.

## Server: 30 Hz und Interessen-Zonen

Die Welt ist sechzehnmal so gross wie die alte Arena. `GameRoom` laeuft deshalb
mit **30 Hz** (`ROOM.simulationHz`) und rechnet Bots nur in der Naehe:

- `updateActivity()` prueft 10 x pro Sekunde, welcher Bot innerhalb von **130 m**
  um einen Menschen steht. Nur die rechnen Sensorik, Zustandsautomat und Physik.
- Ferne Bots schlafen: keine Raycasts, keine Wegfindung, keine Bewegung. Ihr
  Zustand bleibt stehen, der Client merkt nichts davon.
- Die Physik laeuft nur, wenn es etwas zu rechnen gibt (aktive Bots, Projektile,
  Bauteile, Explosiv-Faesser oder Mitspieler). Ein Raum mit nur schlafenden Bots kostet nichts.
- Alle 10 s steht eine Zeile im Log: `30 Hz - 1 Spieler - 2/3 Bots aktiv - ...`
- Testmodus `allBotsActive: true` (Join-Option) schaltet die Zonen ab -
  `pnpm test:nav` prueft damit die Navigation aller Bots.

Bots patrouillieren ausserdem lokal (Ziel 6-22 m um die eigene Position, nicht
mehr in die Kartenmitte geklemmt) und machen einen kurzen Seitenschritt, wenn sie
in einer Mauerecke feststecken.

## Endlos spielen und Bots live

- **Kein Zeitlimit**: ?endless=1 (oder ?round=endless) beim Beitritt. Der
  Server setzt `roundEndsAt` = 0, der Rundentimer ist damit aus und nichts
  wuerfelt die Karte von selbst neu. Im HUD steht dann Runde 1 - Endlos.
  Mit **T** laesst sich der Modus jederzeit umschalten; ein Timer an heisst
  "vier Minuten ab jetzt".
- **Mehr Bots**: ?bots=8 beim Beitritt. Der Wert wirkt jetzt auch, wenn der
  Raum schon existiert - der Client schickt ihn nach dem Verbinden als
  set-bots, der Server legt fehlende Bots nach (versetzt) oder nimmt
  ueberzaehlige samt Kapsel heraus. Mit **+ / -** geht das auch mitten im Spiel
  (0 bis 24). Die Zahl steht als `bots` im Zustand.
- Eine neue Runde per 
ew-round bleibt in beiden Faellen moeglich.

## Was sich sonst geaendert hat

- `WORLD.halfSize` ist 240 (vorher 60). Die 120-m-Werkzeugkarte hat ihre eigenen
  Masse (`MAP.halfSize = 60`) und bleibt fuer `pnpm test:map` erhalten.
- Projektile fliegen bis y = 120 (Berge) und sterben erst unter dem Seegrund.
- Bauteile tragen ihre Standhoehe (`baseY`) jetzt auch in Treffer- und
  Explosionspruefungen - sonst waere eine Rakete 12 m zu tief explodiert.
- Das Schattenfenster der Sonne wandert mit dem Spieler (155 m statt 480 m
  Kantenlaenge), der Nebel reicht bis 240 m - genau so weit wie `camera.far`.
- Die Minimap zeigt Blips bis 200 m.
