# Charaktere, Rucksaecke und Fallschaden

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [09-steuerung.md](09-steuerung.md) · weiter: [11-teams.md](11-teams.md)

Skins, Akzentfarben, vier Rucksaecke mit Faehigkeiten, Munitionskisten und der Fallschaden.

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

## Spezialangriffe (Taste Q)

Jeder Charakter hat **einen** aktiven Spezialangriff auf **Q**. Die Werte
stehen in `shared/customization/SkinConfig.ts` (`SKILLS`), damit Server
(Schaden, Radius, Abklingzeit) und Client (HUD, Effekte, Sound) dieselbe
Tabelle lesen. Nur IDs wandern durchs Netz.

| Charakter | Angriff | Cooldown | Wirkung |
| --- | --- | --- | --- |
| **Ranger** | Taktik-Luftschlag | 22 s | Bodenpunkt bis 35 m markieren (0,8 s); danach 3 Mikro-Raketen, je 30 DMG im 4-m-Radius, Rueckstoss |
| **Cyber** | Neon-Shuriken-Faecher | 16 s | Ninja-Ausfallschritt, 3 Wurfsterne (88 m/s) im engen Faecher, je 30 DMG, durchschlagen eine Holzwand |
| **Heavy** | Seismischer Bodenschlag | 22 s | Schockwelle 8 m: 55 DMG, schleudert Gegner hoch und weg, 180 Strukturschaden an Waenden (Boeden/Rampen 90) |
| **Scout** | EMP-Laserstrahl | 20 s | sofortiger, piercender Strahl 40 m: 50 DMG, **doppelt** gegen Schild/Ruestung (100), Treffer 4 s fuer das Team markiert |

### Server

`server/src/skills/CharacterSkillSystem.ts` haelt die Logik ohne Colyseus und
Rapier: Abklingzeit pruefen (`checkSkill`), Zielpunkt auf die Reichweite
klemmen (`aimTargetPoint`), Faecherrichtungen (`fanDirections`), Ziele im
Radius mit Freundschutz (`filterSkillTargets`) und die Vorwarnzeit des
Luftschlags. Der `GameRoom` setzt `characterSkillCooldownUntil` im Schema,
wendet Schaden an und schickt **ein** Ereignis:

```
character_skill_fx { type, stage, skinId, byId, team, x/y/z, tx/ty/tz,
                     radius, impulse, warningMs, impactIndex?, hits[], rays?, pieces? }
```

`stage` ist `warn` (Markierung), `cast` (Wurf), `impact` (Einschlag),
`beam` (Laser) oder `hit` (Shuriken-Treffer). `hits[]` traegt Name, Ort,
Schaden, HP, Schild und die Marker-Zeit. Der Luftschlag laeuft ueber eine
Warteschlange im Tick - kein `setTimeout`, damit ein Runden-Reset keine
Raketen in die alte Welt feuert. Schaden ignoriert Freundschutz genauso wie
Kugeln (`isFriendlyFire`).

### Client

- `VfxManager` baut die Effekte: pulsierender Zielkreis mit Fadenkreuz und
  Leitstrahl plus drei herabstuermende Raketen, Schockwellen-Torus mit
  Gesteinsbrocken, Neon-Wurfsterne (eigene Projektile mit zwei Lichtbaendern),
  EMP-Strahl mit Blitz-Helix und knisternder Kugel. Alles laeuft ueber
  `addTimed` und wird automatisch aufgeraeumt; Lichtblitze kommen aus dem
  vorhandenen `PointLight`-Pool.
- `CameraController.addShake` und `quakeCamera` liefern abgestufte Wucht:
  Trauma-Shake plus anhaltendes Erdbeben, beides nach Entfernung skaliert.
- `AudioManager` synthetisiert je Angriff ein mehrschichtiges Design
  (Beep-Lock + Raketenheulen + Sub-Bass, Sching + Whooshes + Funken,
  Auflade-Brummen + Donner + Grollen, Kondensator-Fiepen + Ionen-Knall) mit
  3D-Distanz-Abschwaechung.
- Das HUD zeigt unten rechts neben dem Rucksack das **[Q]-Widget** mit Icon,
  Name, Beschreibung und Live-Balken; ist der Angriff bereit, pulsiert es und
  der Client spielt einen Klick-Sound. Die Charakter-Karten im Startmenue
  nennen `Q · <Name>` und die Wirkung im Tooltip.

```bash
pnpm test:skill        # Tabelle, Abklingzeit, Zielpunkt, Radius, Freundschutz
pnpm test:skill-live   # eigener Server (2605): alle vier Angriffe, 55 DMG, Freundschutz
```

## Liege-Pose und Kapsel

Mit **C** wechselt die Figur in die Liege-Stellung. Der `CharacterAnimator` kippt den Koerper um die Fuesse nach vorn, hebt den Kopf und dreht die Waffe gegen, damit der Lauf waagerecht bleibt; die Ueberblendung ist weich, damit Hinlegen und Aufstehen nicht springen. Die Rapier-Kapsel wird im Liegen auf **1,0 m** verkuerzt (`PhysicsWorld.setCharacterHeight`) und die Kamera sinkt auf **0,45 m**. In dieser Haltung tarnt hohes Gras vollstaendig - auch die Figur selbst, nicht nur Namensschild und Lebensbalken.
