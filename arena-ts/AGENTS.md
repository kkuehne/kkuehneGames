# AGENTS.md — Architektur-Richtlinie (verbindlich)

**Status:** verbindlich. Gilt für jede Session, jeden Agenten, jeden Menschen und jeden Commit
in diesem Verzeichnis (`arena-ts/`). Diese Datei wird beim Session-Start gelesen und hat Vorrang
vor Bequemlichkeit, Geschwindigkeit und "ist doch nur eine kleine Änderung".

**Ziel:** Das Spiel bleibt modular. Neue Waffen, Items, Rucksäcke, Spezialfähigkeiten und
HUD-Widgets entstehen durch **eine neue Datei** — nicht durch weitere Zeilen in einer
Zentraldatei.

Ein Verstoß ist ein Blocker, kein Vorschlag. Lässt sich eine Regel im Einzelfall nicht halten,
wird das im Commit-Text begründet und die Ausnahme unten eingetragen — niemals stillschweigend.

---

## 0. Die vier Regeln in einem Satz

1. **Domänen statt Sammelordner** — Dateien liegen nach Fachgebiet (`combat/`, `weapons/`, `ui/hud/` …), nicht nach Technik (`utils/`, `helpers/`, `misc/`).
2. **Max. 400 Zeilen pro Datei** — beim Erweitern wird ausgelagert, nicht angehängt.
3. **OOP + SOLID** — neue Dinge sind neue Klassen hinter Interfaces (`BaseWeapon`, `HudWidget`, `VfxEmitter` …), keine wachsenden `if/else`-Ketten in `GameRoom.ts` oder `Hud.ts`.
4. **Selbst-Check vor jedem Abschluss** — Zeilen-Check + `pnpm test` + `pnpm build` müssen grün sein.

---

## 1. Modulare Domänen-Struktur

Drei Schichten, in allen dieselben Domänennamen:

```
shared/            Verträge und reine Logik, die Server UND Client brauchen
  combat/ weapons/ building/ world/ loot/ skills/ movement/ physics/ map/ teams/ …
server/src/        autoritative Simulation (Colyseus)
  rooms/ combat/ weapons/ building/ world/ loot/ skills/ ai/ match/ schema/ …
client/src/        Darstellung und Eingabe (Three.js)
  core/ world/ entities/ weapons/ building/ loot/ ui/hud/ vfx/ audio/ …
```

**Regeln**

- **Eine Domäne = ein Ordner, benannt nach dem Fachbegriff.** Kein Ordner nach Bauart
  (`helpers/`, `misc/`, `common/`, `manager/`, `services/`). Ausnahme: `shared/utils/` nur für
  wirklich domänenfreie Mathematik.
- **Gleicher Name in jeder Schicht, die die Domäne braucht:** `shared/weapons`,
  `server/src/weapons`, `client/src/weapons` — nicht `shared/guns` vs. `client/src/weaponry`.
- **Jedes Feature ist ein gekapselter Service mit klarer Schnittstelle.** Öffentliche API über
  `index.ts` im Domänenordner; alles andere ist intern und wird von außen nicht importiert.
- **Schichtgrenzen sind hart:** `client/` importiert nie aus `server/`, `server/` nie aus
  `client/`. Gemeinsames gehört nach `shared/`.
- **`shared/` bleibt umgebungsfrei:** kein DOM, kein Three.js, kein Colyseus-Runtime-Import
  (Schema-Dekoratoren sind die einzige Ausnahme). Sonst ist es nicht mehr teilbar.
- **Neue Domäne = neuer Ordner** in allen betroffenen Schichten **plus** Eintrag in
  `docs/03-aufbau.md`.
- **Zielnamen** (Bestand weicht ab, wird beim nächsten Anfassen umbenannt):
  `client/src/effects/` → `client/src/vfx/`, `client/src/ui/Hud.ts` → `client/src/ui/hud/`,
  `server/src/schemas/` → `server/src/schema/`.
- **Keine Barrel-Dateien**, die halbe Schichten re-exportieren — sie machen die Schnittstelle
  unsichtbar und ziehen Zyklen nach.

---

## 2. Strikte Dateigrößen-Grenze (Anti-Monolith)

- **Hart: 400 Zeilen.** Gilt für jede `.ts`/`.tsx` in `shared/`, `server/`, `client/`.
  Richtwert für eine gesunde Klasse: 150–250 Zeilen. Über 400 ist ein Signal, kein Zufall.
- **Beim Erweitern gilt: auslagern.** Sobald eine Datei durch die Änderung über 400 Zeilen
  gehen würde, wandert die neue Logik zwingend in eine eigene Klasse oder Unter-Komponente
  (eigene Datei, eigener Test). Anhängen an die Zentraldatei ist keine Option.
- **Bestehende Übergrößen dürfen nur schrumpfen.** Kein neues Feature, keine neue Methode,
  kein neuer Fall in einer Datei, die schon über der Grenze liegt — dort wird zuerst ausgelagert.
  (Ausnahmen siehe Tabelle unten; sie sind eingefroren, nicht genehmigt.)
- **Schnitt entlang der Domäne, nicht entlang der Zeilenzahl:** `WeaponMeshFactory` → eine Datei
  pro Waffenmodell, `VfxManager` → ein `VfxEmitter` pro Effekt, `Hud.ts` → ein `HudWidget` pro
  Anzeige. Nicht "Teil 1 / Teil 2".
- **Ausgenommen:** generierter Code, wenn er als generiert markiert ist (`// @generated`), und
  `.d.ts`.
- **Prüfung:** `pnpm lint:size` (`scripts/check-file-size.mjs`) gegen die eingefrorene
  Bestandsliste `scripts/file-size-baseline.json`.

### Bestandsaufnahme (Stand 2026-12-22, eingefroren)

Diese Dateien liegen heute über 400 Zeilen. Sie sind **Altlast mit Bestandsschutz**: sie dürfen
schrumpfen, aber nicht wachsen. Wer sie anfasst, lagert zuerst aus und senkt die Zahl.
Zahlen stehen in `scripts/file-size-baseline.json`; `pnpm lint:size` schlägt an, sobald eine
davon auch nur eine Zeile zulegt.

Gezählt wird `wc`-artig: jede Zeile inklusive Leerzeilen und Kommentaren (so zählt auch das
Skript). Maßgeblich ist **`scripts/file-size-baseline.json`** — diese Liste pflegt
`pnpm lint:size:update`, wenn eine Altlast schrumpft oder umzieht.

**Server seit dem Umbau vom 2026-12-22** (`server/src/systems/` + geteilte KI-Dateien):
nur noch diese Dateien sind über 400 Zeilen, alle unter 450 und alle eingefroren:

| Datei | Zeilen |
| --- | --- |
| `server/src/weapons/WeaponInventory.ts` | 485 |
| `server/src/loot/LootManager.ts` | 475 |
| `server/src/building/BuildingSystem.ts` | 459 |
| `server/src/rooms/GameRoom.ts` | 443 |
| `server/src/ai/BotController.ts` | 427 |
| `server/src/ai/NavGrid.ts` | 408 |

`GameRoom.ts` ist jetzt reine Verdrahtung (Lifecycle, Zustand, Systeme). Nächster Schritt,
falls jemand weitermacht: `onCreate` (Weltaufbau, Lobby-Optionen) in ein `RoomSetupSystem`.

**Client seit dem Zustands-Umbau vom 2026-12-22:** `client/src/core/GameApp.ts` ist von 3462
auf **394 Zeilen** geschrumpft und damit aus der Bestandsliste raus. Der Zustand liegt jetzt bei
den Teilklassen (`LootSync`, `ProjectileSync`, `WeaponViewSync`, `WorldSetup`, `BodyState`),
die Startwege in `SceneBootstrap` und `AppStartup`, die eigene Figur in `LocalPlayerSync`.
`update()` bleibt bewusst im Host: das ist die Frame-Reihenfolge.

Reihenfolge für den Abbau (größter Hebel zuerst, nach Zeilen × wie oft angefasst):
`server/src/rooms/GameRoom.ts`, `client/src/core/NetworkManager.ts`, `server/src/ai/BotController.ts`,
`client/src/building/BuildController.ts`. Nur dort lohnt ein eigener Umbau. Der Rest der Liste
(Zeilen knapp über 400, selten angefasst) schrumpft beim nächsten Anfassen, nicht in einem
eigenen Termin.

---

## 3. Konsequente Objektorientierung (OOP & SOLID)

- **Klassen, Interfaces, Vererbung** sind das Standardwerkzeug für Spielobjekte. Basisklassen
  bzw. Interfaces, die jede Erweiterung erbt/implementiert:
  `BaseWeapon`, `BaseLootItem`, `BaseSkill`, `HudWidget`, `VfxEmitter`.
  Fehlt eine davon in ihrem Bereich, wird sie beim Anfassen eingeführt — nicht umgangen.
- **Open/Closed:** Eine neue Waffe, ein neues Item, ein neuer Rucksack, eine neue
  Spezialfähigkeit oder ein neues HUD-Widget entsteht durch **Hinzufügen einer Datei** plus
  **einen Eintrag in genau einer Registry/Fabrik**.
- **Verboten:** wachsende `switch (typ)`- und `if/else`-Ketten in Zentraldateien
  (`GameRoom.ts`, `Hud.ts`, `GameApp.ts`, `WeaponTypes.ts`). Erlaubt ist genau eine
  Zuordnungstabelle `Typ → Konstruktor` in der jeweiligen Fabrik, mit erschöpfender Prüfung
  (`never` im `default`-Zweig), damit ein vergessener Typ beim Typecheck auffällt.
- **Eine Klasse, eine Verantwortung.** Abhängigkeiten kommen über Konstruktor/Interface herein
  (Dependency Inversion) — kein globaler Singleton, der quer durch den Objektbaum greift.
- **Daten und Verhalten trennen:** Schema/Typen beschreiben Zustand, Services das Verhalten.
  Kein Schema mit Spiellogik-Methoden vollstopfen, keine Logik in `main.ts`/`index.ts`
  (dort nur Verdrahtung).
- **Benennung:** `PascalCase` für Klassen/Dateien, `kebab-case` für reine Helfer-Module.
  Eine Datei exportiert primär eine Klasse; Dateiname = Klassenname.

---

## 4. Selbst-Check vor jedem Abschluss (Definition of Done)

Vor **jedem** Commit und vor jeder Antwort "fertig" laufen diese vier Schritte:

```bash
pnpm lint:size     # Zeilen-Check gegen die 400er-Grenze (Regel 2)
pnpm typecheck     # alle Pakete
pnpm test          # Smoke-Test (braucht laufenden Server: pnpm dev:server)
pnpm build         # Client-Build muss fehlerfrei durchlaufen
```

Hinweis: Das Projekt nutzt **pnpm**. `npm test` / `npm run build` aus älteren Anweisungen
entsprechen hier `pnpm test` / `pnpm build`.

**Checkliste**

- [ ] Keine geänderte oder neue Datei ist über 400 Zeilen — und keine eingefrorene Altlast ist gewachsen (`pnpm lint:size` grün).
- [ ] Neue Features liegen in ihrer Domäne, nicht in einem Sammelordner.
- [ ] Neue Spielobjekte erben von der Basisklasse/dem Interface und sind in der Registry eingetragen — kein neuer `switch`-Zweig in einer Zentraldatei.
- [ ] `pnpm typecheck`, `pnpm test`, `pnpm build` fehlerfrei.
- [ ] Bei neuer Domäne: `docs/03-aufbau.md` ergänzt.

Läuft einer dieser Schritte rot, ist die Arbeit nicht fertig — unabhängig davon, wie gut das
Feature funktioniert.

---

## 5. Ausnahmen

Streng begrenzt, immer mit Begründung und Ablaufdatum. Leere Tabelle = keine Ausnahmen.

| Datum | Datei/Regel | Begründung | Ablauf |
| --- | --- | --- | --- |
| 2026-12-22 | Bestandsliste aus §2 | Altlast vor Einführung der Regel | beim nächsten Anfassen der jeweiligen Datei |
