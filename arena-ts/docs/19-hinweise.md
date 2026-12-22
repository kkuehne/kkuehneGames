# Hinweise, Performance und Ideen

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [18-tests.md](18-tests.md)

Betriebsnotizen (pnpm, Decorators, Firewall, Standby), die Performance-Schrauben und offene Ideen.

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
| Sichtweite | `camera.far` 1100, Nebel bis 760 m | `camera.far` 230, Nebel 150 → 230 m |
| HUD / Minimap | 60 Hz | 10 Hz (`HUD_INTERVAL` 0,1 s) |

**Messung.** Am Spawn stehend, Blick zur Arenamitte, gleiche Zählung
(WebGL-Draw-Calls pro Frame) vor und nach dem Bündeln:

| Szene | vorher | nachher |
| --- | --- | --- |
| allein (`?bots=0`) | 183 DC | **71 DC** |
| mit drei Bots | 222 DC | **150 DC** |

Die FPS-Box zeigt etwas mehr (101 bzw. 215), weil sie `renderer.info` über
**alle** Composer-Durchgänge zählt (RenderPass + fünf Bloom-Stufen +
OutputPass). Beide Zahlen zählen dasselbe Bild, nur unterschiedlich streng.
Was damals übrig blieb, waren die Figuren: eine Figur mit Waffe bestand aus
~43 Meshes, davon waren im Blickfeld ~20–45 sichtbar. Genau das ist inzwischen
gebaut (`entities/RigBatch.ts`, vier `BatchedMesh` je Materialklasse für
**alle** Spieler). Auch die Waffen laufen inzwischen gebündelt
(`weapons/WeaponBatch.ts`, sieben `BatchedMesh` je Material für **alle**
Träger). Übrig sind die drei Sprites je Figur (Name, Leben, Bodenring), der
Loot, die Bauteile und die Umgebung.

**Verschmelzen statt instanzieren.** `WorldRenderer.buildStructures()` hängt
jede Box mit `applyMatrix4` in Weltkoordinaten und fügt sie je Material mit
`mergeGeometries` (`three/examples/jsm/utils/BufferGeometryUtils.js`) zu einer
Geometrie zusammen. 378 Blöcke aller Ring-, Bogen-, Tunnel- und
Plateau-Steine ergeben 9.072 Vertices - ein Klacks für die GPU, aber 14
Draw-Calls statt 86. Die Bäume, Palmen, Blumen, Felsen, Kisten und Fässer
bleiben `InstancedMesh`: dort ist die Geometrie identisch und nur die Matrix
unterschiedlich.

**Gebündelt statt einzeln.** Auf demselben Weg laufen inzwischen auch die
Teile, die vorher jedes Exemplar einzeln gebaut hat: Gelaende-Chunks
(`world/TerrainBatch.ts`, je Reihe ein Mesh), Sprungpads
(`world/JumpPadView.ts`, zwei `InstancedMesh`), Explosiv-Fässer
(`entities/BarrelView.ts`, vier) und Truhen (`loot/ChestBatch.ts`, acht).
Figuren zeichnet `RigBatch` (vier `BatchedMesh`, ein Multi-Draw je
Materialklasse); nur die Bodenmarkierung bleibt ein eigenes Mesh. Die Waffen
laufen genauso in `WeaponBatch`; ihre Oberflächen-Materialien sind geteilt,
damit Teile verschiedener Spieler in einem Batch landen. `pnpm test:meshcount`
hält die Grenzen fest und zählt die Teile je Figur und Material,
`pnpm test:rigbatch` und `pnpm test:weaponbatch` prüfen Matrizen, Sichtbarkeit
und Puffer, `pnpm census:world` zählt, was ein Seed überhaupt baut.

**Nachmessen statt schätzen.** `pnpm audit:drawcalls` startet einen headless
Browser gegen den laufenden Client und liest `window.__arena.metrics().drawCalls`
(dieselbe Zahl, die die FPS-Box zeigt) plus die Meshes je Szene-Teil. Stand
2026-12-22 nach Figuren, Waffen und Bauteilen (frischer Server): **88 DC
allein, 97 mit drei Bots, 131 mit acht Bots** (vorher 101 / 231 / 363). Der
Boden ist die Umgebung selbst - allein kosten Szene und Composer schon 88.
Was uebrig bleibt, sind Gelaende, Vegetation, Truhen und die zwei Sprites je
Figur, siehe
[plan-batched-characters.md](plan-batched-characters.md). Mit
`AUDIT_SHOT=pfad.png` legt dasselbe Lauf ein Bild ohne HUD ab.

**Effekt-Teilchen gebuendelt (2026-12-22).** Nach Figuren, Waffen und
Bauteilen blieb im Gefecht ein dicker Rest: Funken, Truemmer, Gestein, Staub,
Rauch und Huelsen waren **je Teilchen** ein eigenes Mesh mit eigenem Material,
und jedes Einschussloch war eine Gruppe aus zwei Meshes. Das Audit mit zwoelf
Bots zeigte nach 30 s 243 Meshes in 131 Wurzelknoten - der Grossteil davon
Effektmuell. Jetzt laeuft alles ueber `effects/ParticleBatch.ts` (je Art ein
`InstancedMesh`: Rauch, Blitz, Funke, Truemmer, Gestein, Huelse) und
`effects/DecalBatch.ts` (zwei `InstancedMesh` fuer Kreis und Rand). Dieselbe
Messung danach: **153 Meshes in 43 Wurzelknoten, Median 124 statt 166 DC**
**Loot-Deko gebuendelt (2026-12-22).** Jedes Loot-Item trug seinen eigenen
Bodenring und Lichtkegel (zwei Meshes, zwei Materialien). Beides liegt jetzt in
`loot/LootDecorBatch.ts`: zwei `InstancedMesh` fuer alle Items, das Pulsieren
steckt in der Instanzfarbe (beide mischen additiv). Dieselbe Messung: **128 Meshes,
Median 107 DC** (p95 148). Was uebrig bleibt, sind die Waffenmodelle der Drops
und die zwei bis drei Sprites je Figur.

**Statische Schatten.** `RenderPipeline.refreshShadows()` fordert ein neues
Standbild an; aufgerufen wird es nur bei Kartenstart, gebauten oder zerstörten
Bauteilen, neuen Truhen, nachgeladenen Chunks und wenn das Schattenfenster
mehr als 40 m weiterzieht (`SHADOW_FOCUS_STEP`). Zwei Standbilder liegen
mindestens 200 ms auseinander (`SHADOW_BAKE_INTERVAL`): ein Backvorgang
zeichnet die ganze Szene ein zweites Mal, und bauende Bots machten den Bestand
sonst jeden Frame schmutzig. Eine neue **Schadensstufe** eines Bauteils löst
kein Backen aus - sie ändert nur Farbe und Emissive, nicht die Silhouette.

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
