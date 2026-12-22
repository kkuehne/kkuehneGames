# Klassen und ihre Aufgaben

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [03-aufbau.md](03-aufbau.md) · weiter: [05-grafik.md](05-grafik.md)

Wer was macht und wer was bewusst nicht kennt.

> Die Teilklassen der GameApp (GameLoop, GameUiBridge, RoomFlow, InputActions, MatchControls,
> CameraSync, LocalMovement, LocalPlayerSync, WeaponViewSync, BuildSync/BuildPlacement, LootSync,
> WorldSetup, ProjectileSync, Combat/Match/Loot/SkillEvents, LocalCombat) stehen in
> [03-aufbau.md](03-aufbau.md). Den Zustands-Umbau (GameApp unter 400 Zeilen) beschreibt
> [plan-gameapp-state.md](plan-gameapp-state.md) - inzwischen abgeschlossen.

| Klasse | Verantwortung | Kennt keine |
| --- | --- | --- |
| `GameApp` | Kompositionswurzel: Szene, Felder, Frame-Reihenfolge (`update`), vier Abfragen | Fachlogik (liegt in den Teilklassen) |
| `SceneBootstrap` | Szene, Kamera, RenderPipeline, Environment, Ego-Waffe, Bau-Darstellung | Spielzustand |
| `AppStartup` | Startlauf: Physik laden, Eingabe/HUD verdrahten, Netzwerk, Startmenue | Frame-Logik |
| `BodyState` | Bewegung der eigenen Figur: Position, Fall, Sprung, Sprungpad, Wegstoss, Gleiter | Darstellung, Netzwerk |
| `LocalPlayerSync` | eigene Figur aus dem Schema: Leben, Tod, Respawn, Sichtbarkeit, Haltung | Bewegung |
| `NetworkManager` | Verbindung, `state`/`shoot`/`switch-weapon`/`reload` senden, Ereignisse | Three.js |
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
