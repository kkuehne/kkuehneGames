# Aufbau des Monorepos

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [02-lobby.md](02-lobby.md) · weiter: [04-klassen.md](04-klassen.md)

Der komplette Dateibaum mit einer Zeile pro Datei - zum Nachschlagen.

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
│   ├── weapons/WeaponTypes.ts  WeaponStats + WEAPONS (pistol bis rocket, inkl. lmg)
│   ├── building/BuildingConfig.ts  Raster, Bauteil-Typen, Groessen, Fundament
│   ├── building/BuildingMath.ts    begehbare Flaechen, Wandkante, Treffer
│   ├── building/BuildSocketGraph.ts Sockets je Bauteil + Graph-Abfragen
│   ├── building/SurfaceEdgeDetector.ts Kanten, Standflaeche, Hang-Fundament
│   ├── building/BuildPlacementSolver.ts solveBuildPlacement: die eine Wahrheit
│   ├── building/BuildPlacement.ts   Kompatibilitaet: computeBuildPlacement/snapBuildTarget
│   ├── building/BuildSnapping.ts   3D-Blickpunkt, Blickdaten, Drehungen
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
│       ├── rooms/GameRoom.ts   Verdrahtung: Raum-Lifecycle, Zustand, Systeme
│       ├── rooms/CharacterMotor.ts  peakFallY je Spieler, Landung und Ausnahmen
│       ├── systems/           Fachlogik des Raums, je System eine Datei:
│       │                       MessageRouter (onMessage), CombatSystem (Schuss,
│       │                       Nahkampf, Nachladen), DamageSystem, DestructionSystem,
│       │                       SkillSystem + SkillLaserSystem + SkillProjectileSystem,
│       │                       AbilitySystem, BuildPlacementSystem, RoundSystem,
│       │                       WorldSystem, PlayerLifecycleSystem, SimulationTickSystem,
│       │                       StanceSystem, ActivitySystem, RoomInfoSystem,
│       │                       RoomSystem (Basis, Zugriff auf den Raumzustand),
│       │                       RoomContracts (Nachrichten-Typen, Konstanten)
│       ├── skills/CharacterSkillSystem.ts  Spezialangriffe (Q): Abklingzeit, Ziel, Einschlaege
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
│       └── ai/                 BotManager, BotController (+ BotMotion, BotWeapons),
│                               BotBrain (+ BotBrainAssault, BotBrainBuild,
│                               BotBrainMovement), BotPerception, NavGrid
│                               (+ NavGridPieces, NavGridTerrain), Pathfinder,
│                               BuildBlueprints
├── client/
│   └── src/
│       ├── main.ts             Einstiegspunkt
│       ├── core/GameApp.ts     Kompositionswurzel: Felder, Frame-Reihenfolge, Abfragen
│       ├── core/SceneBootstrap.ts  Szene, Kamera, Renderer, Ego-Waffe (einmal beim Start)
│       ├── core/AppStartup.ts  Startlauf: Physik, Eingabe, HUD, Netzwerk, Startmenue
│       ├── core/BodyState.ts   eigene Figur: Position, Fall, Sprung, Wegstoss, Gleiter
│       ├── core/GameLoop.ts    Frame-Takt, Delta-Klemme, FPS, HUD-Drosselung
│       ├── core/GameNetworkBridge.ts  Server-Ereignis -> Handler
│       ├── core/GameUiBridge.ts       HUD-Takt: Punkte, Karten, Overlays
│       ├── core/InputActions.ts      Tastatur/Maus: Bauen, Abzug, Slots, Q/F
│       ├── core/MatchControls.ts     Schwierigkeit, Bots, Endlos, FF, Respawn
│       ├── core/CameraSync.ts        Kamera pro Frame (Scope-Schwanken, Ego-Modell)
│       ├── core/LocalMovement.ts     eigene Bewegung: Laufen, Sprung, Pad, Gleitschirm
│       ├── core/LocalPlayerSync.ts   eigene Figur aus dem Schema (Leben, Tod, Respawn)
│       ├── core/WeaponViewSync.ts    Waffen-HUD, Zielfernrohr, Zweibein
│       ├── core/RoomFlow.ts          Startmenue, Beitritt, Raum verlassen
│       ├── core/StartupOptions.ts    URL-Optionen (?name=, ?bots=, ?seed= ...)
│       ├── core/DebugHooks.ts        window.__arena fuer Browser-Pruefungen
│       ├── core/weaponSlots.ts       Slot-Liste aus dem Schema lesen
│       ├── core/network/       CombatEvents, MatchEvents, LootEvents,
│       │                       SkillEvents, NetworkMessages (Ereignis-Typen)
│       ├── core/CameraController.ts  Kamera, Trauma-Shake, FOV-Punch
│       ├── core/NetworkManager.ts  die einzige Stelle mit Colyseus-Kontakt
│       ├── core/InputController.ts Tastatur, Maus, Pointer Lock
│       ├── graphics/RenderPipeline.ts   Renderer + EffectComposer (Bloom, ACES)
│       ├── graphics/TextureFactory.ts   prozedurale PBR-Texturen inkl. Klippe/Rasen/Seil
│       ├── graphics/EnvironmentBuilder.ts  Sky, PMREM-Environment, Wolken, Nebel
│       ├── graphics/TerrainRenderer.ts  Gelaende-Mesh mit Vertex-Farben und Schatten
│       ├── graphics/MeshMerge.ts        statische Teile je Material verschmelzen
│       ├── graphics/FoliageBuilder.ts   InstancedMesh fuer Baeume, Palmen, Felsen,
│       │                                Blumen und hohes Gras (Wind-Shader)
│       ├── map/WorldRenderer.ts   Meshes der Karte, InstancedMesh fuer Deckung
│       ├── world/TerrainBatch.ts  Gelaende-Chunks je Reihe zu einem Mesh verschmolzen
│       ├── world/JumpPadView.ts   alle Sprungpads als zwei InstancedMesh
│       ├── map/Minimap.ts         runde Minimap: Umrisse, Blips, Schuss-Pings
│       ├── world/ArenaBuilder.ts   Alt-Name, reicht an WorldRenderer weiter
│       ├── world/WorldSetup.ts    Welt, Gelaende, Chunks, Faesser je Runde
│       ├── entities/PlayerEntity.ts  Figur + Namensschild + Lebensbalken
│       ├── entities/ProjectileSync.ts  Geschosse aus dem Schema in die Szene
│       ├── entities/CharacterRig.ts  modulare Figur aus Einzelteilen (Skins, Rucksack)
│       ├── entities/CharacterAnimator.ts  Lauf-Zyklus, Sprung, Vorbeugen, Treffer-Zucken
│       ├── entities/HealthBar3D.ts   wiederverwendbarer 3D-Lebensbalken
│       ├── weapons/LocalCombat.ts      Abzug, Feuerrate, Muendungsfeuer, Minigun-Anlauf
│       ├── weapons/WeaponAttachment.ts Waffe am Traeger: Mechanik und Animation
│       ├── weapons/WeaponMeshFactory.ts Bauteile und PBR-Materialien der Waffen
│       ├── weapons/WeaponJuice.ts      Rueckstoss, Traegheit, Landung, Nachladen
│       ├── weapons/WeaponFeel.ts        Rueckstoss, Kamerawackeln, Zoom
│       ├── effects/RibbonTrail.ts      3D-Baender fuer Tracer und Strahlen
│       ├── effects/VfxManager.ts       Decals, Truemmer, Explosionen, Spezialangriff-Effekte
│       ├── audio/AudioManager.ts       Schuesse, Nachladen, Treffer, Minigun
│       ├── audio/WeaponAudio.ts        Minigun-Motor und Zischen
│       ├── entities/ProjectileEntity.ts Projektil-Optik je Typ (Tracer, Rakete, Schrot)
│       ├── entities/LootEntity.ts      schwebende Pickups mit Seltenheits-Ring
│       ├── entities/ChestEntity.ts     Truhen-Zustand: Deckelwinkel, Lage, Stufe
│       ├── loot/ChestGeometries.ts     Truhen-Assets (verschmolzen, Vertex-Farben)
│       ├── loot/ChestBatch.ts          alle Truhen als acht InstancedMesh
│       ├── loot/LootSync.ts      Loot, Truhen, Aufheben/Ablegen (Schema -> Welt)
│       ├── entities/BarrelView.ts      rote Explosiv-Faesser aus dem Schema
│       ├── building/BuildController.ts gewaehltes Bauteil (dauerhaft), Zielfeld
│       ├── building/BuildPreview.ts    halbtransparente Vorschau, 60-ms-Lerp
│       ├── building/BuildingView.ts    platzierte Bauteile aus dem Zustand, 80-ms-Einrasten
│       ├── ui/MatchEndOverlay.ts   Siegerehrung: Sieger/Team, Top 3, Support, Countdown
│       └── ui/Hud.ts           HP, Punkte, Waffe/Munition, Bau-Zeile, Todes-Overlay
├── scripts/smoke-test.mjs      automatischer Test mit zwei echten Clients
├── scripts/world.test.ts       Generator, Spawns, Truhen, Laufwege, Collider
├── scripts/stealth.test.ts     hohes Gras: Zonen, Tarnung, Bot-Sicht
├── scripts/stealth-smoke.ts    Tarnung am echten Server (startet eigenen Server)
├── scripts/skin.test.ts        Skins, Akzentfarben, Rucksaecke, Bot-Zuordnung, Schema
├── scripts/backpack.test.ts    Rucksaecke, Munition, Fallschaden, Motor, Cooldowns
├── scripts/backpack-smoke.mjs  Rucksaecke am echten Server (startet eigenen Server)
├── scripts/build-turbo.test.ts Turbo-Bau (85 ms), Ausrichtung, Hoch-/Runter-Snapping, Stuetzpunkte, Runden-Loop
├── scripts/round-loop.test.ts  Kill-Limit, Sieger-Titel, neuer worldSeed, Welt-Neubau
├── scripts/build-live-smoke.mjs Bauen am echten Server (Turbo-Takt, kein-halt, Stapeln)
├── scripts/team.test.ts        Teammodus: Zuweisung, Freundschutz, Punkte, KI-Regeln
├── scripts/map-round.smoke.mjs Rundenwechsel am echten Server
├── scripts/team-smoke.mjs      Teammodus am echten Server (startet eigenen Server)
├── scripts/lobby.test.ts        Raumnamen, Passwort-Regeln, Raumliste (ohne Server)
├── scripts/lobby-smoke.mjs      Lobby: zwei Raeume, Browser-Liste, Passwort (Port 2604)
└── docs/                       Dokumentation, ein Thema pro Datei (01-starten bis 19-hinweise)
```
