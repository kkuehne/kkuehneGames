# Arena TS

Modulares 3D-Multiplayer-Spiel als TypeScript-Monorepo.
**Colyseus** im Backend, **Vite + Three.js** im Frontend, geteilte Konstanten in `shared/`.

## Starten

```bash
cd repos/kkuehneGames/arena-ts
pnpm install       # nur beim ersten Mal
pnpm dev           # Server + Client zusammen
```

Dann im Browser:

| Was | Adresse |
| --- | --- |
| Spiel (Vite) | `http://localhost:5173/` |
| Im LAN | `http://<deine-IP>:5173/` |
| Colyseus-Server | `ws://localhost:2567` (gebunden an `0.0.0.0`) |

Getrennt starten:

```bash
pnpm dev:server    # nur Colyseus auf 2567
pnpm dev:client    # nur Vite auf 5173
```

Der Client verbindet sich automatisch mit `ws://<hostname>:2567` – also derselbe
Rechner, auf dem die Seite geladen wurde. Abweichender Server:
`VITE_SERVER_URL=ws://192.168.0.50:2567 pnpm dev:client`.

### Laptop bleibt wach

`pnpm dev` startet zusätzlich `scripts/keep-awake.mjs`. Solange Server und Client
laufen, blockiert es den Standby (`SetThreadExecutionState` mit
`ES_SYSTEM_REQUIRED`), damit eine laufende Runde nicht mitten im Spiel einschläft.
Der Bildschirm darf weiter ausgehen; mit `pnpm keep-awake -- --display` bleibt er an.

- **Nichts wird dauerhaft umgestellt.** Kein `powercfg`, keine Änderung am
  Energiesparplan: der Request hängt am Prozess und verschwindet mit ihm – auch
  nach Strg+C oder einem Absturz, denn der Helfer prüft alle 20 s, ob sein
  Elternprozess noch lebt.
- `pnpm dev:server` und `pnpm dev:client` bringen den Helfer ebenfalls mit.
- Nur wachhalten, solange bestimmte Prozesse leben (z. B. eine schon laufende
  Instanz): `node scripts/keep-awake.mjs --watch 1234 --watch 5678`.
- macOS nutzt `caffeinate`, Linux `systemd-inhibit`. Fehlt beides, läuft das Spiel
  normal weiter – nur ohne Standby-Schutz.
- Wer nachsehen will, was den Rechner gerade wachhält: `powercfg /requests`
  (braucht eine Administrator-Eingabeaufforderung).

## Lobby: Raeume finden, oeffnen, verlassen

Das Startmenue verbindet nicht mehr starr per `joinOrCreate`, sondern zeigt einen
**Raum-Browser**. Name und Charakter stehen oben, darunter die laufenden Raeume
und das Formular fuer einen eigenen Raum.

| Bereich | Was er zeigt |
| --- | --- |
| **Laufende Raeume** | Liste aller offenen Raeume, alle 3 s nachgeladen: Name, Modus-Badge (**Team** / **FFA**, bei Endlos zusaetzlich `· Endlos`), Spielerzahl **X / 12**, Schloss bei Passwort, `Beitreten` |
| **Neuen Raum oeffnen** | Formular mit Raumname, Rundenmodus (Kill-Limit / Endlos), Friendly-Fire-Schalter und optionalem Passwort |
| **Schnellstart** | Altes Verhalten: der Server sucht einen offenen Raum oder oeffnet einen neuen |
| **Raum verlassen** | Knopf oben links im HUD (Debug-Zone, also auch bei offenem Pausen-Overlay klickbar): trennt die Verbindung und fuehrt zurueck ins Startmenue |

**Spielmodus und Team** stehen oben im Menue - im gewohnten Block: Modus-Chips
("Jeder gegen jeden" / "Team Blau / Team Rot") und darunter die Team-Wahl
(Auto / Team Blau / Team Rot, nur im Teammodus bedienbar). Jede Auswahl gibt es
genau einmal. Der Modus gilt beim Oeffnen eines eigenen Raums; laufende Raeume
behalten ihren eigenen (Badge in der Liste, ein Beitritt aendert ihn nicht).
Im Formular stehen nur Raumname, Rundenmodus, Friendly Fire und Passwort.

Ein passwortgeschuetzter Raum fragt beim Beitritt nach dem Passwort; ein falsches
Passwort lehnt der Server mit Code **4001** ab, die Meldung steht im Startmenue.
`?name=` springt weiterhin direkt hinein (Schnellstart, praktisch fuer Tests und
Lesezeichen).

### Was der Raum veroeffentlicht

`GameRoom.onCreate` nimmt `roomName`, `gameMode`, `endless`, `friendlyFire` und
`password` und legt die oeffentlichen Felder per `this.setMetadata(...)` in die
Raumliste des MatchMakers - **ohne das Passwort**, nur `hasPassword`:

```json
{
  "roomName": "Kuehnes Arena",
  "gameMode": "ffa",
  "endless": true,
  "friendlyFire": false,
  "hasPassword": true,
  "playerCount": 2,
  "maxClients": 12
}
```

`playerCount` zaehlt Menschen (Bots belegen keinen der 12 Plaetze) und wird bei
jedem Join/Leave sowie bei den HUD-Schaltern fuer Endlos und Friendly Fire neu
geschrieben. `password` selbst bleibt im Raum; `GameRoom.onAuth(client, options)`
vergleicht es beim Beitritt (zeichenweise ohne fruehen Abbruch) und bricht mit
`ServerError(4001)` ab, wenn es nicht passt.

**Kein Mensch im Raum heisst: keine Bot-Arbeit.** `updateActivity()` laesst bei
null Menschen alle Bots schlafen (kein Zustandsautomat, keine Sensorik, keine
Wegfindung, kein Physikschritt). Zusammen mit `autoDispose = true` verschwindet
ein leerer Raum sofort aus der Liste - ein Lobby-Raum kostet nichts, sobald der
letzte Spieler geht.

### Raumliste: `GET /rooms`

Colyseus 0.16 hat `client.getAvailableRooms()` aus dem SDK entfernt. Der Server
reicht die Liste deshalb selbst als JSON heraus (`server/src/lobby/RoomDirectory.ts`,
`matchMaker.query({ name: 'arena' })`); der Client liest sie in
`NetworkManager.getAvailableRooms()` und normalisiert sie ueber
`shared/lobby/RoomLobby.ts`. Volle Raeume sind schon aussortiert.

Im Dev-Betrieb fragt der Client `/rooms` auf dem **Vite-Port (5173)** an;
`client/vite.config.ts` reicht das an den Colyseus-Port weiter. Damit ist die
Anfrage gleicher Herkunft - CORS kann den Lobby-Browser nicht mehr blockieren.
Klappt dieser Weg nicht (z. B. statisch ausgelieferter Build), geht der Client
direkt auf den Spielserver; ist der nicht erreichbar, steht das als Klartext im
Menue statt als "Failed to fetch".

| Datei | Aufgabe |
| --- | --- |
| `shared/lobby/RoomLobby.ts` | Raumnamen, Passwort-Regeln, `RoomMetadata`, `RoomListing`, `passwordMatches()` |
| `server/src/lobby/RoomDirectory.ts` | `listRooms()`: `matchMaker.query` -> `RoomListing[]` |
| `client/src/core/NetworkManager.ts` | `getAvailableRooms()`, `joinRoom(id, opts)`, `createRoom(opts)` |
| `client/src/ui/JoinOverlay.ts` | Raum-Browser, Formular, Passwort-Dialog |
| `client/src/ui/Hud.ts` | `onLeaveRoom` fuer den Knopf "Raum verlassen" |

### Zurueck in die Lobby

`GameApp` laeuft in einem Zyklus: Startmenue -> Raum -> Startmenue. "Raum
verlassen" trennt per `leave(true)` (kein Reconnect-Fenster); `onLeave` loest
denselben Weg aus wie ein Verbindungsabbruch, danach steht wieder der
Lobby-Browser (die alte Welt bleibt als Standbild stehen). Beim naechsten
Beitritt baut der Client die Welt ueber den neuen `worldSeed` komplett neu auf -
auch wenn zwei Raeume denselben Seed haetten.

Pruefen:

```bash
pnpm test:lobby        # Raumnamen, Passwort-Regeln, Metadaten, Raumliste (ohne Server)
pnpm test:lobby-live   # zwei Raeume, Browser-Liste, Passwort-Schutz, autoDispose (Port 2604)
```

## Aufbau

```
arena-ts/
├── shared/                     von Server UND Client benutzt
│   ├── config/GameConfig.ts    alle Zahlen: Speed, Schaden, Respawn
│   ├── map/MapGenerator.ts     seed-basierte 120-m-Karte: Bauwerke, Deckung, Spawns
│   ├── map/MapTemplates.ts     Bausteine, Props, Laufwege, MapDraft
│   ├── map/ArenaLayout.ts      Tropical-Plateau-Arena + Alt-Arena fuer Tests
│   ├── terrain/TerrainGenerator.ts  65 x 65-Hoehenkarte: Huegel, Senken, Plateaus
│   ├── terrain/FoliageGenerator.ts  Baeume, Felsen und Gras aus dem Seed
│   ├── schema/GameState.ts     Colyseus-Schema: GameState, Player, Projectile
│   ├── weapons/WeaponTypes.ts  WeaponStats + WEAPONS (pistol, shotgun, blaster)
│   ├── building/BuildingConfig.ts  Raster, Bauteil-Typen, Einrasten
│   ├── building/BuildingMath.ts    begehbare Flaechen, Wandkollision, Treffer
│   ├── building/BuildSnapping.ts   3D-Blickpunkt, Hoch-/Runter-Snapping
│   ├── building/BuildSupport.ts    Stuetzpunkte: Boden, Gelaende, Bauwerk, Bauteil
│   ├── ai/BotDifficulty.ts     Schwierigkeitsstufen der KI
│   ├── customization/SkinConfig.ts  vier Skins, sechs Akzentfarben
│   ├── customization/BackpackConfig.ts  vier Rucksaecke, Faehigkeiten, Cooldowns
│   ├── customization/FallDamage.ts  sichere Fallhoehe, Schaden, Ausnahmen
│   ├── teams/TeamConfig.ts    Spielmodi, Teamfarben, Freundschutz, faire Verteilung
│   ├── lobby/RoomLobby.ts     Raumnamen, Passwort-Regeln, Raum-Metadaten
│   ├── physics/PhysicsWorld.ts Rapier-Kapsel: Collider, Charakter, Raycasts
│   ├── physics/ExplosionImpulse.ts  Druckwelle: Wegstoss, Rocket-Jump, Falloff
│   ├── world/WorldGenerator.ts 480-m-Welt: Landschaft, Festungen, Pads,
│   │                           hohes Gras (Zonen + Tarn-Regel)
│   ├── world/Landmarks.ts      Fels-Ring-Monument ueber dem Hauptsee
│   ├── world/Barrels.ts        Explosiv-Faesser: Plaetze und Werte
│   └── utils/ArenaMath.ts      Kollisionen, Kisten, Startpunkte, Streuung
├── server/
│   └── src/
│       ├── index.ts            Colyseus-Server, bindet an 0.0.0.0:2567
│       ├── rooms/GameRoom.ts   Spielregeln: Treffer, HP, Respawn, Waffen, Rucksaecke
│       ├── rooms/CharacterMotor.ts  peakFallY je Spieler, Landung und Ausnahmen
│       ├── lobby/RoomDirectory.ts   Raumliste fuer den Browser (matchMaker.query)
│       ├── match/MatchManager.ts  Runden-Loop: Phase, Siegbedingung, Top 3, Reset
│       ├── schema/GameState.ts Re-Export der Schema-Klassen
│       ├── weapons/            BaseWeapon + Pistol/Shotgun/Blaster/Sniper/
│       │                       Minigun/Rocket + Inventory
│       ├── loot/               BaseLootItem (Health/Shield/Weapon/Ammo), LootChest,
│       │                       LootManager, AmmoLoot (Munitionskisten)
│       ├── projectiles/        ProjectilePhysics: Fall, Zuendung, Schadensabfall
│       ├── building/           BuildingPiece + BuildingSystem
│       ├── world/BarrelSystem.ts  dynamische Faesser, Kettenreaktion
│       └── ai/                 BotManager, BotController, BotBrain, BotPerception,
│                               NavGrid, Pathfinder, BuildBlueprints
├── client/
│   └── src/
│       ├── main.ts             Einstiegspunkt
│       ├── core/GameApp.ts     Orchestrierung: Szene, Loop, Kamera, Netzwerk
│       ├── core/CameraController.ts  Kamera, Trauma-Shake, FOV-Punch
│       ├── core/NetworkManager.ts  die einzige Stelle mit Colyseus-Kontakt
│       ├── core/InputController.ts Tastatur, Maus, Pointer Lock
│       ├── graphics/RenderPipeline.ts   Renderer + EffectComposer (Bloom, ACES)
│       ├── graphics/TextureFactory.ts   prozedurale PBR-Texturen inkl. Klippe/Rasen/Seil
│       ├── graphics/EnvironmentBuilder.ts  Sky, PMREM-Environment, Wolken, Nebel
│       ├── graphics/TerrainRenderer.ts  Gelaende-Mesh mit Vertex-Farben und Schatten
│       ├── graphics/FoliageBuilder.ts   InstancedMesh fuer Baeume, Palmen, Felsen,
│       │                                Blumen und hohes Gras (Wind-Shader)
│       ├── map/WorldRenderer.ts   Meshes der Karte, InstancedMesh fuer Deckung
│       ├── map/Minimap.ts         runde Minimap: Umrisse, Blips, Schuss-Pings
│       ├── world/ArenaBuilder.ts   Alt-Name, reicht an WorldRenderer weiter
│       ├── entities/PlayerEntity.ts  Figur + Namensschild + Lebensbalken
│       ├── entities/CharacterRig.ts  modulare Figur aus Einzelteilen (Skins, Rucksack)
│       ├── entities/CharacterAnimator.ts  Lauf-Zyklus, Sprung, Vorbeugen, Treffer-Zucken
│       ├── entities/HealthBar3D.ts   wiederverwendbarer 3D-Lebensbalken
│       ├── weapons/WeaponAttachment.ts Waffe am Traeger: Mechanik und Animation
│       ├── weapons/WeaponMeshFactory.ts Bauteile und PBR-Materialien der Waffen
│       ├── weapons/WeaponJuice.ts      Rueckstoss, Traegheit, Landung, Nachladen
│       ├── weapons/WeaponFeel.ts        Rueckstoss, Kamerawackeln, Zoom
│       ├── effects/RibbonTrail.ts      3D-Baender fuer Tracer und Strahlen
│       ├── effects/VfxManager.ts       Decals, Truemmer, Explosionen
│       ├── audio/AudioManager.ts       Schuesse, Nachladen, Treffer, Minigun
│       ├── audio/WeaponAudio.ts        Minigun-Motor und Zischen
│       ├── entities/ProjectileEntity.ts Projektil-Optik je Typ (Tracer, Rakete, Schrot)
│       ├── entities/LootEntity.ts      schwebende Pickups mit Seltenheits-Ring
│       ├── entities/ChestEntity.ts     Truhe mit Schloss und aufklappendem Deckel
│       ├── entities/BarrelView.ts      rote Explosiv-Faesser aus dem Schema
│       ├── building/BuildController.ts Modus, Bauteil, Drehung, Zielfeld
│       ├── building/BuildPreview.ts    halbtransparente Vorschau, 60-ms-Lerp
│       ├── building/BuildingView.ts    platzierte Bauteile aus dem Zustand, 80-ms-Einrasten
│       ├── ui/MatchEndOverlay.ts   Siegerehrung: Sieger/Team, Top 3, Support, Countdown
│       └── ui/Hud.ts           HP, Punkte, Waffe/Munition, Baumodus, Todes-Overlay
├── scripts/smoke-test.mjs      automatischer Test mit zwei echten Clients
├── scripts/world.test.ts       Generator, Spawns, Truhen, Laufwege, Collider
├── scripts/stealth.test.ts     hohes Gras: Zonen, Tarnung, Bot-Sicht
├── scripts/stealth-smoke.ts    Tarnung am echten Server (startet eigenen Server)
├── scripts/skin.test.ts        Skins, Akzentfarben, Rucksaecke, Bot-Zuordnung, Schema
├── scripts/backpack.test.ts    Rucksaecke, Munition, Fallschaden, Motor, Cooldowns
├── scripts/backpack-smoke.mjs  Rucksaecke am echten Server (startet eigenen Server)
├── scripts/build-turbo.test.ts Turbo-Bau, Hoch-/Runter-Snapping, Stuetzpunkte, Runden-Loop
├── scripts/round-loop.test.ts  Kill-Limit, Sieger-Titel, neuer worldSeed, Welt-Neubau
├── scripts/build-live-smoke.mjs Bauen am echten Server (Turbo-Takt, kein-halt, Stapeln)
├── scripts/team.test.ts        Teammodus: Zuweisung, Freundschutz, Punkte, KI-Regeln
├── scripts/map-round.smoke.mjs Rundenwechsel am echten Server
├── scripts/team-smoke.mjs      Teammodus am echten Server (startet eigenen Server)
├── scripts/lobby.test.ts        Raumnamen, Passwort-Regeln, Raumliste (ohne Server)
└── scripts/lobby-smoke.mjs      Lobby: zwei Raeume, Browser-Liste, Passwort (Port 2604)
```

## Klassen und ihre Aufgaben

| Klasse | Verantwortung | Kennt keine |
| --- | --- | --- |
| `GameApp` | Schleife, Kamera, eigene Bewegung, Entities zusammenhalten | Colyseus-Details || `NetworkManager` | Verbindung, `state`/`shoot`/`switch-weapon`/`reload` senden, Ereignisse | Three.js |
| `InputController` | Tastatur, Maus, Pointer Lock, Waffenwechsel-Tasten | Spielregeln |
| `ArenaLayout` | Alt-Arena: Turm, Brücken, Tunnel, Kisten, Truhen (Werkzeugkarte) | Three.js, Rapier |
| `generateArenaMap` | würfelt aus einem Seed Bauwerke, Deckung, Spawns und Truhen der 120-m-Karte | Three.js, Rapier |
| `TerrainGenerator` | Höhenkarte, Einebnung der Plateaus, Felsrücken, `getHeightAt` | Three.js, Rapier |
| `FoliageGenerator` | Vegetation aus dem Seed (Bäume, Felsen, Gras) samt Blockadepunkten | Three.js, Rapier |
| `WorldRenderer` | Meshes der Karte, Bauwerke je Material verschmolzen, Deckung als `InstancedMesh` | Netzwerk |
| `TerrainRenderer` | Gelände-Mesh: Vertex-Höhen, Normalen, Farben nach Höhe/Neigung | Netzwerk |
| `FoliageBuilder` | Bäume, Felsen und Gras als `InstancedMesh`, Stamm-/Fels-Collider | Netzwerk |
| `Minimap` | runde Karte im HUD: Umrisse, Blickkegel, Blips, Schuss-Pings | Spielregeln |
| `ArenaBuilder` | Alt-Name für `WorldRenderer` (bleibt für bestehende Importe) | Netzwerk |
| `TextureFactory` | prozedurale PBR-Texturen (Beton, Metall, Holz, Gold) als Canvas | Spielregeln |
| `EnvironmentBuilder` | Sky → PMREM-Environment, Himmelsverlauf, Distanznebel | Netzwerk |
| `RenderPipeline` | Renderer, `EffectComposer` mit Bloom und ACES-Ausgabe | Spielregeln |
| `PlayerEntity` | Rig, Skin, Name, Lebensbalken, Waffe, Interpolation, Animation | Netzwerk |
| `CharacterRig` | Figur aus Einzelteilen: Gelenke, IK-Arme, Helm, Rucksack | Animation, Netzwerk |
| `CharacterAnimator` | Lauf-Zyklus, Sprung, Vorbeugen, Treffer-Zucken aus der Bewegung | Netzwerk |
| `HealthBar3D` | Sprite mit Canvas-Textur, Farbe nach HP-Anteil | alles andere |
| `WeaponAttachment` | 3D-Waffenmodell, tauscht sich beim Waffenwechsel (Körper **und** View-Modell) | Netzwerk, Munition |
| `Hud` | DOM über der Szene: HP, Punkte, Waffe, Munition, Tod | Three.js |
| `MatchEndOverlay` | Siegerehrung: Sieger/Team, Top 3 (Kills/Tode/Support), 10-s-Countdown | Three.js |
| `BuildSupport` | Stützpunkte: Boden, Gelände, statisches Bauwerk, angrenzendes Bauteil | Three.js, Colyseus |
| `MatchManager` | Phasen, Siegbedingung (15 FFA / 25 Team), Top 3, 10-s-Podest, Reset | Colyseus, Rapier |
| `GameRoom` | Treffer, Schaden, Tod, Respawn, Projektile, Waffenanbindung | Darstellung |
| `CharacterMotor` | `peakY` je Spieler, Landung, Gleiter-/Pad-/Boden-Ausnahmen | Darstellung, Netzwerk |
| `BackpackConfig` | vier Rucksäcke: Multiplikatoren, Fähigkeiten, Cooldowns | Three.js, Colyseus |
| `FallDamage` | sichere Fallhöhe, Schaden pro Meter, Ausnahmen | Spielzustand |
| `AmmoLoot` | Munitionskisten und Rucksack-Multiplikator beim Aufheben | Darstellung |
| `BaseWeapon` | Feuerrate, Munition, Nachladen; `spawnProjectiles()` ist abstrakt | Colyseus |
| `WeaponInventory` | alle Waffen eines Spielers + aktive Auswahl | Netzwerk |

## Grafik-Pipeline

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

### Sichtweite

`camera.far` ist **240 m** und endet genau dort, wo der Nebel voll deckt
(`fogNear` 150 → `fogFar` 240). Was geclippt wird, ist vorher schon
Horizontfarbe – man sieht keinen Schnitt. Die Wolken reisen mit der Kamera
(70–160 m, 80–135 m hoch), damit sie innerhalb dieser Grenze bleiben.

### Texturen ohne Bilddateien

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

### Himmel und Umgebung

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

## Offene Welt: 480 x 480 m aus einem Seed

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
  generateBarrels                    dynamische Explosiv-Faesser
```

### Landschaft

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

### Festungen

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
- **vier goldene Truhen** (Gipfel, untere Terrasse, Bruecke, Turm) und drei
  feste Waffen-Spawns (Sniper, Rakete, Minigun)

### Chunks im Client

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

### Felsbogen: das Wahrzeichen ueber dem Hauptsee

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

### Tropical-Plateau-Arena im Zentrum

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

### Wasser, Schwimmen, Sprungpads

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

### Hohes Gras und Tarnung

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

### Explosiv-Faesser, Druckwellen und Rocket-Jumps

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

### Struktur-Einsturz per BFS

`BuildingSystem.collapseUnsupported()` laeuft nach jedem zerstoerten Bauteil:

1. Breitensuche ab allen bodennahen Teilen (`gridY === 0`).
2. Kanten sind Nachbarn auf derselben Etage, dieselbe Spalte eine Etage
   hoeher/tiefer und - bei Rampen - die diagonale hohe Kante.
3. Was nicht erreichbar ist, wird sofort entfernt; der Raum zieht Schema,
   NavGrid und Rapier-Collider nach und sendet `build-collapsed`.

Damit faellt eine Bruecke, wenn man ihre Stuetze wegschiesst - auch mehrere
Teile gleichzeitig. `pnpm test:impulse` prueft Stuetze, zweite Stuetze, Rampe
und Kettenreaktion der Faesser.

### Kompass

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

### Server: 30 Hz und Interessen-Zonen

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

### Endlos spielen und Bots live

- **Kein Zeitlimit**: ?endless=1 (oder ?round=endless) beim Beitritt. Der
  Server setzt oundEndsAt = 0, der Rundentimer ist damit aus und nichts
  wuerfelt die Karte von selbst neu. Im HUD steht dann Runde 1 - Endlos.
  Mit **T** laesst sich der Modus jederzeit umschalten; ein Timer an heisst
  "vier Minuten ab jetzt".
- **Mehr Bots**: ?bots=8 beim Beitritt. Der Wert wirkt jetzt auch, wenn der
  Raum schon existiert - der Client schickt ihn nach dem Verbinden als
  set-bots, der Server legt fehlende Bots nach (versetzt) oder nimmt
  ueberzaehlige samt Kapsel heraus. Mit **+ / -** geht das auch mitten im Spiel
  (0 bis 24). Die Zahl steht als ots im Zustand.
- Eine neue Runde per 
ew-round bleibt in beiden Faellen moeglich.
### Was sich sonst geaendert hat

- `WORLD.halfSize` ist 240 (vorher 60). Die 120-m-Werkzeugkarte hat ihre eigenen
  Masse (`MAP.halfSize = 60`) und bleibt fuer `pnpm test:map` erhalten.
- Projektile fliegen bis y = 120 (Berge) und sterben erst unter dem Seegrund.
- Bauteile tragen ihre Standhoehe (`baseY`) jetzt auch in Treffer- und
  Explosionspruefungen - sonst waere eine Rakete 12 m zu tief explodiert.
- Das Schattenfenster der Sonne wandert mit dem Spieler (155 m statt 480 m
  Kantenlaenge), der Nebel reicht bis 240 m - genau so weit wie `camera.far`.
- Die Minimap zeigt Blips bis 200 m.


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
goldene auf der Turmspitze, je eine pro Bunker und pro Tunnel. Dazu kommen fünf
feste Waffen-Spawns: Sniper, Minigun, Rakete, und je eine Waffe auf den beiden
Sektor-Brücken.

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
| Truhen und Waffen-Spawns | stehen exakt auf ihrer Höhe |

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
`LootManager` setzt Truhen und Waffen-Spawns neu. Clients erkennen den Wechsel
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
| **unten Mitte** | Baumodus, kontextabhängige Tastenleiste (max. 520 px), Verbindungsstatus |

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

## Steuerung

| Eingabe | Wirkung |
| --- | --- |
| **W A S D** / Pfeiltasten | laufen (relativ zur Blickrichtung) |
| **Leertaste** | springen, auch auf Kisten · im Fall ab 3,5 m: Gleitschirm (Paragleiter-Rucksack) |
| **Maus** | umsehen, Klick ins Bild fängt die Maus (Pointer Lock) |
| **Linksklick** | schießen (im Baumodus: bauen · gehalten: Turbo-Bau) |
| **Rechtsklick halten** | Schnellbau – immer, mit jeder Waffe (Vorschau, Rad wechselt, R dreht, loslassen baut) |
| **1 - 7** | Spitzhacke, Pistole, Schrotflinte, Blaster, Sniper, Minigun, Rakete (im Baumodus: Wand, Boden, Rampe) |
| **Mausrad** | Waffe durchschalten (im Baumodus oder bei Schnellbau: Bauteil) |
| **R** | nachladen (im Baumodus oder bei Schnellbau: um 90° drehen) |
| **Shift** | Sprint – 1,45× Tempo, solange man läuft |
| **F** | Rucksack-Fähigkeit · gehalten: Zielfernrohr (Sniper) bzw. Vorwärmen (Minigun) |
| **B** / **Q** | Baumodus an/aus |
| **Y / X / C** | Wand, Boden, Rampe direkt wählen |
| **V** | Perspektive umschalten (First / Third Person) |
| **T** | Endlosmodus an/aus (kein Rundentimer) |
| **+ / -** | Bots live dazunehmen bzw. wegnehmen (0-24) |
| **ESC** | Maus freigeben |

## Perspektive

Standard ist die **Egoperspektive**: Die Kamera sitzt auf Augenhöhe (1,6 Einheiten)
und schaut genau in Blickrichtung (FOV 80°). Der eigene Körper wird ausgeblendet,
die Waffe hängt als View-Modell unten rechts an der Kamera — man sieht also, was man
in der Hand hält.

Mit **V** schaltet man auf die **Third-Person-Ansicht** um: Kamera 6,2 Einheiten
hinter der Figur, FOV 72°, der eigene Körper und die getragene Waffe werden sichtbar.
Der Blickbereich unterscheidet sich bewusst — in der Egoansicht darf man deutlich
weiter nach oben und unten schauen (bis ±1,25 rad) als im Orbit der Außenansicht.

## Charaktere: Skins, Akzente, Rucksäcke

Die Spielfigur ist kein Kapsel-Platzhalter mehr, sondern ein **modularer Rig**
aus Einzelteilen. Die Rapier-Kapsel bleibt die Hitbox – der Rig ist reine
Darstellung und kostet keine Physik.

`shared/customization/SkinConfig.ts` beschreibt alles in einer Tabelle, die
Server und Client teilen:

| Skin | Rolle | Bauform |
| --- | --- | --- |
| **Ranger** | Taktik-Soldat | Plattenweste, Visierband, Feldrucksack |
| **Cyber** | Neon-Ninja | schlank, durchgehendes Visier, Stirnfinnen, leuchtende Kanten |
| **Heavy** | Gepanzerter Juggernaut | breiter Torso, gestapelte Pauldrons, Visierschlitz |
| **Scout** | Tech-Aufklärer | leichtes Gerüst, Datenbrille, Antenne mit Leuchtspitze |

Dazu **sechs Akzentfarben** (Cyan, Gelb, Magenta, Limette, Orange, Violett) für
Visier, Zierleisten, Gürtelschnalle und Triebwerksdüsen sowie **vier Rucksäcke**
(`ammo_pack`, `builder_pack`, `medic_pack`, `glider_pack`). Die Rucksäcke sind
eine **feste Wahl im Startmenü**, keine Beute: was man wählt, gilt für die
ganze Runde. Werte und Fähigkeiten stehen in
`shared/customization/BackpackConfig.ts` (siehe *Rucksäcke und Fallschaden*).

Gelenkpositionen sind für alle Skins gleich; nur die Maße der Meshes
unterscheiden sich. Deshalb sitzen die Hände bei jedem Charakter exakt an der
Waffe. Die Waffe hängt am `weaponMount` der Brust und wird über eine
Zwei-Knochen-IK (Ober-/Unterarm, Ellbogen zeigen nach außen) mit **beiden**
Händen gehalten.

### Server

`Player` trägt drei zusätzliche Felder: `skinId`, `accentColor`, `backpackId`.
Der Client schickt sie beim Join mit (`joinOrCreate`), `GameRoom` prüft sie mit
`normalizeSkinConfig()` – unbekannte Werte werden einzeln ersetzt, nie der
ganze Look verworfen.

Die Bots bekommen ihren Look automatisch nach Namen (`skinForBotName`) oder aus
der Bot-Liste: **Rusher** = Heavy mit Munitions-Rucksack, **Architekt** = Scout
mit gelbem Akzent und Bau-Rucksack, **Schräubchen** = Cyber mit Paragleiter,
**Sani** = Ranger mit Sani-Rucksack.

### Animation

`CharacterAnimator` erzeugt alles prozedural aus der tatsächlichen Bewegung –
keine Keyframes, nichts zu synchronisieren:

- **Lauf-Zyklus** über Hüft- und Kniegelenke, Schrittfrequenz aus der
  Geschwindigkeit (gemessen an der Positionsänderung pro Frame)
- **Sprung-Pose** in der Luft (Beine angezogen, Arme leicht gehoben)
- **Sprinten**: Oberkörper neigt sich nach vorn, Hüfte dreht mit
- **Hoch-/Runterschauen**: Torso und Kopf neigen sich der Blickrichtung nach
- **Treffer-Zucken**: kurzer Ausschlag in Torso und Kopf, Visier und
  Akzentleisten glühen für 0,3 s auf

Weil die Geschwindigkeit gemessen wird, laufen eigene Figur, interpolierte
Mitspieler und Bots mit demselben Code.

### Start-Menü

Unter dem Namensfeld sitzt eine kompakte Auswahl: vier Skin-Chips, sechs
Farbkreise und vier Rucksack-Chips. Name **und** Look landen in `localStorage`
(`arena-ts.player-look`), damit der eigene Charakter beim nächsten Start schon
eingestellt ist. Für Prüfungen lässt sich der Look auch per URL setzen:
`?skin=cyber&accent=yellow&pack=glider_pack`.

`pnpm test:skin` prüft die Tabelle, die Normalisierung, die Bot-Zuordnung und
die Schema-Vorgaben ohne Server.

## Rucksäcke und Fallschaden

Vier Rucksäcke, ein Modell: Werte, Fähigkeiten und Abklingzeiten stehen in
`shared/customization/BackpackConfig.ts`, die Sturzregeln in
`shared/customization/FallDamage.ts`. Beide Dateien kennen weder Three.js noch
Colyseus und werden von Server, Client **und** den Tests benutzt.

| Rucksack | Passiv | Aktiv (F) | Munition aus Kisten |
| --- | --- | --- | --- |
| **Munition** `ammo_pack` | 175 % Magazin | Team-Munitionspaket (22 s) | 100 % |
| **Bau** `builder_pack` | +30 % Bauteil-HP, +2 m Reichweite | Team-Baupaket (22 s) | 35 % |
| **Sani** `medic_pack` | +40 % Health-/Shield-Loot, +3 HP/s bis 50 HP | Team-Heilung (25 s / 14 s) | 35 % |
| **Paragleiter** `glider_pack` | Gleitschirm, Team-Bonus 11 m | — (Leertaste im Fall) | 35 % |

### Munitions-Rucksack

- **175 % Magazin** für alle Waffen (`BaseWeapon.capacity`), vom Server beim
  Beitritt gesetzt und im HUD genauso angezeigt.
- **Munitionskisten** geben ihm 100 % der Kiste, allen anderen 35 %
  (`ammoPickupAmount`, 8 Schuss je Waffe → 8 bzw. 3).
- **[F] Munitionspaket:** wirft vor sich ein leuchtendes Team-Paket ab
  (max. **ein** aktives Paket je Spieler, 30 s Lebensdauer, 0,7 s Sperre).
  Wer darüber läuft, bekommt **+50 % Munition für alle Waffen**.

### Bau-Rucksack

- **+30 % HP** auf eigene Wände, Böden und Rampen - der Multiplikator landet
  direkt im Bauteil (`BuildingPiece.maxHp`), nicht nur in der Anzeige.
- **+2 m Bau-Reichweite**: Vorschau und Server rufen `snapBuildTarget` mit
  derselben Distanz auf (3,8 m + Bonus), sonst würde man neben die Vorschau
  bauen.
- **[F] Baupaket:** verleiht beim Aufsammeln **15 s Bau-Buff** (+30 % HP und
  ein kürzerer Bau-Takt: 180 ms → 99 ms). Bau-Rucksack und Buff addieren sich
  auf **1,6×** HP.

### Sani-Rucksack

- **+40 %** Wirkung von `HealthLoot` und `ShieldLoot` (40 → 56 HP,
  50 → 70 Schild). Die Menge wird beim Aufheben aus dem Rucksack berechnet.
- **Selbstheilung:** +3 HP/s bis 50 HP, aber erst **6 s nach dem letzten
  Schaden**. Ein Treffer oder Sturz setzt den Timer zurück.
- **[F] Team-Heilung:** +35 HP für den nächsten verletzten Teamkameraden im
  Umkreis von **5 m**, dazu ein grüner Heil-Strahl. Ohne Ziel wirkt F als
  Selbst-Heilimpuls (**+20 HP**) mit dem kürzeren **14-s**-Cooldown; die
  Team-Heilung kostet **25 s**.

### Paragleiter-Rucksack

- **Leertaste im freien Fall ab 3,5 m** öffnet das 3D-Segel: Sinkrate
  **−3,5 m/s**, **1,25× Tempo**, kein Fallschaden. Nach der Landung ist der
  Schirm **3 s** gesperrt.
- **Passiver Team-Bonus:** solange ein **anderes lebendes Teammitglied** einen
  Paragleiter trägt, steigt für alle Teamkameraden die sichere Fallhöhe von
  **6,5 m auf 11,0 m** und der restliche Fallschaden wird **halbiert**.

### Fallschaden (Server)

`server/src/rooms/CharacterMotor.ts` verfolgt je Spieler den höchsten Punkt
(`peakY`) seit dem Verlassen des Bodens und erkennt die Landung daran, dass die
Position nicht mehr fällt. Bei der Landung gilt:

```
fallDistance = peakY - landeY
schaden      = max(0, fallDistance - safeHeight) * 12   (mit Team-Gleiter × 0,5)
```

Ausnahmen (in dieser Reihenfolge): **Gleitschirm benutzt**, **Sprungpad-Flug**,
**Landung im Wasser** (y ≤ 0), **im Fall eine Bodenplatte unter dem Spieler
gebaut**. Der Client meldet `gliding` und `pad` in der `state`-Nachricht; die
Bodenplatte erkennt der Server beim Platzieren. Ab 12 m Sturz sind es 66
Schaden, ab 15 m ist man tot.

### Munitionskisten

`server/src/loot/AmmoLoot.ts` legt feste Kisten neben Startpunkten und
Holzkisten ab (12 je Karte, Nachschub nach 24 s) und jede geöffnete Truhe wirft
zusätzlich eine. Aufgehoben wird automatisch beim Drüberlaufen; volle Reserven
lassen die Kiste liegen. Eliminierte Spieler und Bots hinterlassen
zusätzlich ein kleines Paket (`KILL_AMMO_DROP`, 5 Schuss).

### Darstellung

- `CharacterRig` baut für jeden Rucksack ein eigenes 3D-Modell (Munitionskiste,
  Werkzeugkasten mit Plänen, Sanitasche mit Kreuz, Gleiterrahmen) und klappt
  beim Paragleiter im Flug das Segel auf (`setGliderOpen`).
- `VfxManager.syncTeamPacks()` zeichnet abgeworfene Pakete als leuchtende
  Team-Kisten mit Puls und Bodenring; `medicBeam()` und `healPulse()` bringen
  den grünen Heil-Strahl.
- Das HUD zeigt Rucksack, Passiv-Bonus (inkl. aktivem Team-Gleiter) und den
  **[F]-Countdown** als Live-Zahl plus Fortschrittsbalken.

```bash
pnpm test:backpack        # Tabelle, Multiplikatoren, Fallschaden, Motor, Cooldowns
pnpm test:backpack-live   # eigener Server: Paketwurf, Aufheben, Sturz, Gleiter, Sani
```

## Teammodus: Blau gegen Rot

Neben "Jeder gegen jeden" gibt es den Modus **Team Blau / Team Rot**. Die Wahl
steht im Startmenü unter dem Namen; im Teammodus kommt darunter die Team-Wahl
**Auto** (der Server gleicht aus), **Blau** oder **Rot**. Beides landet in
`localStorage` (`arena-ts.player-mode`), für Prüfungen geht es auch per URL:
`?mode=team&team=blue`.

| Modus | Schema | Punkte |
| --- | --- | --- |
| Jeder gegen jeden | `gameMode = 'ffa'`, alle `team = 'none'` | Einzelpunkte in der Rangliste |
| Blau gegen Rot | `gameMode = 'team'`, jeder `team = 'blue' \| 'red'` | `blueScore` / `redScore`, Sieg bei 25 |

### Schema und Zuweisung

`GameState` trägt `gameMode`, `blueScore` und `redScore`, `Player` zusätzlich
`team`. Die Regeln selbst stehen in `shared/teams/TeamConfig.ts` - Farben,
Namen, Ziel (25 Kills), `isFriendly()`, `planBotTeams()` und `winningTeam()`
sind damit auch ohne Server testbar.

`GameRoom.chooseTeam()` entscheidet beim Beitritt: eine feste Team-Wahl gewinnt,
"Auto" nimmt das kleinere Team (bei Gleichstand Blau). Im FFA bekommt niemand
ein Team.

Die Bots verteilt `BotManager.applyTeams()`: Menschen zählen vor, `bot-1` bekommt
das kleinere Team, `bot-2` das andere und so weiter. Der Raum ruft das nach jedem
Beitritt, jedem Verlassen und jeder Änderung der Bot-Zahl auf - so bleibt es
auch fair, wenn jemand mitten in der Runde dazukommt.

### Kein Freundschaden

Die Regel sitzt an **einer** Stelle: `GameRoom.applyDamage()` fragt
`isFriendlyFire()` und steigt vorher aus. Weil Kugeln, Explosionen und
Explosiv-Fässer alle dort landen, kann kein Pfad den Schutz umgehen. Ein Schuss
auf sich selbst (Rocket-Jump) bleibt erlaubt.

Jede Eliminierung zählt einen Punkt für den Schützen **und** einen Team-Kill für
dessen Team. Bei **25 Team-Kills** steht der Sieger fest - das übernimmt der
Runden-Loop (siehe *Geschlossener Runden-Loop*): 10 s Siegerehrung, dann eine
komplett neu generierte Welt mit 0:0 und vollen Truhen.

### Team-KI

- `BotPerception.isTarget()` filtert Teamkameraden aus der Zielwahl - im FFA
  (`none`) bleibt jeder andere ein Ziel.
- Deckung von Teamkameraden wird **nicht** zerschossen: `BotBrain` erkennt über
  `teamOf()` den Besitzer des getroffenen Bauteils und geht auf `FLANK` statt
  `BREACH`.
- `teamOf()` im Raum versteht Spieler- **und** Bauteil-IDs, weil Raycasts für
  Bauteile die Bauteil-ID als Besitzer melden.

### Client

- **Namensschild:** Name in Teamfarbe, Schild leicht eingefärbt (`Nameplate3D`).
- **Rüstung:** Helmrand, Gürtel und Schulterleisten (`trim`) plus Bodenring in
  Blau oder Rot; ohne Team kommen die Skin-Farben zurück (`CharacterRig.setTeam`).
- **Minimap:** Punkte und Bot-Dreiecke in Teamfarbe - Bots bleiben am Dreieck
  erkennbar.
- **HUD:** oben in der Mitte `BLAU 12 : 9 ROT` (`#teamScore`), führendes Team
  hervorgehoben; die Rangliste färbt Namen und Punkt in der Teamfarbe.

### Tests

```bash
pnpm test:team        # Zuweisung, Freundschutz, faire Bot-Verteilung, KI-Regeln (ohne Server)
pnpm test:team-live   # startet eigenen Server auf 2599: Schema, Team-Wahl,
                      # Freundschutz am echten Schuss, Gegenprobe auf den Gegner
```

## Waffen-System

Sieben Waffenarten, definiert in `shared/weapons/WeaponTypes.ts` (`WeaponStats`).
Ein Spieler traegt sie in **fuenf Slots** (`WEAPON_SLOT_COUNT`):

- **Slot 1** ist die immer verfuegbare **Spitzhacke** (Nahkampf, Truhen, unendlich).
- **Slots 2-5** nehmen Schusswaffen auf, so wie man sie findet. **Dieselbe Waffe
  darf mehrfach liegen** - zwei Schrotflinten sind zwei Slots mit eigener Munition
  und eigenem Nachladezustand.
- Tasten **1-5** waehlen den Slot (nicht die Waffe), das Mausrad laeuft ueber die
  belegten Slots.
- Sind alle Slots belegt, bleibt eine weitere Waffe **liegen** - automatisch wird
  nichts weggeworfen.
- Beim Tod und zu Rundenbeginn kommt das Start-Loadout zurueck: Spitzhacke,
  Pistole, Schrotflinte.

| Waffe | Schaden | Feuerrate | Tempo | Magazin | Ballistik |
| --- | --- | --- | --- | --- | --- |
| **Spitzhacke** | 35 (60 Struktur) | 450 ms | 2,6 m | ∞ | Nahkampf-Raycast, oeffnet Truhen in einem Schlag |
| **Pistole** | 13 | 240 ms | 55 | 12 | Notnagel: acht Treffer pro Abschuss, Abfall ab 14 m auf 65 % - 54 DPS |
| **Schrotflinte** | 12 × 12 | 900 ms | 30 | 6 | Garbe 144, starker Fall, ab 16 m nur 15 % - 160 DPS nah |
| **Blaster** | 12 | 100 ms | 46 | 24 | gerade, kein Abfall, Dauerfeuer - 120 DPS |
| **Scharfschuetze** | 105 | 1450 ms | 120 | 5 | One-Shot, deutlicher Bullet Drop, nur im Scope praezise |
| **Minigun** | 9 | 55 ms | 80 | 200 | 450 ms Anlauf, Durchschlag durch eine Wand - 164 DPS |
| **Raketenwerfer** | 125 + Splash | 1600 ms | 18 → 60 | 3 | Parabel + Zuendung, ein Treffer toetet, 5,5 m Radius |

### Waffen auf der Karte

Damit nicht alles an einer Stelle liegt:

- **Hoechstens eine Waffe pro Truhe.** Der zweite Beutel ist Munition, Schild
  oder Gesundheit - nie eine zweite Waffe.
- Truhen, die naeher als `LOOT.weaponChestSpacing` (12 m) an einem **festen
  Waffen-Spawn** stehen, bekommen `weaponFree` und werfen **keine** Waffe ab.
  Waffe und Waffen-Truhe liegen also nie uebereinander.
- Feste Waffen-Spawns halten `LOOT.weaponSourceSpacing` (26 m, mindestens 12 %
  des Kartenradius) zueinander ein - der zuerst eingetragene Platz gewinnt,
  damit derselbe Seed dieselbe Karte ergibt.
- Kein Waffen-Item landet innerhalb von `LOOT.weaponItemSpacing` (6 m) neben
  einem anderen, auch nicht aus zwei benachbarten Truhen.

Die Schrotflinte ist die Nahkampf-Waffe: eine Garbe aus 12 Schroten macht auf
kurze Distanz 144 Schaden (One-Shot) – ab 5 m verliert jedes Schrot linear bis
16 m auf 15 % (1,8). Dafür 900 ms zwischen den Schüssen, und der Träger läuft
6 % schneller, um den Nahkampf zu erzwingen. Der Blaster ist das Gegenteil: viele
schnelle Schüsse ohne Abfall. Die Pistole ist der Notnagel: 13 Schaden, acht
Treffer pro Abschuss (54 DPS). Der Sniper tötet mit einem Treffer, ist ohne
Zielfernrohr aber unbrauchbar gestreut.

### Ballistik pro Projektil

Jedes Projektil trägt seine eigenen Werte im Schema (`gravityScale`, `acceleration`,
`maxSpeed`, `damageFalloffStart/End/Min`, `distance`, `kind`, `explosionRadius`).
Der Server rechnet pro Tick und pro Projektil:

1. **Beschleunigung** entlang der Flugrichtung (Rakete: 18 → 52 Einheiten/s).
2. **Deckel** auf `maxSpeed`.
3. **Schwerkraft** als `-9,81 × gravityScale` auf `vy` (Sniper 0,5 · Schrot 1,6 ·
   Blaster 0).
4. **Schadensabfall** über die zurückgelegte Strecke: linear von `start` bis `end`
   auf `min`.

Treffer laufen weiter über einen Raycast pro Tick (kein Tunneln), die Strecke bis
zum Treffer zählt in den Abfall. Raketen lösen beim Aufschlag eine Druckwelle aus:
am Zentrum 55 % des Basisschadens, linear auf 0 am Radiusrand, für Spieler.
Clients bekommen dafür das Ereignis `explosion`. Vor dem Splash-Schaden prüft der
Server per Raycast, ob eine Kiste, ein Bauteil oder ein anderer Körper zwischen
Explosion und Ziel liegt — Deckung blockt die Druckwelle.

**Gebaute Bauteile im Radius verschwinden sofort.** Für sie zählt der *nächste
Punkt* der Box, nicht der Mittelpunkt (`distanceToBounds`): eine 4 m breite Wand,
deren Mitte 6 m entfernt ist, liegt mit ihrer Kante trotzdem im 4,5-m-Radius und
wird zerstört. Wände, Böden und Rampen fallen dabei gemeinsam — inklusive
Rapier-Collider. Wer auf einem zerstörten Boden oder einer Rampe stand, fällt im
nächsten Physikschritt herunter. Die statischen Arena-Kisten und der Arena-Boden
sind keine Bauteile und bleiben unzerstörbar.

**Durchschlag:** Der Strahl *kann* hinter einem Bauteil weiterlaufen
(`traceShot`, `PIERCE_RETENTION = 0,6`). Nur die **Minigun** nutzt das
(`pierce = 1`, 60 % Restenergie) — sie ist die Waffe gegen Kisten und
turtelnde Bots. Die anderen fünf stoppen an der ersten Wand, Schrot
eingeschlossen, und schützen dahinter. Der Mechanismus bleibt für spätere
Waffen (z. B. panzerbrechend) im Code und ist getestet.

Punkte gibt es pro **Eliminierung genau einen** (nie für Eigenbeschuss). Der
Client schickt beim Schuss `zoom: true/false` mit; nur die Sniper wertet das aus
(`hipfireSpread` 0,045 ohne Scope gegen 0,001 im Scope).

### Munition, Trockenklick und Auto-Wechsel

Jede Schusswaffe hat **Magazin + Reserve** (`reserveAmmo` in `WeaponStats`,
`reserveAmmo` im Spieler-Schema). Nachladen verschiebt nur Munition aus der
Reserve ins Magazin; ohne Reserve passiert nichts. Ist beides leer, spielt der
Server das `dry-fire`-Ereignis (trockener Klick), der Client zeigt **KEINE
MUNITION!** und färbt die Anzeige rot. Nach **450 ms** wechselt der Server
automatisch auf die nächste geladene Schusswaffe – oder auf die Spitzhacke,
wenn alle leer sind.

Eliminierte Spieler und Bots lassen ein kleines `AmmoLoot`-Paket fallen
(`KILL_AMMO_DROP`, 5 Schuss je Waffe, 22 s Lebensdauer). Feste Munitionskisten
und Truhen füllen dagegen die Reserve auf.

### Server

```
BaseWeapon          tryFire() · reload() · update() · spawnProjectiles() [abstrakt]
├── PickaxeWeapon   unendlich, kein Projektil (Nahkampf-Raycast im Raum)
├── PistolWeapon    ein präziser Schuss
├── ShotgunWeapon   5 Projektile mit weiter Streuung
├── BlasterWeapon   ein sehr schnelles Projektil
├── SniperWeapon    ein Schuss, hoher Rückstoß
├── MinigunWeapon   450 ms Anlauf, dann Dauerfeuer
└── RocketWeapon    langsamer Start, Explosion beim Aufschlag
WeaponInventory     hält alle sieben + activeWeaponId, switchTo() · fallbackWeapon() · reset()
```

Jeder Spieler hat im `GameRoom` eine `WeaponInventory`. Sie entscheidet über
Munition und Nachladen; der Raum fragt nur `tryFire()` und schreibt das Ergebnis
in das Schema. Bei leerem Magazin und vorhandener Reserve wird automatisch
nachgeladen; ohne beides greift der Trockenklick/Auto-Wechsel. Beim Respawn ist
alles komplett voll (Spitzhacke als Startwaffe).

### Schema

`Player` trägt fünf Waffenfelder, die automatisch zu allen Clients laufen:
`currentWeaponId`, `ammo`, `reserveAmmo`, `isReloading`, `reloadEndsAt` – dazu `skinId`,
`accentColor` und `backpackId` für das Aussehen (siehe *Charaktere*). Aus `reloadEndsAt`
berechnet der Client seinen Fortschrittsbalken, ohne eigene Timer-Logik.
`Projectile` trägt Geschwindigkeit (`vx/vy/vz`), Ballistik, Flugstrecke, Optik-Typ
und Explosionsradius – deshalb fliegt und trifft jede Kugel anders.

### Client

`WeaponMeshFactory` baut die Modelle aus Primitiven zusammen, `WeaponAttachment`
hängt sie an die `PlayerEntity` und animiert sie:

- **PBR-Materialien**: gebürsteter Stahl (metalness 0,85 / roughness 0,25),
  Gunmetal, mattes Taktik-Polymer (0,1 / 0,8), leuchtende Linsen und Kerne.
  Eine kleine prozedurale Umgebungskarte (Canvas, keine Bilddatei) sorgt dafür,
  dass Metall überhaupt reflektiert.
- **Baugruppen**: geneigter Griff, Abzugsbügel, Magazin, Picatinny-Schiene,
  hohle Laufmündung – je Waffe anders zusammengesetzt.
- **Mechanik**: Pistolenschlitten fährt zurück (85 ms), Schrotflinte repetiert
  den Vorderschaft (420 ms), Sniper zieht den Kammerstengel, Minigun dreht sechs
  gelochte Kühlmanschetten (Lochmuster als AlphaMap), die mit der Hitze glühen.
- **Raketenwerfer**: roter Sprengkopf sichtbar in der Mündung, verschwindet beim
  Schuss und kommt erst nach dem Nachladen zurück.
- **Mündungsfeuer**: 3D-Kegel plus Lichtblitz (~45 ms) je Waffe; das Licht kommt
  aus einem festen Pool in `VfxManager`, weil jedes neue Licht in der Szene alle
  Shader neu bauen würde.

`Hud` zeigt Name, Munition und einen Nachladebalken unten rechts.

### Wucht ("Game Juice")

`WeaponJuice` legt pro Frame einen Versatz auf die Ruhepose des Waffenmodells:
Rückstoß in die Schulter samt hochschlagendem Lauf (Feder statt linearer
Kurve), Trägheit beim Umsehen, Absacken nach einer Landung und eine
Nachlade-Kippbewegung, bei der das Magazin aus dem Griff fährt und wieder
einrastet. Beim Laufen wippt die Waffe leicht mit.

`CameraController` setzt Kamera und Wucht: Trauma-Shake (Wert 0..1, quadratisch
als Amplitude, gedeämpft abklingend) bei Schüssen und nahen Explosionen sowie
ein FOV-Zucken von ~90 ms bei Shotgun, Sniper und Raketenwerfer. Der
Blick-Rückstoß kommt aus `WeaponFeel`.

`AudioManager` synthetisiert alle Geräusche ohne Audiodateien: Schüsse mit
Bass-Punch (Sinus fällt z. B. von 96 Hz auf 38 Hz), metallisches Klacken beim
Nachladen (Shotgun-Repetieren, Sniper-Kammer) und ein kurzer Ton für den
Hitmarker. Der Minigun-Motor und das Zischen bleiben in `WeaponAudio`, das den
AudioContext von hier bekommt.

Treffer bestätigt das HUD mit einem Hitmarker-Kreuz am Fadenkreuz (150 ms,
bei einer Elimination rot).

## Loot, Schild und Truhen

`shared/loot/LootTypes.ts` definiert Typen (`health`, `shield`, `weapon`),
Seltenheiten (`common`, `rare`, `epic`, `legendary`) mit Hex-Farben und Glow,
alle Reichweiten/Timer und die Waffen-Freischaltung als Bitfeld.

**Server** (`server/loot/`):

- `BaseLootItem` (abstrakt) mit `canPickup()`/`onPickup()`; davon
  `HealthLoot` (+40 HP), `ShieldLoot` (+50 Schild) und `WeaponLoot`
  (schaltet frei oder füllt Munition auf).
- `LootChest` mit `isOpened`/`reopensAt`; öffnet per E in 2,5 m Reichweite
  oder nach 30 Schaden durch Treffer. Sie spuckt 2–3 Drops 0,95 m davor aus,
  schließt nach 35 s und ist dann wieder befüllbar.
- `LootManager` hält Items und Truhen, schreibt `loot`/`chests` ins Schema,
  prüft jeden Tick die Aufhebe-Reichweite (1,3 m) und füllt drei feste
  High-Ground-Spawns (Sniper auf der Ostplattform, Minigun auf der
  Westplattform, Rakete auf der Nordbrücke) alle 22 s nach.

Die sechs Truhen stehen an festen Plätzen aus `ArenaLayout`: zwei im offenen
Feld (Nord und Süd), je eine auf den Seitenplattformen, eine **versteckt im
Tunnel** und die **goldene Truhe ganz oben auf dem Wachturm**. Goldene Truhen
spucken immer drei Drops aus, darunter garantiert zwei Waffen in Legendär.
Der erste Drop einer normalen Truhe ist ebenfalls immer eine Waffe – eine
Truhe ohne Waffe wäre eine Enttäuschung.

Gefallener Loot ist 0,7 s gesperrt (`armedAt`), damit man ihn sieht statt ihn
im selben Tick einzusammeln.

**Schild**: `Player.shield` (max 100) fängt Schaden zuerst ab; erst der Rest
geht an die Lebenspunkte. Der Schild startet bei 0, Loot füllt ihn.

**Waffen**: Beim Spawn und nach jedem Tod gibt es nur Pistole und
Schrotflinte (`weaponMask`). Sniper, Minigun und Rakete kommen aus Truhen oder
den festen Spawns; der Server lehnt gesperrte Wechsel ab (`weapon-locked`).

**Client**: `LootEntity` (rotierendes, schwebendes Modell mit leuchtendem
Seltenheits-Ring), `ChestEntity` (Holz, Metallbänder, goldenes Schloss,
aufklappender Deckel mit Goldfutter), HUD mit blauem Schildbalken über den
Lebenspunkten, `[E] Loot-Kiste öffnen` in Reichweite und Pickup-Toast + Ton.

Für Tests gibt es die Join-Option `unlockAll` (Client: `?unlock=1`), damit
Prüfskripte alle Waffen nutzen können.

### Aktionsleiste

Unten in der Mitte steht eine kontextabhängige Leiste (`Hud.setActions()`), die
mit dem Zustand umschaltet statt feste Tastenlisten zu zeigen:

| Modus | Einträge |
| --- | --- |
| **Waffen** | Shift Sprint · Leertaste Springen · R Nachladen · V Perspektive · B Baumodus · Rechtsklick Schnellbau, dazu bei Sniper „F Zielfernrohr" und bei Minigun „F Vorwärmen" |
| **Bauen** | 1/Y Wand · 2/X Boden · 3/C Rampe (aktives Teil leuchtet) · Rechtsklick/R Drehen · Linksklick Bauen (gehalten = Turbo) · B zurück |

`Hud` baut das DOM nur neu, wenn sich die Belegung wirklich ändert (Signatur-
Vergleich pro Frame). Die alten statischen Hinweise in Waffen- und Bau-Panel
sind entfallen, damit es genau eine Wahrheit über die Tasten gibt.

### Waffengefühl (Client)

- **Rückstoß:** `WeaponFeel` legt pro Schuss einen Kick auf die Kamera
  (`recoilKick` in Grad, Sniper 7°, Rakete 6°, Pistole 1,1°) und baut ihn
  exponentiell ab. Die Maus-Eingabe bleibt unberührt.
- **Kamerawackeln:** Explosionen im Radius von 28 m schütteln die Kamera, je näher
  desto stärker.
- **Lauftempo:** `moveSpeedMultiplier` bremst schwere Waffen (Sniper 0,8×,
  Minigun 0,68×, Rakete 0,72×).
- **Zielfernrohr:** F mit dem Scharfschützen zieht das FOV auf 28°, blendet
  die Scope-Maske ein und senkt die Maus-Empfindlichkeit auf 45 %.
- **Projektil-Optik:** `ProjectileEntity` zeichnet je Typ anders – weiße
  Tracer mit Schweif (Sniper), dunkle Schrotkugeln, farbige Plasmaspur
  (Blaster/Minigun), Rakete mit glühendem Heck und Rauchfahne.

### Leuchtspuren und Aufprall

`RibbonTrail` (`client/src/effects/RibbonTrail.ts`) baut aus den letzten
Positionen ein echtes 3D-Dreiecksband (zur Kamera ausgerichtet, AdditiveBlending,
`depthWrite: false`), das sich zur Spitze hin verjüngt:

- **Sniper:** beim Einschlag ein Strahl vom Lauf zum Treffer — weißer Kern,
  hellblaue Aura, 0,8 s Nachleuchten. Während des Flugs zieht das Geschoss
  dieselbe Spur hinter sich her.
- **Minigun/Blaster:** lange, orange-gelbe Lichtbänder (rollierendes Fenster aus
  12 Punkten) hinter jedem Geschoss.
- **Schrot:** feine, helle Luftspur pro Kugel.
- **Rakete:** großes Mesh mit flackernder Flamme plus dichte Rauchfahne aus
  wachsenden, verwehenden Kugeln.

`VfxManager` (`client/src/effects/VfxManager.ts`) übernimmt die Einschläge:

- **Einschuss-Decals:** dunkle Kreise mit glühendem Rand, an der Flächennormale
  ausgerichtet, 10 s sichtbar, Pool von 60 (keine Doppel-Decals an derselben
  Stelle).
- **Trümmer und Staub:** rotierende Quader in Materialfarbe (Wand grau, Kiste
  holzfarben) plus halbtransparente Staubwolke.
- **Raketenexplosion:** weißer Lichtblitz (`PointLight`), wachsende orange-rote
  Feuerkugel, flacher Schockwellen-Ring am Boden und dunkle Rauchsäulen.

### Minigun: Hitze und Überhitzung

- `heat` (0..1) steigt um 0,04 pro Schuss, kühlt mit 0,15/s ab und steht im
  Player-Schema; bei 100 % folgt eine **2,5-s-Sperre** (`isOverheated`).
- Im HUD erscheint ein kompakter Hitze-Balken unter dem Fadenkreuz (blau → gelb
  → rot, pulsierend bei Überhitzung).
- Die sechs Läufe glühen mit steigender Hitze rot-orange (`WeaponAttachment.setHeat`).
- `WeaponAudio` erzeugt den Motor als Sawtooth-Oszillator, dessen Frequenz mit
  der Drehzahl steigt (55 → 220 Hz), und ein kurzes Zischen beim Überhitzen.

## Bau-System

Wie in Fortnite: Wände, Böden und Rampen aus dem Stand bauen, um Deckung zu
schaffen oder auf Kisten und Bauwerke zu kommen.

| Taste | Wirkung |
| --- | --- |
| **B** oder **Q** | Baumodus an/aus |
| **N** | Schwierigkeit der KI durchschalten |
| **1 / 2 / 3** oder **Y / X / C** | Wand · Boden · Rampe |
| **Mausrad** | Bauteil durchschalten (im Waffenmodus: Waffe) |
| **R** | Bauteil um 90° drehen (im Waffenmodus: nachladen) |
| **Linksklick** | bauen (im Waffenmodus: schießen) · **gehalten** = Turbo-Bau |
| **Rechtsklick halten** | Drehen (wie R); im Waffenmodus Schnellbau |

### Turbo-Bau (gehaltene Maustaste)

Im Baumodus baut ein **Klick** ein Teil. Bleibt die linke Maustaste gedrückt,
baut der Client alle **150 ms** (`TURBO_BUILD_INTERVAL_MS`) das aktuelle Zielfeld
nach. Beim Laufen und Schwenken wandert das Feld von selbst weiter — eine Wand
oder ein Boden entsteht also im Rutsch, ohne Einzelklicks. Ungültige Felder
(belegt, ohne Halt, außerhalb der Arena) werden übersprungen; der Server sieht
nur echte Aufträge.

Der Server hat zwei Takte: **180 ms** für Einzelklicks (`BUILD_INTERVAL_MS`) und
**150 ms** für Aufträge mit `turbo: true`. Das Baupaket verkürzt beide auf 99 ms.
Ohne den zweiten Takt würde jeder zweite Turbo-Auftrag an der Bremse hängen.

### Schnellbau per Rechtsklick

Rechtsklick **halten** zeigt immer die grün/rote Bauvorschau, ohne den Waffenmodus
zu verlassen — auch mit Sniper oder Minigun. Zielfernrohr und Vorwärmen liegen auf
**Shift**. Während der Vorschau:

- **Mausrad** wechselt Wand → Boden → Rampe (im Waffenmodus sonst die Waffe)
- **R** dreht um 90° (im Waffenmodus sonst nachladen)
- **1/2/3** oder **Y/X/C** wählen ebenfalls ein Bauteil, ohne den Baumodus zu öffnen

**Loslassen baut.** Geht dabei der Fokus oder der Pointer Lock verloren, wird die
Vorschau verworfen und nichts gebaut — kein Fehlklick beim Alt-Tab. Im Baumodus
dreht Rechtsklick stattdessen; gebaut wird dort mit Linksklick.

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
| nach oben (> 25°) | mindestens **eine Etage höher** |
| oberes Rampenende | **eine Etage über der Rampe** (`gridY + 1`) |

Beim Hochlaufen einer Rampe liegt der Zielpunkt am oberen Ende schon auf der
nächsten Etage – die Platte landet dort und nicht unten auf dem Boden. Zusätzlich
kennt das Einrasten die Rampe selbst (`BuildNeighbourhood.rampLevelAt`): steht man
oben auf ihr, gilt `Rampenetage + 1` auch bei steilem Blick nach unten. Wände und
Rampen bleiben bewusst auf der eigenen Fußebene und eine Zelle voraus; dort zählt
der Blickwinkel nicht mit, sonst würde man beim Schrägschauen in die eigene Zelle
bauen.

### Runterbauen an der Abbruchkante

Zeigt der Blick **steiler als 30° nach unten** (`RAMP_DOWN_DEG`) und ist eine
**Rampe** gewählt, rastet sie eine Etage tiefer ein (`gridY - 1`) und richtet sich
selbst aus: die hohe Kante zeigt zum Spieler, die niedrige nach vorn — man läuft
die Kante also hinunter statt daran zu hängen. Wände und Böden behalten ihre
bisherige Höhe; die Drehung der Rampe kommt aus `rampDownRotation(yaw)` und wird
im selben Feld an den Server geschickt.

Wichtig für die Höhen: `pitchUp` in `shared/` zählt **positiv nach oben**.
`InputController.pitch` zählt positiv nach unten und wird erst an der Grenze
umgedreht (`BuildController.computeAim`).

| Bauteil | HP | Form |
| --- | --- | --- |
| **Wand** | 300 | 4 × 4, 0,3 dick, blockiert Bewegung |
| **Boden** | 240 | 4 × 4, begehbar |
| **Rampe** | 300 | 45°-Schräge über ein Feld, begehbar |

Die Haltbarkeit ist gegen die Waffen im Spiel gerechnet: Blaster 120 DPS,
Schrotflinte 144 pro Salve, Pistole 82 DPS. Eine Wand hält damit 2,5 s
Blasterfeuer, drei Schrot-Salven oder 17 Pistolentreffer aus - ein einzelner
Treffer reißt keine Deckung mehr ein. Raketen löschen Bauteile im Radius
weiterhin sofort (Druckwelle, siehe oben).

### Raster

`GRID_SIZE = 4`. Waagerecht rasten Bauteile auf den **Rasterlinien** ein (Feld `g`
liegt bei `g × 4`), damit ein Teil genau dort steht, wohin man zielt. Senkrecht wird
in Stufen geschichtet: Feld 0 = 0 bis 4, Feld 1 = 4 bis 8. Pro Feld ist **ein**
Bauteil erlaubt; der Server lehnt belegte Felder mit `belegt` ab, ebenso Felder
ausserhalb der Arena (`ausserhalb`) und mehr als 240 Teile (`limit`).

Das Raster reicht bis zum Kartenrand: 60 m Halbbreite / 4 m = 15 Felder je
Seite, also Feld -15 bis 14 — beide Kanten liegen exakt auf der Arenakante.

### Verbindungs-Prüfung (Stützpunkte)

Ein Bauteil hängt nicht in der Luft. `shared/building/BuildSupport.ts` beantwortet
die Frage „darf hier gebaut werden?“ mit vier Quellen:

| Stützpunkt | Bedingung |
| --- | --- |
| **Boden** | Etage 0 |
| **Gelände** | Feld liegt bis 0,9 m (`SUPPORT_TERRAIN_TOLERANCE`) über der Geländehöhe |
| **Statik** | Deck, Mauer oder Kiste der Karte — der Raum fragt seine Rapier-Welt per Strahl durch die Zellsäule |
| **Bauteil** | direkt darunter, waagerecht daneben auf derselben Etage, oder als **Kante** eine Etage tiefer (Dach auf Wänden, Platte über der Rampe) |

Wände brauchen eine Fläche unter sich oder eine Wand neben sich — eine bloße
Kante trägt sie nicht. Client und Server rufen dieselbe Funktion auf: die
Vorschau ist **rot**, wo der Server mit `kein-halt` ablehnen würde, und der
Turbo-Bau überspringt solche Felder.

### Weiche Vorschau und Einrast-Animation (Client)

- `BuildPreview` springt nicht mehr von Rasterpunkt zu Rasterpunkt, sondern zieht
  mit einem **60-ms-Lerp** (`BUILD_PREVIEW_LERP_MS`) hinterher. Beim Laufen und
  Schwenken wirkt das Bauen dadurch butterweich; ungültige Plätze sind rot und
  etwas blasser, gültige grün.
- `BuildingView` lässt jedes neue Teil in **80 ms** (`BUILD_PIECE_SNAP_MS`) von
  82 % auf 100 % wachsen — ein kurzes Einrasten statt eines ploppenden Quaders.
  Der Maßstab läuft pro Frame in `BuildingView.update(now)`.

### Server

`BuildingPiece` haelt Rasterposition, Drehung und HP. `BuildingSystem` verwaltet
alle Teile: `place()` prueft das Feld, `damageAtPoint()` wendet Projektil-Schaden an
und entfernt das Teil bei 0 HP. Traegt die Nachricht Blickdaten, rechnet `place()`
das Feld mit `snapBuildTarget()` aus `shared/` neu – dieselbe Funktion wie die
Vorschau des Clients. Mit `requireSupport` lehnt es zusätzlich Felder ohne
Stützpunkt ab (`kein-halt`); `rampLevelAt()` liefert die Rampenetage fürs
Hoch-Snapping. Die Client-Darstellung laeuft als
`MapSchema<BuildingPieceSchema>` im `GameState` – neue und zerstoerte Teile kommen
somit ohne Zusatznachricht bei allen an.

### Client

- `BuildController` – Modus, Bauteil, Drehung, Zielfeld vor der Figur (Blickdaten
  für `snapBuildTarget()`; eine abwärts gerichtete Rampe bringt ihre Drehung mit)
- `BuildPreview` – halbtransparentes Modell, grün wenn frei **und** getragen, rot sonst
- `BuildingView` – Modelle der platzierten Teile, faerbt sie nach HP ein, 80-ms-Einrasten
- Physik: `sampleBuildingSurface()` liefert die begehbare Flaeche, `moveAlongSurfaces()`
  schiebt entlang steiler Kanten, `resolvePieceCollisions()` schiebt aus Wänden heraus

### Rampen und Kollision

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

## Physik

Die Bewegung läuft über **Rapier 3D** (`@dimforge/rapier3d-compat`), nicht mehr über
eine Höhenfunktion. `shared/physics/PhysicsWorld.ts` kapselt die Welt:

| Methode | Zweck |
| --- | --- |
| `PhysicsWorld.initialize()` | lädt das WASM – **vor** Server- und Client-Start |
| `addTerrain(terrain)` | Landschaft als Rapier-**Heightfield** (65 × 65) |
| `addArenaFloor()` / `addCrate()` | flacher Boden (Werkzeugkarte) und Kisten |
| `addCylinder()` | Baumstämme der Vegetation |
| `addBuildingPiece()` | Bauteil als echte 3D-Box, Rampen um 45° gekippt |
| `removeCollider()` | Bauteil zerstört → Collider weg |
| `createCharacter()` | kinematische Kapsel + Character-Controller |
| `moveCharacter()` | Bewegung mit Kollisionsauflösung, meldet Bodenkontakt |
| `raycast()` | Treffer für Projektile und Sichtlinien |

Der Character-Controller ist eingestellt auf **maxSlopeClimbAngle 50°** (steiler
wird nicht erklommen), **minSlopeSlideAngle 55°** (darüber rutscht man ab) und
**Snap-to-Ground 0,5**. Rampen sind echte gekippte Boxen – deshalb kann man sie
hochlaufen, an der Oberkante mit Schwung abheben, fallen und **unter** ihnen
hindurchlaufen (wenn die Deckenhöhe reicht).

Hügel und Senken sind **kein** flacher Boden mit Bemalung: `buildMapPhysics()`
trägt statt der Bodenplatte `ColliderDesc.heightfield(...)` mit exakt den Daten
aus dem `TerrainGenerator` ein. Rapier liest die Matrix spaltenweise (entlang Z);
`getHeightfieldSamples()` sortiert die Höhenkarte entsprechend um, sonst stünde
die Landschaft in der Physik an der Diagonale gespiegelt. Server und Client
rufen dieselbe Funktion, deshalb treffen Raycasts auf beiden Seiten identisch.

### Wer rechnet was

| | Server (`GameRoom`) | Client (`GameApp`) |
| --- | --- | --- |
| Arena, Kisten, Bauteile | Collider aus denselben Konfigurationswerten | dieselben Collider |
| Bots | `moveCharacter` – autoritativ | – |
| Menschliche Figur | folgt der Clientposition (Kapsel für Raycasts) | **Client-Side-Prediction** mit derselben Physik |
| Projektile | **Raycast** pro Schritt gegen Wände, Rampen, Kisten, Figuren | nur Darstellung |

Die eigene Figur rechnet der Client selbst – die Steuerung fühlt sich dadurch
verzögerungsfrei an. Der Server führt dieselbe Geometrie und nutzt die Kapseln für
Raycast-Treffer, damit Schüsse dort ankommen, wo sie sollen. Eine
Rollback-Reconciliation (Server korrigiert den Client) ist bewusst **nicht**
eingebaut – bei LAN-Latenz ist der Unterschied nicht spürbar.

### Wichtig für Erweiterungen

- **Schwerkraft nur in der Luft anwenden.** Wirkt sie auch bei Bodenkontakt, sinkt
die Figur langsam in den Boden (der Controller holt nur einen Teil zurück). Genau
dieser Fehler ist beim Umbau aufgetreten.
- **Raycasts brauchen einen Simulationsschritt.** `PhysicsWorld` merkt sich
strukturelle Änderungen und holt den Schritt in `raycast()` nach.
- **Kollisionsabfragen nur nach `initialize()`** – sonst wirft der Konstruktor.
- **Bauteile setzen auf der Feldhöhe auf.** `cellGroundHeight()` nimmt den
  höchsten Punkt des 4 × 4-Feldes; `BuildingPiece.baseY` steht im Schema, damit
  Vorschau, Client-Modell und Rapier-Collider dieselbe Unterkante benutzen. Eine
  Wand im Hang schwebt dadurch nicht, sie steckt höchstens ein Stück im Boden.

### Zustandsautomat und Sensorik

Die KI ist in drei Schichten geteilt:

```
BotPerception   Raycast-Sensorik: freie Sicht / statische Box / Bauteil
BotBrain        Zustandsautomat, entscheidet nur (liefert BotIntent)
BotController   führt aus: Rapier-Bewegung, Zielen mit Trägheit, Schießen
```

| Zustand | Auslöser | Verhalten |
| --- | --- | --- |
| **PATROL** | kein Ziel in Sichtweite | zufällig wandern |
| **ENGAGE** | freie Sicht | 10–15 m halten, seitlich strafen, gelegentlich springen, schießen |
| **FLANK** | statische Box im Weg | seitlichen Punkt mit freier Sicht umlaufen |
| **BREACH** | **Bauteil** im Weg | gezielt auf das Bauteil schießen, bis das Feld frei ist (max. 6 s) |
| **TURTLE** | unter 45 HP oder Treffer (6 s Cooldown) | geschlossene 1x1-Box: vier Waende plus Dach, im 220-ms-Takt |
| **FORTIFY** | nur `[BOT] Architekt`, ruhige Phase (kein Gegner unter 14 m, 3 s kein Treffer) | zweistoeckige Festung mit Rampe, Hochlaufen und Aussichtsplattform |

`BotPerception.scan()` unterscheidet die Blockade-Art bewusst: nur bei einem
**Bauteil** lohnt BREACH (Zerstören), nur bei einer **statischen Box** lohnt FLANK
(Umlaufen). Die Sichtlinie ist ein Rapier-Raycast, kein Sichtkegel.

### Wegfindung: NavGrid und A*

```
NavGrid       begehbares Raster mit drei Ebenen: Boden, Deck (4,4 m), Spitze (7,4 m)
Pathfinder    A* mit 4 Nachbarn je Ebene, Rampen als Kanten, binaerer Heap
BotIntent     liefert eine Wegpunktliste (path) mit Hoehe statt nur einer Richtung
```

- Raster: 60 x 60 Zellen je 2 m (Karte 120 m) mit einer Ebene je Deckhoehe
  (Boden, Tunneldaecher 3 m, Bunkerdach 3,2 m, Bruecken 4,2 m, Turmdeck 5 m,
  Wachposten 6,2 m, Spitze 8 m). Begehbar ist nur, wo es wirklich eine Flaeche
  gibt; unter einer Bruecke bleibt der Boden frei - ein Bot laeuft dort weiter,
  statt auf die Bruecke zu springen.
- Rampen sind Kanten zwischen den Ebenen (`ARENA_NAV_RAMPS`), keine Sperren.
  Wer aufs Turmdeck will, bekommt einen Pfad ueber die Nord- oder Suedrampe;
  der Wegpunkt springt dabei von y = 0 auf y = 4,4. Die Rampenkoerper selbst
  sind am Boden gesperrt, damit niemand unten durch die Schraege laeuft.
- Feste Hindernisse kommen aus `ArenaLayout` (`ARENA_GROUND_BLOCKERS`): Pfeiler,
  Tunnelwaende, Container, Stuetzen. Fuer den Tunnel-Durchgang werden Zellen
  ueber ihre Mitte geprueft - eine 2-m-Zelle an einem Pfeiler bleibt begehbar,
  wenn der Bot an ihr vorbeipasst. Dafuer wird um Spielerradius plus 0,15 m
  verdickt.
- **Gelaende:** Zellen auf Fels- und Gelaendekanten ueber 45 Grad werden
  gesperrt (`getSlopeAt` misst die steilste Kante der Rasterzelle, nicht einen
  weichen Mittelwert). Laufwege sind ausgenommen - dort ist der Boden
  eingeebnet und bleibt frei. Pfadpunkte tragen die echte Hoehe aus
  `nav.heightAt()`, damit der Bot wirklich ueber den Huegel laeuft.
- **Vegetation:** Baumstaemme und grosse Felsen sperren ihre Zelle (Radius plus
  Spielerbreite). Kleine Steine und Gras stehen nur optisch im Weg.
- Gebaute Waende blockieren **ihre** Ebene (eine Wand auf dem Deck sperrt nicht
  den Boden darunter). Weil 0,3 m duenne Waende sonst zwischen zwei Zellmitten
  fallen, wird die duenne Achse ueberlappend eingetragen. Referenzzaehlung:
  erst die letzte Wand auf einer Zelle gibt sie wieder frei. Gebaute Boeden
  machen ihre 4-m-Platte begehbar, gebaute Rampen verbinden die Ebene darueber.
- Start- und Zielzelle werden auf die naechste freie Zelle gezogen (Ringe bis
  4 Zellen). Ein Ziel knapp hinter einer Wand bleibt so erreichbar.
- Pfade werden vereinfacht (kollineare Zwischenpunkte raus) und 1,5 s gecacht.
  Wandert das Ziel mehr als 1 m, wird neu gerechnet; erfolglose Suchen sind
  300 ms gesperrt.
- Der Controller folgt den Wegpunkten mit 0,8 m Toleranz und prueft dabei die
  Hoehe. Das Anti-Feststecken sitzt im **BotBrain**: bleibt ein Bot mit Pfad
  450 ms am Fleck, verwirft er den Pfad, springt einmal und rechnet neu.
  Nur **PATROL**, **FLANK** und der Hochlauf des Architekten nutzen Pfade;
  **ENGAGE** bleibt direkt.

Zwei Hooks halten das Raster aktuell: `placePiece()` trägt eine Wand ein,
`damagePieceById()` trägt sie beim Zerstoeren wieder aus. Eine zerschossene Wand
öffnet den Weg also sofort.

### Bau-Blueprints

`TURTLE` und `FORTIFY` setzen keine Einzelwand mehr, sondern eine Sequenz im
**220-ms-Takt**:

| Blueprint | Wer | Schritte |
| --- | --- | --- |
| **TURTLE_BOX** | jeder Bot unter 45 HP (oder nach Treffer) | vier Waende rund um die eigene Zelle, zuletzt das Dach - geschlossen |
| **ARCHITEKT_FORTRESS** | nur `[BOT] Architekt`, in ruhigen Phasen | drei Stuetzwande, Rampe, dann Tor auf y > 2: Boden-Plattform und drei Bruestungen |

`BuildBlueprint.nextStep(now, bot)` gibt hoechstens alle 220 ms einen Schritt
heraus; belegte Felder werden uebersprungen. Der Bauauftrag traegt den
Bauteil-Typ mit. Der Architekt erkennt sich am Namen (`/architekt/i`).

Die Festung ist zweistoeckig: Die Rampe steht auf der Gegnerseite und zeigt mit
der hohen Kante zur Basis. Nach der Rampe wartet der Blueprint an einem Tor,
bis der Bot auf **y > 2** gelaufen ist; erst dann kommen Plattform und
Bruestungen. Die Gegnerseite bleibt oben offen - von dort schiesst der
Architekt hinunter. Am Arena-Rand wird die Basis eine Zelle nach innen
geklemmt und die Rampe notfalls gedreht, damit Rampe und Hochlauf-Route im
Raster bleiben; bei der Schutzbox entfallen Waende, die ausserhalb laegen
(sonst steckte der Bot in einer Wand).

Damit die Arena nicht zuwaechst, hat jeder Bot ein **Bau-Budget** von 40
Teilen je Karte (`MAX_OWNED_PIECES`). Das war frueher 2 mit der Begruendung
"ein Bauwerk gleichzeitig" - weil Bauteile nur durch Beschuss verschwinden,
hiess das in der Praxis **ein Bauwerk pro Runde**: Nach der ersten Festung
(8 Teile) oder Schutzbox (5 Teile) war der Bot fuer den Rest der Runde
blockiert und baute nie wieder. Heute deckelt das Budget nur noch die Menge:
"Ein Bauwerk gleichzeitig" ergibt sich aus der Sequenz selbst (solange ein
Blueprint laeuft, startet kein neues) und aus den Pausen - 6 s nach einer
Schutzbox, **45 s** nach einer Festung (`FORTIFY_COOLDOWN_MS`). Damit setzt
der Architekt ueber eine 4-Minuten-Runde verteilt mehrere Tuerme statt drei
auf einmal in der ersten halben Minute. Ein laufendes Bauwerk wird nie mitten
in der Sequenz abgebrochen; nur der Architekt bricht ab, wenn er beim Bauen
getroffen wird.

Wer das Bauen live pruefen will: `pnpm test:brain` deckt Blueprint-Takt,
Cooldown und Budget ab; im Spiel baut der Architekt in ruhigen Phasen, alle
anderen Bots boxen sich ein, sobald sie unter 45 HP fallen oder getroffen
werden.

### Menschliches Zielen

Bots zielen nicht sofort, sondern ziehen ihre Ziellinie mit begrenzter
Geschwindigkeit nach (`turnRate`: 2,2 / 3,8 / 6,5 rad pro Sekunde je Stufe) und
streuen zusätzlich um `aimError`. Dazu Reaktionszeit vor dem ersten Schuss –
zusammen wirkt es wie ein menschlicher Gegner, nicht wie ein Aimbot.

### Waffenwahl

| Distanz | Waffe |
| --- | --- |
| unter 8 m | Schrotflinte (12 Schrote, One-Shot unter 5 m – mit 350 ms Wechsel-Delay) |
| 8 m und mehr | Blaster (schnelle Feuerrate) |

Nach dem Wechsel auf die Schrotflinte wartet ein Bot **350 ms**, bevor der erste
Schuss fällt (`SHOTGUN_READY_DELAY_MS`). Sonst würde ein Gegner, der in
Nahkampfreichweite kommt, ohne Vorwarnung aus dem Stand sterben.

## KI-Gegner

Drei Bots sind von Anfang an in der Arena: **Roter Wolf** (Pistole), **Rote Klaue**
(Schrotflinte) und **Roter Schatten** (Blaster) – rote Figuren mit eigenen Namen,
🤖 im Scoreboard.

Sie wandern zufällig umher, weichen Kisten und Bauwerken aus, visieren den nächsten
Spieler an (Menschen zuerst), halten Abstand, laufen dabei seitlich und schießen nur,
wenn die Sichtlinie frei ist. Ein Bot ist ein echter Eintrag in `state.players`
(`isBot = true`) – Schaden, Eliminierung, Respawn nach 3 Sekunden und Punkte laufen
deshalb durch exakt dieselben Wege wie bei menschlichen Spielern.

### Schwierigkeiten

Umschalten mit **N** (gilt sofort für alle Bots) oder beim Beitritt über die URL:
`http://localhost:5173/?difficulty=hard`.

| Stufe | Reaktion | Zielfehler | Schussweite | Sicht | Tempo | Abstand |
| --- | --- | --- | --- | --- | --- | --- |
| **Leicht** | 900 ms | 0,13 rad | 14 | 20 | 0,55× | 9 |
| **Normal** | 450 ms | 0,055 rad | 20 | 26 | 0,72× | 7 |
| **Schwer** | 200 ms | 0,02 rad | 26 | 32 | 0,92× | 5 |

Die Werte stehen in `shared/ai/BotDifficulty.ts`; der Client zeigt die aktive Stufe im
Scoreboard an. Ohne Reaktionszeit und Zielfehler wären die Bots unspielbar genau –
mit den Standardwerten („Normal") überlebt man im freien Feld einige Sekunden statt
gar nicht.

### Warum Bots normale Spieler sind

`BotManager` legt sie beim Start des Raums in `state.players` und ruft in jedem
Simulationsschritt `BotController.update()` auf. Weil sie normale Schema-Einträge
sind, braucht der Client keine Sonderbehandlung: Figur, Lebensbalken, Namensschild
und Scoreboard funktionieren unverändert.

## Spielregeln

- 100 HP, ein Pistolentreffer kostet 13 HP (acht Treffer eliminieren)
- Bei 0 HP: „Eliminiert! Respawn in 3…", danach 100 HP an zufälligem Startpunkt
- Eliminierte sind eingefroren: kein Laufen, kein Schießen, nicht treffbar
- Über jedem Mitspieler schwebt ein Lebensbalken (grün → gelb → rot)
- Eigene HP groß oben links, mit Blitz und Wackeln beim Treffer
- Ein Abschuss = ein Punkt für den Schützen (Eigenbeschuss zählt nicht)
- Im Teammodus: kein Schaden und keine Explosionstreffer unter Teamkameraden,
  jeder Kill zählt für das eigene Team, Sieg bei 25 Team-Kills
- Bots greifen im Teammodus nur Gegner an und schießen keine Deckung von
  Teamkameraden kaputt

## Wer rechnet was

```
Client ──state (20/s)────► GameRoom ──patch (30/s)──► alle Clients
Client ──shoot───────────► GameRoom ──player-hit / player-eliminated / player-respawned
```

- **Eigene Bewegung:** rechnet der Client (sofortige Reaktion). Der Server übernimmt
  die Position und klemmt sie auf die Arena.
- **Projektile, Treffer, HP, Respawn:** rechnet ausschließlich `GameRoom` mit 60 Hz.
  Kein Client kann sich HP zurückgeben oder einen Treffer erfinden.
- **Zustand:** läuft über das Colyseus-Schema (`GameState` → `players`, `projectiles`).
  HP und `alive` stecken im Zustand, deshalb braucht es für die HP-Anzeige keine
  eigene Synchronisation.

## Gemeinsame Konstanten

Alles Zentrale steht in `shared/config/GameConfig.ts`:

| Konstante | Bedeutung |
| --- | --- |
| `NETWORK` | Port 2567, Host `0.0.0.0`, Raumname, 20 Client-Updates/s |
| `ARENA` | halbe Kantenlänge, Gitter (Alt-Arena, Werkzeugkarte) |
| `WORLD` | gespielte Karte: halbe Kantenlänge 60, Sektor 40, NavGrid 2 m |
| `ROUND` | Rundendauer (4 min) und damit der Takt der neuen Karten |
| `PLAYER` | 100 HP, Tempo, Sprungkraft, Schwerkraft, Radius |
| `PROJECTILE` | Tempo, **25 Schaden**, Lebensdauer, 190 ms Feuerrate |
| `RESPAWN` | **3000 ms** |
| `CAMERA` | First Person (Auge 1,6 · FOV 80 · Blick ±1,25) und Third Person (Abstand 6,2 · FOV 72) |
| `ARENA_CRATES` / `ARENA_STRUCTURES` | Kisten und Bauwerke (`shared/map/ArenaLayout.ts`) |

Server und Client importieren dieselbe Datei – eine Änderung wirkt überall.

## Testen

```bash
pnpm dev:server    # Terminal 1
pnpm test          # Terminal 2
```

`scripts/smoke-test.mjs` verbindet zwei echte Colyseus-Clients und prüft:
Verbindung, Spielerzahl, Namen, Start-HP, Positionsabgleich, 25 Schaden,
Eliminierung nach vier Treffern, eingefrorene Eliminierte, Respawn nach 3 Sekunden
mit vollen HP, Kisten als Deckung und das Verlassen des Raums.

Für das Waffen-System kommen dazu: Startwaffe und Munition, Schaden und
Geschwindigkeit im Projektil, Waffenwechsel, 5 Schrotkugeln mit Streuung,
Nachladen (Start, Dauer, volle Munition), Feuerraten-Bremse des Blasters und der
komplette Waffen-Reset beim Respawn.

Für das Bau-System: Platzieren von Wand und Boden mit den richtigen HP, Ablehnung
belegter Felder und Feldern ausserhalb der Arena, Zerstörung einer Wand nach vier
Treffern (18 Schaden, Haltbarkeit aus der Bauteil-Config) sowie der Nachweis, dass
der Boden daneben stehen bleibt.

Für die KI: drei Bots mit roter Farbe, eigenen Namen, HP und Waffen, nachweisbare
Bewegung, Schaden durch Spielertreffer, Eliminierung, Punkte und Wiederbelebung nach
drei Sekunden. Dazu das Umschalten der Schwierigkeit – inklusive Ablehnung
ingueltiger Werte.

Typprüfung:

```bash
pnpm typecheck     # alle drei Pakete
pnpm build         # Client bauen
```

Deterministische Tests ohne Server und Browser:

```bash
pnpm test:world     # 50 Pruefungen: Determinismus, 120-m-Mass, Bauwerke, Spawns,
                    #                   Truhen, Laufwege, Rampe + A*, Server = Client
pnpm test:terrain   # 37 Pruefungen: Hoehenkarte, Plateaus, Heightfield = Karte,
                    #                   Vegetation, Felskanten, Bauen im Hang,
                    #                   Laufen auf dem Gelaende
pnpm test:openworld # 64 Pruefungen: 480-m-Welt, Seen/Berge, 4 Festungen,
                    #                   goldene Truhen, Felsbogen (Ringloch, Rampe, Krone),
                    #                   Explosiv-Faesser, Sprungpads, Chunks, Durchlaufen,
                    #                   Server-Heightfield = Chunk-Heightfield
pnpm test:impulse   # 18 Pruefungen: Druckwelle, Rocket-Jump-Formel, BFS-Einsturz,
                    #                   dynamische Faesser, Kettenreaktion, Wegstoss
pnpm test:stealth   # 28 Pruefungen: Gras-Zonen aus dem Seed, kein Gras im Wasser
                    #                   oder Fels, 2-s-Tarnung, Bot-Sicht unter 4 m
pnpm test:stealth-live # 9 Pruefungen am echten Server: Graszone -> concealed,
                    #                   Schuss hebt Tarnung auf, 2 s spaeter wieder
                    #                   getarnt, im Wasser nie
pnpm test:map       # 123 Pruefungen: Symmetrie, Startpunkte, Truhen auf Grund,
                    #                   Rampen/Tunnel/Bruecken begehbar,
                    #                   Server- und Client-Collider identisch
pnpm test:ramp      # 20 Pruefungen: Steigung, Drehung, Stufen, Kleben
pnpm test:building  # 49 Pruefungen: 3D-Blickpunkt, Etagenrundung, Blick hoch/runter,
                    #                   Client = Server, Naht Rampe/obere Platte
pnpm test:turbo     # Turbo-Bau (150 ms), Hoch-/Runter-Snapping, Stuetzpunkte,
                    #                   Siegbedingung 15/25, Podest, Arena-Reset
pnpm test:round-loop # 48 Pruefungen: Kill-Limit, Endlos, Support-Punkte, winnerTitle,
                    #                   neuer worldSeed, Terrain/Festungen/Truhen/Spawns
pnpm test:physics   # 38 Pruefungen: Rapier, Raycasts, Splash-Deckung, Durchschlag, Explosionsradius
pnpm test:brain     # 50 Pruefungen: Sensorik, TURTLE/FORTIFY, Waffenwahl, Pfade, Bau-Budget, Anti-Feststecken
pnpm test:pathing   # 36 Pruefungen: 2-m-NavGrid, A*, Ecken, Waende, gebaute Rampe
pnpm test:blueprint # 58 Pruefungen: Reihenfolge, 220-ms-Takt, Tor, Festung am Rand
pnpm test:follower  # 6 Pruefungen: Follower laeuft in echter Physik um die Kiste
pnpm test:arena-nav # 26 Pruefungen: Tunnel, Rampe aufs Deck, Bruecke, Ebenen
pnpm test:ballistics # 81 Pruefungen: Abfall, Schwerkraft, Zuendung, DPS, Scope, Anlauf, Hitze
pnpm test:ammo      # Magazin/Reserve, Trockenklick, Auto-Fallback, Spitzhacke, Kill-Drop
pnpm test:skin      # 41 Pruefungen: Skins, Akzentfarben, Rucksaecke, Bot-Looks, Schema
pnpm test:team      # Teammodus: Team-Wahl, Freundschutz, faire Bots, Deckung, Punkte
pnpm test:lobby     # Raumnamen, Passwort-Regeln, Metadaten, Raumliste
pnpm test:backpack  # Rucksaecke, Munition, Fallschaden, Team-Gleiter, Motor, Cooldowns
```

Navigation im echten Server (Server muss laufen):

```bash
pnpm test:nav       # drei Bots, 20 s: Strecke, Stillstand, Arena-Grenze
pnpm test:round     # Karten-Seed, Truhen, Rundenwechsel (neuer Seed, neue Spawns)
pnpm test:weapons   # Sniper-Tracer, Minigun-Anlauf, Rakete zerstoert Bauteile im Radius
pnpm test:team-live # Teammodus am echten Server (startet eigenen Server auf 2599)
pnpm test:build-live # Bauen am echten Server (2603): Turbo-Takt, kein-halt, Stapeln
pnpm test:ammo-live # Spitzhacke, Trockenklick/Auto-Wechsel und Kill-Drop am echten Server (2602)
pnpm test:backpack-live # Rucksaecke am echten Server (2598): Paket, Aufheben, Sturz, Gleiter, Sani
pnpm test:lobby-live # Lobby am echten Server (2604): zwei Raeume, Liste, Passwort, autoDispose
```

## Hinweise

- **pnpm 11** verlangt eine Freigabe für Build-Skripte. Sie steht als `allowBuilds`
  in `pnpm-workspace.yaml` (esbuild braucht sein Postinstall). Ändern mit
  `pnpm approve-builds`.
- **tsx und Decorators:** Der Server startet mit
  `tsx --tsconfig ../tsconfig.base.json`. Ohne den Flag würde esbuild die
  Schema-Decorators als ES-Decorators übersetzen und Colyseus bricht beim Start ab.
- **Firewall:** Beim ersten Start fragt Windows nach Netzzugriff – private
  Netzwerke erlauben, sonst erreichen andere Geräte Port 2567 nicht.
- **Standby:** `pnpm dev` hält den Rechner wach (siehe *Laptop bleibt wach*);
  einzeln geht das mit `pnpm keep-awake`.
- **Nur fürs Heimnetz:** keine Anmeldung, kein Anti-Cheat. Wer im WLAN ist, spielt mit.
- Three.js liegt im Client-Bundle, es braucht kein CDN und kein Internet.
- Die große Karte kostet wenig: Bauwerke und Deckung laufen über
  `InstancedMesh` (ein Draw-Call je Bauart), die Minimap backt ihre Umrisse
  einmal je Karte in ein Offscreen-Canvas.

## Performance: was ein normaler Laptop braucht

Die Karte ist 480 x 480 m groß und voller Einzelsteine. Vier Stellschrauben
halten die Frame-Zeit klein:

| Was | Vorher | Jetzt |
| --- | --- | --- |
| Pixeldichte | `devicePixelRatio` bis 2 | `Math.min(dpr, 1.5)` (`MAX_PIXEL_RATIO`) |
| Bloom | volle Fenstergröße | halbe (`BLOOM_SCALE` 0,5) |
| Schattenkarte | 2048, jeder Frame neu | 1024, statisch (`shadowMap.autoUpdate = false`) |
| Bauwerks-Draw-Calls | 86 (ein `InstancedMesh` je Steinmaß) | 14 (je Material und Schattenflag eine verschmolzene Geometrie) |
| Sichtweite | `camera.far` 1100, Nebel bis 760 m | `camera.far` 240, Nebel 150 → 240 m |
| HUD / Minimap | 60 Hz | 12,5 Hz (`HUD_INTERVAL`) |

**Verschmelzen statt instanzieren.** `WorldRenderer.buildStructures()` hängt
jede Box mit `applyMatrix4` in Weltkoordinaten und fügt sie je Material mit
`mergeGeometries` (`three/examples/jsm/utils/BufferGeometryUtils.js`) zu einer
Geometrie zusammen. 378 Blöcke aller Ring-, Bogen-, Tunnel- und
Plateau-Steine ergeben 9.072 Vertices - ein Klacks für die GPU, aber 14
Draw-Calls statt 86. Die Bäume, Palmen, Blumen, Felsen, Kisten und Fässer
bleiben `InstancedMesh`: dort ist die Geometrie identisch und nur die Matrix
unterschiedlich.

**Statische Schatten.** `RenderPipeline.refreshShadows()` fordert ein neues
Standbild an; aufgerufen wird es nur bei Kartenstart, gebauten oder zerstörten
Bauteilen, neuen Truhen, nachgeladenen Chunks und wenn das Schattenfenster
mehr als 40 m weiterzieht (`SHADOW_FOCUS_STEP`).

**FPS-Anzeige.** In der Debug-Box oben links (unter der Minimap) steht klein
`58 FPS · 41 DC` - Bilder pro Sekunde und Draw-Calls des letzten Frames
(`renderer.info`, über alle Composer-Durchgänge gezählt). Unter 40 fps wird
der Text rot.

## Ideen für später

- Kisten als echte Physik (Springen auf Kanten, Herunterfallen)
- Teams, Punkte pro Runde, Rundentimer
- Waffen mit unterschiedlichem Schaden (Werte in `GameConfig`)
- Server-seitige Bewegung statt Client-Vorhersage mit Rollback
- Handgebaute Karten zusätzlich zum Generator (derselbe `ArenaMap`-Typ)
