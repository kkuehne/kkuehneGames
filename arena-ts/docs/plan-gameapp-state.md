# Plan: GameApp unter 400 Zeilen (State-Ownership)

**Stand:** 22.12.2026, **abgeschlossen.** `client/src/core/GameApp.ts` liegt bei **394 Zeilen**
(Start 3462, vor diesem Plan 668) und ist aus `scripts/file-size-baseline.json` raus. Die
Schritte 1-6 sind umgesetzt; zusaetzlich sind `syncLocalPlayer` (`core/LocalPlayerSync.ts`) und
`applyExplosionImpulse` (`LocalMovement`) ausgelagert, weil Schritt 5 allein nicht unter 400
gedrueckt haette. Offen ist hier nichts mehr - der Text bleibt als Protokoll.

**Ausgangslage (damals):** Vorgehen fuer eine neue Session; `client/src/core/GameApp.ts`
hat **669 Zeilen** nach dem Domaenen-Umbau (Start war 3462). Alle Fachlogik liegt in
Teilklassen; im Host stehen nur noch Felder, Konstruktor, `start()`, `update()` als
Frame-Reihenfolge und vier Abfragen.

Ziel: **unter 400 Zeilen** und damit raus aus der Bestandsliste in
`scripts/file-size-baseline.json` (Regel 2 in `AGENTS.md`).

---

## 1. Ist-Zustand messen (5 Minuten)

```powershell
cd repos\kkuehneGames\arena-ts
node scripts/check-file-size.mjs | Select-Object -First 3     # GameApp-Zeilen
node ..\..\.openclaw\tmp\field-inventory.mjs                   # Feld -> Zugriffe je Teilklasse
```

Die Inventur (Stand 22.12.) sagt: **87 Felder, 796 Zugriffe** aus Teilklassen. Das ist der
ganze Widerstand. Die Verteilung entscheidet, was sich lohnt:

| Feld | Zugriffe | Bewertung |
| --- | --- | --- |
| `hud` | 113 (14 Dateien) | Service - bleibt im Host |
| `position` | 93 (13 Dateien) | Zustand, aber ueberall gelesen - nur mit `BodyState`-Objekt sinnvoll |
| `network` | 92 (18 Dateien) | Service - bleibt |
| `input` | 36 | Service - bleibt |
| `buildController` | 35 | Service (BuildController) - bleibt |
| `audio`, `physics`, `scene`, `camera`, `minimap`, `compass`, `matchOverlay` | 2-23 | Services - bleiben |

Verschiebbar ist also nur **Zustand, den genau eine Teilklasse fuehrt**. Nach Risiko sortiert.

---

## 2. Schritt 1: Loot-Zustand nach `LootSync` (kleinster Eingriff)

Felder: `lootTime`, `lootEntities`, `chestEntities`, `nearestChestId`, `nearestWeaponLootId`.

- In `loot/LootSync.ts` als Felder anlegen, `this.app.X` -> `this.X` ersetzen.
- Fremdzugriffe umbiegen:
  - `core/GameUiBridge.ts` (`updateInteractHint`): `app.nearestChestId` / `app.nearestWeaponLootId`
    -> `app.lootSync.nearestChestId` usw. (2 Stellen)
  - `world/WorldSetup.ts` (Weltwechsel): `app.lootEntities` / `app.chestEntities` (2 Stellen)
- Erwartung: GameApp -8 Zeilen.

## 3. Schritt 2: Projektil-Zustand nach `ProjectileSync`

Felder: `projectiles`, `ribbons`, `lmgShotCounters`.
Fremdzugriffe: `world/WorldSetup.ts` (ribbons/projectiles aufraeumen), `core/MatchControls.ts`
(updateRibbons), `weapons/LocalCombat.ts` (Tracer beim Schuss), `entities/ProjectileSync.ts` selbst.
Erwartung: -8 Zeilen.

## 4. Schritt 3: Waffen-Zustand nach `WeaponViewSync`

Felder: `lastWeaponId`, `wasReloading`, `wasOverheated`, `weaponMounted`, `scoped`,
`firstPerson`, `moveSpeedRatio`, `spinHeld`, `spinSpeed`, `spinAngle`.

Achtung, hier wird es quer:
- `spin*` und `lastShotAt` gehoeren fachlich zu `LocalCombat` (Feuerrate, Anlauf).
- `scoped` lesen `CameraSync`, `GameUiBridge`, `InputActions`, `LocalCombat`.
- `firstPerson` lesen `MatchControls`, `CameraSync`, `LocalCombat`, `DebugHooks`.

Vorschlag: `scoped`/`weaponMounted` nach `WeaponViewSync`, `firstPerson` bleibt im Host
(Umschalter, den mehrere lesen), `spin*` nach `LocalCombat`.
Erwartung: -10 Zeilen, ca. 12 Fremdzugriffe.

## 5. Schritt 4: Welt-Zustand nach `WorldSetup`

Felder: `world`, `openWorld`, `terrain`, `chunks`, `barrelsView`, `foliageBuilder`, `map`,
`worldSeed`, `shadowFocus`, `shadowDirty`.
Fremdzugriffe: ~25 (GameUiBridge/Kompass, LocalMovement/Terrain, BuildSync/shadowDirty,
BuildPlacement, DebugHooks/snapshot, RoomFlow/worldSeed).
Erwartung: -14 Zeilen, aber die meisten Umbauten.

## 6. Schritt 5: Bewegungs-Zustand (nur mit `BodyState`-Objekt)

Felder: `position`, `velocityY`, `grounded`, `gliding`, `swimming`, `launch*`, `knock*`,
`jumpLocked`, `jumpBlockedUntil`, `glideRearmAt`, `airbornePeakY`, `padFlightUntil`,
`padCooldownAt`, `character`.

`position` allein wird 93-mal aus 13 Dateien gelesen. Einzelne Eigenschaften zu verschieben
waere ein Umbau quer durch alle Teilklassen mit hohem Regressionsrisiko. Sauberer:

```ts
// core/BodyState.ts - eine Referenz, die alle teilen
export class BodyState {
  readonly position = new THREE.Vector3();
  velocityY = 0;
  grounded = true;
  gliding = false;
  // ...
}
```

`LocalMovement` bekommt `body: BodyState` im Konstruktor, alle anderen lesen
`this.app.body.position` (Aufrufstellen bleiben kurz, ein Objekt statt 14 Felder).
Erwartung: -25 Zeilen im Host.

**Alternativ** (wenn Zeit knapp): Schritt 5 auslassen. Dann landet GameApp bei ~400-420 und
bleibt knapp ueber der Grenze - dann Schritt 6 ziehen.

## 7. Schritt 6: Konstruktor und `start()` auslagern

- `core/SceneBootstrap.ts`: Szene, Kamera, `RenderPipeline`, `EnvironmentBuilder`, Ego-Waffe,
  `BuildingView`/`BuildPreview` - gibt ein Objekt mit den Referenzen zurueck (ca. 60 Zeilen).
- `core/AppStartup.ts`: InputController-Registrierung, HUD-Verdrahtung, `PhysicsWorld.initialize()`,
  Lade-Overlay, dann `roomFlow.playLoop()` (ca. 50 Zeilen).

Damit ist GameApp reine Kompositionswurzel. `update()` (156 Zeilen) bleibt bewusst dort: das ist
die Frame-Reihenfolge, also genau die Aufgabe der Klasse. Wer sie auch noch verschiebt, baut
eine leere Huelle - das waere Zeilen-Kosmetik und kein Gewinn.

---

## 8. Pruefschleife nach JEDEM Schritt

```powershell
pnpm lint:size          # darf nur schrumpfen; Baseline erst am Ende mit :update
pnpm typecheck
pnpm build
pnpm test               # Bot-Block ist bekannt flaky: bei Rot einmal wiederholen
```

Dazu ein Browser-Smoke (headless CDP, Skripte liegen in `.openclaw/tmp/`):
`roomflow-check.mjs` (Menue -> Schnellstart -> Verlassen), `buildsync-check.mjs` (Welt + Bau),
`gameloop-check.mjs` (Loop, Fallen/Landen), `weaponview-check.mjs` (Waffen-HUD).
Alle Muessen `exceptions: []` und `consoleErrors: []` liefern.

Am Ende: `pnpm lint:size:update`, `docs/04-klassen.md` (Tabelle ist veraltet und hat eine
kaputte Zeile: `GameApp`-Zeile mit `NetworkManager` verschmolzen) und die Bestands-Tabelle in
`AGENTS.md` nachziehen. Commit je Schritt, Nachricht im Stil der bisherigen:
`arena-ts: <was> aus GameApp geloest (reines Refactoring)`.

---

## 9. Werkzeuge und Fallstricke (aus der ersten Runde)

- `.openclaw/tmp/split2.mjs` + `spec-*.json`: Methoden klammerngenau in Teilklassen schneiden.
  **Erzeugt bei Pfeil-Eigenschaften kaputten Code** (`public shoot(): void => {`) - den
  Delegationsblock am Ende immer loeschen.
- Import-Bloecke der Teilklassen **neu schreiben**; split2 kopiert den ganzen Host-Kopf.
  Verlaesslicher Check: `npx tsc --noEmit --noUnusedLocals` (nicht die eigenen Skripte).
- Statische Methoden auf GameApp erzeugen beim Auslagern Zyklen -> Modulfunktion
  (`core/StartupOptions.ts`, `core/weaponSlots.ts` als Vorbild).
- Gebundene Callbacks (`onInteract: this.interact`) nur ueber Property-Referenzen umbiegen -
  split2 schreibt ausschliesslich Aufrufe mit Klammern um.
- Vor jedem Skriptlauf: `git checkout -- <datei>`; Blockgrenzen im **aktuellen** Text per Marker
  suchen, nie Zeilennummern aus einer aelteren Fassung.
- Zeilen zaehlen mit `scripts/check-file-size.mjs` (wc-artig), nicht mit PowerShells
  `Measure-Object -Line`.
- PowerShell zerlegt inline `node -e "..."` mit Anfuehrungszeichen - Skripte als `.mjs` schreiben.

## 10. Aufwand und Abbruchkriterium

Realistisch 2-4 Stunden mit Pruefschleife. Nach Schritt 4 einmal messen: steht GameApp schon
unter 400, sind Schritt 5 und 6 optional. Bleibt sie darueber, Schritt 6 zuerst (billiger als
Schritt 5), dann entscheiden.
