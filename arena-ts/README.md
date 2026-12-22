# Arena TS

Modulares 3D-Multiplayer-Spiel als TypeScript-Monorepo.
**Colyseus** im Backend, **Vite + Three.js** im Frontend, geteilte Konstanten in `shared/`.

> **Verbindliche Architektur-Richtlinie: [AGENTS.md](AGENTS.md)**
>
> Gilt fuer **jede** Aenderung, jeden Commit und jede neue Session in diesem Repo. Kurzfassung:
>
> 1. **Domaenen statt Sammelordner** - `shared/`, `server/`, `client/` strikt nach Fachgebiet
>    (`combat/`, `weapons/`, `building/`, `world/`, `loot/`, `skills/`, `ui/hud/`, `vfx/`, `audio/`).
> 2. **Max. 400 Zeilen pro Datei** - beim Erweitern wird ausgelagert, nicht angehaengt
>    (Pruefung: `pnpm lint:size`).
> 3. **OOP + SOLID** - neue Waffen, Items, Skills und HUD-Widgets entstehen als neue Datei
>    hinter `BaseWeapon`, `BaseLootItem`, `BaseSkill`, `HudWidget`, `VfxEmitter` - keine
>    wachsenden `if/else`-Ketten in `GameRoom.ts` oder `Hud.ts`.
> 4. **Selbst-Check vor dem Abschluss** - Zeilen-Check, `pnpm typecheck`, `pnpm test`,
>    `pnpm build` muessen gruen sein.
>
> Volltext mit Bestandsaufnahme, Checkliste und Ausnahmen: **[AGENTS.md](AGENTS.md)**.

Eine 480 x 480 m offene Welt aus einem Seed: vier Festungen, ein Felsbogen ueber dem
See, eine Plateau-Arena im Zentrum und ein Baumhaus-Dorf mit luftigen
Haengebruecken. Dazu Loot-Truhen, Explosiv-Faesser, hohes Gras
mit Tarnung, Bau-System, Rucksaecke, Teammodus, Lobby mit Raum-Browser und Bots,
die patrouillieren, bauen und auf kurze Distanz zuerst mit der Schrotflinte schiessen.

## Schnellstart

```bash
cd repos/kkuehneGames/arena-ts
pnpm install       # nur beim ersten Mal
pnpm dev           # Server + Client zusammen
```

| Was | Adresse |
| --- | --- |
| Spiel (Vite) | `http://localhost:5173/` |
| Im LAN | `http://<deine-IP>:5173/` |
| Colyseus-Server | `ws://localhost:2567` (gebunden an `0.0.0.0`) |

Getrennt starten: `pnpm dev:server` (2567) und `pnpm dev:client` (5173).
Details, LAN, Keep-Awake und Firewall: [docs/01-starten.md](docs/01-starten.md).

## Projektstruktur

```
arena-ts/
├── shared/          von Server UND Client benutzt (Karte, Waffen, Schema, Physik-Helfer)
├── server/src/      Colyseus-Server, Fachlogik in systems/ (siehe unten)
├── client/src/      Three.js: Welt, Figuren, Waffen, HUD, Effekte, Audio
├── scripts/         Tests (tsx) und Smoke-Tests (mjs) je System
└── docs/            diese Dokumentation, ein Thema pro Datei
```

Der komplette Dateibaum steht in [docs/03-aufbau.md](docs/03-aufbau.md),
die Aufgaben der Klassen in [docs/04-klassen.md](docs/04-klassen.md).

## Server-Aufbau (systems/)

`GameRoom` ist nur noch Verdrahtung: Raum-Lifecycle, Zustand und die Systeme. Die
Fachlogik liegt in `server/src/systems/`, jedes System greift ueber `RoomSystem` auf
denselben Raumzustand zu und haelt keinen eigenen Spielzustand.

| System | Aufgabe |
| --- | --- |
| `MessageRouter` | alle `onMessage`-Handler an einer Stelle |
| `CombatSystem` | Schuss, Nahkampf, Nachladen, Waffen-Schema |
| `FlameCombatSystem` | Flammenwerfer-Kegel, Brand an Spielern und Holzwänden |
| `DamageSystem` | Schaden, Fallschaden, Bodenkontakt |
| `DestructionSystem` | Bauteile, Explosionen, Einsturz |
| `SkillSystem` | Spezialangriffe (Q): Luftschlag, Shuriken, Bodenschlag |
| `SkillLaserSystem` | EMP-Laser und Flaechenschaden an Bauwerken |
| `SkillProjectileSystem` | Projektile der Spezialangriffe |
| `AbilitySystem` | Rucksack-Faehigkeiten (F) und Team-Pakete |
| `BuildPlacementSystem` | Bauauftraege, Raster, Stuetzen |
| `RoundSystem` | Runden, Teams, Match-Ende |
| `WorldSystem` | Karte/Welt aus dem Seed neu aufbauen |
| `PlayerLifecycleSystem` | Beitritt, Spawn, Respawn, Start-Inventar |
| `SimulationTickSystem` | Tick-Schleife, Physik, Ausdauer, Tarnung |
| `StanceSystem` | Liegen, Zweibein-Auflage, Gleitschirm |
| `ActivitySystem` | Bot-Naehe, Last-Log |
| `RoomInfoSystem` | Spielerzahl und Raum-Metadaten fuer die Lobby |
| `RoomContracts` | Nachrichten-Typen und geteilte Konstanten |

Die KI ist ebenfalls geteilt: `BotBrain` (Entscheidung) mit `BotBrainAssault`,
`BotBrainBuild` und `BotBrainMovement`, `BotController` (Ausfuehrung) mit `BotMotion`
und `BotWeapons`, `NavGrid` (Raster) mit `NavGridPieces` und `NavGridTerrain`.

## HUD-Aufbau (ui/hud/)

`client/src/ui/Hud.ts` ist nur noch Koordinator: es holt die DOM-Elemente, haelt den
Lebenszyklus und reicht jede Anzeige an ein Widget weiter. Die Widgets kennen ihre
Elemente selbst (`ui/hud/dom.ts` liefert `requireElement`):

| Datei | Aufgabe |
| --- | --- |
| `ui/hud/StatusBarsWidget.ts` | HP, Schild, Ruestungs-Segmente, Ausdauer, Buff-Badges, Tarn-/Zweibein-Hinweis |
| `ui/hud/InventoryBarWidget.ts` | Waffenpanel mit Munition, Waffen- und Bau-Slots, Rucksack, Spezialangriff [Q], Hitze, Zielfernrohr |
| `ui/hud/TopMatchWidget.ts` | Scoreboard, Team-Punktestand, Kill-Feed, KI-Stufe, FPS, Debug-Schalter |
| `ui/hud/ControlRowWidget.ts` | die eine schmale Tasten-Zeile unten (Shift Sprint, C Liegen, V Sicht, Rechts Bauen, Mausrad Turbo, [H] Hilfe) |
| `ui/hud/HelpPanelWidget.ts` | Hilfe hinter [H]: die vollstaendige Tastenbelegung |
| `ui/hud/WorldInfoWidget.ts` | dezente Welt-Info oben links unter FPS / DC: Verbindung, Karte, aktuelles Bauteil |
| `ui/hud/HudTypes.ts` | gemeinsame Typen (BuffState, DebugState, WeaponSlotInfo) |

Die oeffentliche API von `Hud` bleibt unveraendert - jedes Widget hat dort eine
Delegationsmethode, `GameApp` muss nichts wissen.

## Effekte und Sound

Auch hier gilt: die Manager halten nur Pools und den Lebenszyklus, die einzelnen
Effekte stecken in eigenen Dateien.

| Datei | Aufgabe |
| --- | --- |
| `effects/VfxManager.ts` | Pools, Update-Schleife, Dispose; oeffentliche API wie bisher |
| `effects/WeaponVfx.ts` | Muendungsfeuer, Lichtblitze, Strahlen, Einschlag, Huelsen |
| `effects/FlamethrowerVfx.ts` | Feuerstrom, Pilotlicht, Brand an Figuren und Holzwänden |
| `effects/ExplosionVfx.ts` | Explosion, Funken, Gestein, Staub, Decals, Truemmer |
| `effects/SkillVfx.ts` | Luftschlag-Warnung und -Raketen, Shuriken |
| `effects/UltimateVfx.ts` | Bodenschlag, EMP-Strahl, EMP-Kugel, Markierung |
| `effects/TeamVfx.ts` | Team-Pakete, Sanitaeter-Strahl, Heilpuls |
| `audio/AudioManager.ts` | Context, Master, Schuesse/Nachladen, Loot, Treffer |
| `audio/WeaponSynth.ts` | Klangdaten (`SHOTS`, `RELOADS`) und die MG-Renderschleifen |
| `audio/FlamethrowerAudio.ts` | Gasbrenner-Rauschen, Zündung und Kartuschen-Zischen |
| `audio/SkillAudio.ts` | Klaenge der Spezialangriffe (Q) |
| `audio/WeaponAudio.ts` | Minigun-Motor (schon vorher eigenstaendig) |

## Waffenmodelle (weapons/mesh/)

`WeaponMeshFactory.ts` ist nur noch die Auswahl nach Waffe (`createWeaponModel`). Die
Geometrie liegt bei den Buildern:

| Datei | Aufgabe |
| --- | --- |
| `weapons/mesh/SidearmMeshBuilder.ts` | Pistole, Schrotflinte, Blaster (Altmodell Spitzhacke bleibt fuer den Fallback) |
| `weapons/mesh/SniperMeshBuilder.ts` | Praezisionsgewehr |
| `weapons/mesh/LmgMeshBuilder.ts` | Maschinengewehr mit Gurt und Zweibein |
| `weapons/mesh/FlamethrowerMeshBuilder.ts` | Flammenwerfer mit Schlauch, Gasflasche und Pilotflamme |
| `weapons/mesh/LauncherMeshBuilder.ts` | Minigun und Raketenwerfer |
| `weapons/mesh/WeaponModel.ts` | `WeaponModel`, Muendungsfeuer, Blitzfarben |
| `weapons/mesh/MeshParts.ts` | Kisten, Rohre, Ringe, Rails, Lueftungsschlitze |
| `weapons/mesh/WeaponMaterials.ts` | geteilte PBR-Materialien und Texturen |

## Welt, Figur und Projektile

| Datei | Aufgabe |
| --- | --- |
| `map/WorldRenderer.ts` | Aufbau-Reihenfolge, Update, Dispose, Geometrie-Helfer |
| `map/WorldLights.ts` | Sonne, Schatten-Fokus, Tunnellampen |
| `map/WorldStructures.ts` | Rand, Mauern, Tuerme |
| `map/WorldProps.ts` | Requisiten (Felsen, Baeume, Faesser) als InstancedMesh |
| `world/ChunkManager.ts` | Chunks laden/entladen, Wasser, Sprungpads |
| `world/TerrainBatch.ts` | Gelaende-Chunks je Reihe zu einem Mesh verschmolzen |
| `world/JumpPadView.ts` | alle Sprungpads als zwei InstancedMesh |
| `graphics/MeshMerge.ts` | statische Teile je Material verschmelzen (Figur, Waffe, Loot) |
| `loot/ChestGeometries.ts` | Truhen-Assets: verschmolzene Geometrien mit Vertex-Farben |
| `loot/ChestBatch.ts` | alle Truhen der Karte als acht InstancedMesh |
| `loot/LootDecorBatch.ts` | Bodenring und Lichtkegel aller Loot-Items als zwei InstancedMesh |
| `entities/CharacterRig.ts` | Figur: Farben, Team, Glühen, Glider-Zustand |
| `entities/CharacterRigParts.ts` | Koerperteile (Becken, Torso, Schultern, Kopf, Rucksack, Beine, Arme) |
| `entities/ProjectileEntity.ts` | Projektil-Optik: Spur, Flamme, Rauch, Lebenszyklus |
| `entities/ProjectileMeshes.ts` | Meshes je Geschossart (Kugel, Leuchtspur, Shuriken, Plasma, Rakete) |
| `graphics/FoliageBuilder.ts` | Aufbau der Pflanzen, Update, Dispose |
| `graphics/FoliageGeometries.ts` | Geometrien und Material (Grasbuegel, Palmstamm, Wedel) |
| `graphics/FoliageInstances.ts` | InstancedMesh-Aufbau je Pflanzengruppe |

## Lobby-Overlay (ui/JoinOverlay*)

`JoinOverlay.ts` ist der Rahmen (Eingaben, Ablauf, Start), die Teile liegen daneben.
Das Menue ist ein **3-Spalten-Dashboard ohne Scrollen**: links Name, Charakter
und eine Infobox, in der Mitte die drehbare 3D-Figur, rechts Schnellstart,
Raumliste und der eigene Raum.

| Datei | Aufgabe |
| --- | --- |
| `ui/JoinOverlayPanels.ts` | Skin-, Akzent-, Rucksack-, Modus-, Team- und Runden-Schalter |
| `ui/JoinOverlayRooms.ts` | Raumliste laden und rendern |
| `ui/JoinOverlayFlow.ts` | Refresh, Auswahl uebernehmen, Passwort-Dialog |
| `ui/JoinOverlayView.ts` | Ein-/Ausblenden, Fehlerzeile, Warten auf Auswahl |
| `ui/lobby/LobbyStage.ts` | 3D-Buehne im Startmenue: `CharacterRig` auf beleuchtetem Podest, eigene Frame-Schleife, im Match angehalten |

## Texturen (graphics/textures/)

`TextureFactory.ts` haelt die Tabellen (`WORLD_TILE`, `BUILDERS`, `TUNING`) und die
Klasse; gemalt wird daneben:

| Datei | Aufgabe |
| --- | --- |
| `graphics/textures/PaintHelpers.ts` | Canvas, Zufall, Farbton, Normalmap, `SIZE` |
| `graphics/textures/PaintBuilding.ts` | Beton, Metall, Holz, Gold |
| `graphics/textures/PaintNature.ts` | Klippe, Gras, Seil, Grasbueschel |
| `graphics/textures/PaintWeapons.ts` | Waffenoberflaechen (Stahl, Polymer) |

## Dokumentation

| Thema | Datei |
| --- | --- |
| **Architektur-Richtlinie (verbindlich)** | **[AGENTS.md](AGENTS.md)** |
| Starten, Netzwerk, Keep-Awake | [01-starten.md](docs/01-starten.md) |
| Lobby und Raum-Browser | [02-lobby.md](docs/02-lobby.md) |
| Aufbau des Monorepos | [03-aufbau.md](docs/03-aufbau.md) |
| Klassen und ihre Aufgaben | [04-klassen.md](docs/04-klassen.md) |
| Grafik-Pipeline | [05-grafik.md](docs/05-grafik.md) |
| Offene Welt (480 m) | [06-welt.md](docs/06-welt.md) |
| Werkzeugkarte (120 m) | [07-werkzeugkarte.md](docs/07-werkzeugkarte.md) |
| Karten-Seed, Runden, Podest | [08-runden.md](docs/08-runden.md) |
| Steuerung und Perspektive | [09-steuerung.md](docs/09-steuerung.md) |
| Charaktere, Rucksaecke, Fallschaden | [10-charaktere.md](docs/10-charaktere.md) |
| Teammodus und Spielregeln | [11-teams.md](docs/11-teams.md) |
| Waffen-System (inkl. Maschinengewehr) | [12-waffen.md](docs/12-waffen.md) |
| Loot, Schild und Truhen | [13-loot.md](docs/13-loot.md) |
| Bau-System | [14-bauen.md](docs/14-bauen.md) |
| Physik | [15-physik.md](docs/15-physik.md) |
| KI-Gegner | [16-ki.md](docs/16-ki.md) |
| Wer rechnet was, gemeinsame Konstanten | [17-netzwerk.md](docs/17-netzwerk.md) |
| Testen | [18-tests.md](docs/18-tests.md) |
| Hinweise, Performance, Ideen | [19-hinweise.md](docs/19-hinweise.md) |
| Planung: KI-Navigation | [plan-ai-navigation.md](docs/plan-ai-navigation.md) |
| **Figuren batchen (Stand: Figuren fertig, Waffen offen)** | **[plan-batched-characters.md](docs/plan-batched-characters.md)** |

## Die wichtigsten Befehle

```bash
pnpm dev            # Server + Client + Keep-Awake
pnpm typecheck      # alle drei Pakete
pnpm lint:size      # Anti-Monolith-Check: keine Datei ueber 400 Zeilen (AGENTS.md §2)
pnpm test:meshcount # Draw-Call-Bremse: Meshes je Figur und Waffe
pnpm test:rigbatch  # Figuren-Batch ohne Browser (Matrix, Sichtbarkeit, Puffer)
pnpm census:world   # was ein Seed an Bauwerken, Requisiten und Pflanzen baut
pnpm audit:drawcalls # Draw-Calls im echten Browser messen (AUDIT_SHOT=b.png fuer ein Bild)
pnpm spike:rig      # Sichtpruefung der gebatchten Figuren (headless, Bild)
pnpm build          # Client bauen
pnpm test           # Smoke-Test gegen einen laufenden Server
pnpm test:world     # Karte, Spawns, Truhen, Laufwege (ohne Server)
pnpm test:treehouse # Baumhaus-Dorf: Koordinaten, Bruecken, 120-HP-Planken, Rampe
pnpm test:loadout   # Start-Loadout, 3-Waffen-Limit, [G]-Drop, lmg-Werte
pnpm test:prone     # Liegen (C), Zweibein fuer Sniper/LMG, Sniper 65/105, Ausdauer
pnpm test:skill     # Spezialangriffe (Q): Werte, Abklingzeit, Radius, Freundschutz
pnpm test:flame     # Flammenwerfer: Kegel, Brand, Wasser, Holzwand/Stein
```

Alle Testbefehle (deterministisch und live) stehen in [docs/18-tests.md](docs/18-tests.md).

## Spielregeln in Kurzform

- 100 HP, Respawn nach 3 s, ein Abschuss = ein Punkt (Team: 25, FFA: 15).
- **C** legt sich hin (35 % Tempo, flachere Kapsel, Kamera 0,45 m). Sniper und
  LMG legen automatisch auf: liegend oder stehend im Zoom an einer Kante auf
  Brusthoehe. Die Sniper macht dann 105 statt 65 Schaden.
- **Ausdauer 0-100**: Sprinten (-18/s) und schwere Waffen im Stehen kosten;
  liegend/aufgelegt regeneriert sie mit 22/s. Unter 15 % kein Sprint.
- Start mit der **Pistole**; Schrotflinte, Blaster und alles andere kommt aus
  Truhen oder von besiegten Gegnern.
- Fuenf Waffen-Slots: Slot 1 startet mit der Pistole, Slots 2-5 nehmen Waffen
  auf. **Alles** ist ablegbar: **[G]** wirft die Waffe in der
  Hand vor dich, **[E]** tauscht sie an einer Bodenwaffe.
- Bots sind normale Spieler im Schema: gleiche HP, gleiche Waffen, gleiche Regeln.
- **Q** ist der Spezialangriff des Charakters: Luftschlag (Ranger),
  Shuriken-Faecher (Cyber), Bodenschlag (Heavy) oder EMP-Laser (Scout).

Regeln im Detail: [docs/11-teams.md](docs/11-teams.md).

## Wichtig fuer den Betrieb

- **Nur fuers Heimnetz**: keine Anmeldung, kein Anti-Cheat.
- **Firewall**: beim ersten Start privates Netz erlauben, sonst erreicht niemand 2567.
- **Standby**: `pnpm dev` haelt den Rechner wach (`scripts/keep-awake.mjs`).
- **pnpm 11** braucht die `allowBuilds`-Freigabe aus `pnpm-workspace.yaml`.
- Three.js liegt im Bundle - das Spiel braucht kein Internet.

Mehr dazu in [docs/19-hinweise.md](docs/19-hinweise.md).
