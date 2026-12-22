# Waffen-System

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [11-teams.md](11-teams.md) · weiter: [13-loot.md](13-loot.md)

Von der Spitzhacke bis zum Maschinengewehr: Werte, Ballistik, Munition, Modell und Wucht.

Acht Schusswaffen plus Spitzhacke, definiert in `shared/weapons/WeaponTypes.ts` (`WeaponStats`).
Ein Spieler traegt sie in **fuenf Slots** (`WEAPON_SLOT_COUNT`):

- **Slot 1** ist die immer verfuegbare **Spitzhacke** (Nahkampf, Truhen, unendlich).
- **Slots 2-5** nehmen Schusswaffen auf, so wie man sie findet: beim Spawn liegt
  nur die Spitzhacke im Gepaeck, jede Schusswaffe kommt aus einer Truhe, einem
  festen Spawn oder von einem besiegten Gegner. **Dieselbe Waffe darf mehrfach
  liegen** - zwei Schrotflinten sind zwei Slots mit eigener Munition und eigenem
  Nachladezustand.
- Tasten **1-5** waehlen den Slot (nicht die Waffe), das Mausrad laeuft ueber die
  belegten Slots.
- Sind alle Slots belegt, bleibt eine weitere Waffe **liegen**. **[G]** legt die
  Waffe in der Hand ab, **[E]** tauscht sie direkt gegen die am Boden.
- Beim Tod und zu Rundenbeginn kommt nur die **Spitzhacke** zurueck: wer eben
  gestorben ist, muss neu looten.

| Waffe | Schaden | Feuerrate | Tempo | Magazin | Ballistik |
| --- | --- | --- | --- | --- | --- |
| **Spitzhacke** | 35 (60 Struktur) | 450 ms | 2,6 m | ∞ | Nahkampf-Raycast, oeffnet Truhen in einem Schlag |
| **Pistole** | 13 | 240 ms | 55 | 12 | Notnagel: acht Treffer pro Abschuss, Abfall ab 14 m auf 65 % - 54 DPS |
| **Schrotflinte** | 12 × 12 | 900 ms | 30 | 6 | Garbe 144, starker Fall, ab 16 m nur 15 % - 160 DPS nah |
| **Blaster** | 12 | 100 ms | 46 | 24 | gerade, kein Abfall, Dauerfeuer - 120 DPS |
| **Maschinengewehr** | 15 | 145 ms | 82 | 50 | sofort feuerbereit, leichter Zoom (FOV 52), Lauftempo 0,94x - 103 DPS |
| **Flammenwerfer** | 11 + Brand | 80 ms | Kegel 8,5 m | 100 | kein Projektil: 44-Grad-Kegel, 3 s Brand (4 HP/s), Holz doppelt, Stein immun |
| **Scharfschuetze** | 105 | 1450 ms | 120 | 5 | One-Shot, deutlicher Bullet Drop, nur im Scope praezise |
| **Minigun** | 9 | 55 ms | 80 | 200 | 450 ms Anlauf, Durchschlag durch eine Wand - 164 DPS |
| **Raketenwerfer** | 125 + Splash | 1600 ms | 18 → 60 | 3 | Parabel + Zuendung, ein Treffer toetet, 5,5 m Radius |

## Waffen auf der Karte

Damit nicht alles an einer Stelle liegt:

- **Genau eine Waffe pro Truhe**, zufällig gewürfelt über
  `rollChestWeapon()` (`CHEST_WEAPON_WEIGHTS`). Pistole und Schrotflinte sind
  häufig, LMG/Sniper/Minigun selten, die Rakete am seltensten. Es gibt keine
  festen Waffen-Spawns mehr - jede Runde verteilt die Waffen neu.
- Der zweite Beutel ist Munition, Schild oder Gesundheit - nie eine zweite
  Waffe.
- Kein Waffen-Item landet innerhalb von `LOOT.weaponItemSpacing` (6 m) neben
  einem anderen; dann wirft die Truhe stattdessen Heilung ab.

Die Schrotflinte ist die Nahkampf-Waffe: eine Garbe aus 12 Schroten macht auf
kurze Distanz 144 Schaden (One-Shot) – ab 5 m verliert jedes Schrot linear bis
16 m auf 15 % (1,8). Dafür 900 ms zwischen den Schüssen, und der Träger läuft
6 % schneller, um den Nahkampf zu erzwingen. Der Blaster ist das Gegenteil: viele
schnelle Schüsse ohne Abfall. Die Pistole ist der Notnagel: 13 Schaden, acht
Treffer pro Abschuss (54 DPS). Der Sniper tötet mit einem Treffer, ist ohne
Zielfernrohr aber unbrauchbar gestreut.

## Flammenwerfer

Der Flammenwerfer ist die einzige Waffe ohne Projektil. `FlamethrowerWeapon`
verwaltet Tank (100), Takt (80 ms) und Nachladen (2400 ms); den Treffer rechnet
`server/src/systems/FlameCombatSystem.ts` als Kegel:

- **8,5 m Reichweite, 44 Grad Oeffnung** (`shared/weapons/FlamethrowerConfig.ts`),
  hoechstens vier Gegner je Stoss, Sichtstrahl gegen Treffer durch Waende.
- **Brand**: 3 s lang 4 HP/s (1 HP je 250 ms). Der Zeitstempel steht als
  `burningUntil` im Spieler-Schema, `BurnSystem` tickt ihn. Ein Sprung ins Wasser
  (`y <= 0`) loescht den Brand sofort - mit kleinem Dampfstoss im Client.
- **Material**: gebaute Holzwand nimmt doppelten Feuerschaden, Metall normal,
  Festungsstein (`stone`) ist immun. Der Multiplikator gilt nur fuer Feuer.
- **Optik**: stark gerundetes Gehaeuse, blaues Visier, gelochtes Rohr mit
  Anlauffarben, gerippter Schlauch (`TubeGeometry` + CatmullRomCurve3), orange
  Gasflasche mit Messingventil und dauerhaft brennender Pilotflamme. Beim
  Nachladen wird die Flasche getauscht, beim Laufen schwingt sie mit.
- **Klang**: `FlamethrowerAudio` haelt ein Gasbrenner-Rauschen mit tiefem
  Grollen; Zuendung und Kartuschen-Zischen kommen als kurze Bursts dazu.

## Zweibein: Sniper und LMG

Sniper und LMG lassen sich **auflegen**. Das passiert automatisch, wenn die
Waffe im **Liegen** benutzt wird oder wenn man stehend im **Zielfernrohr**
hoechstens **1,1 m** vor einer Wand, Festungs-Bruestung oder Kiste steht, deren
Kante auf **Brusthoehe (0,75-1,55 m)** liegt. Die Regel steht in
`shared/weapons/WeaponMount.ts` und wird von Server (Raycast) und Client
(dieselbe Messung fuer HUD und Kamera) identisch angewendet.

| Waffe | freihaendig | aufgelegt |
| --- | --- | --- |
| **Scharfschuetze** | 65 Schaden, Scope-Schwanken, mehr Streuung | **105 Schaden (One-Shot)**, ruhiges Scope |
| **Maschinengewehr** | normale Werte | **-65 % Rueckstoss, -70 % Streuung, +15 % Feuerrate** |

Das HUD zeigt bei Auflage das Badge **"Zweibein aufgelegt"**. Aufgelegte Waffen
kosten keine Ausdauer; im Stehen verbrauchen schwere Waffen Ausdauer (siehe
[09-steuerung.md](09-steuerung.md)).

## Ballistik pro Projektil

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

## Munition, Trockenklick und Auto-Wechsel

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

Zusaetzlich faellt die **Waffe in der Hand** des Gefallenen vor ihm auf den
Boden (`WeaponLoot` mit Restmunition, 900 ms Sperre) - wer den Kampf gewinnt,
kann also mit der Beute des Gegners weiterziehen. Damit sind alle Schusswaffen
auf drei Wegen zu finden: Truhe, fester Karten-Spawn oder besiegter Gegner.

## Server

```
BaseWeapon          tryFire() · reload() · update() · spawnProjectiles() [abstrakt]
├── PickaxeWeapon   unendlich, kein Projektil (Nahkampf-Raycast im Raum)
├── PistolWeapon    ein präziser Schuss
├── ShotgunWeapon   5 Projektile mit weiter Streuung
├── BlasterWeapon   ein sehr schnelles Projektil
├── SniperWeapon    ein Schuss, hoher Rückstoß
├── MinigunWeapon   450 ms Anlauf, dann Dauerfeuer
└── RocketWeapon    langsamer Start, Explosion beim Aufschlag
WeaponInventory     haelt alle acht + activeWeaponId, switchTo() · fallbackWeapon() · reset()
```

Jeder Spieler hat im `GameRoom` eine `WeaponInventory`. Sie entscheidet über
Munition und Nachladen; der Raum fragt nur `tryFire()` und schreibt das Ergebnis
in das Schema. Bei leerem Magazin und vorhandener Reserve wird automatisch
nachgeladen; ohne beides greift der Trockenklick/Auto-Wechsel. Beim Respawn ist
**beim Spawn nur die Spitzhacke.** Jede Schusswaffe - auch Pistole und
Schrotflinte - kommt aus einer Truhe, einem festen Karten-Spawn oder von einem
besiegten Gegner. Das Inventar hat fuenf Slots: Slot 1 startet mit der
Spitzhacke, die Slots 2-5 nehmen Waffen auf (doppelt erlaubt). Auch die
Spitzhacke ist ablegbar - danach ist der Slot frei und wartet auf Beute.

- **[G]** legt die Waffe in der Hand vor dem Spieler ab: ein `WeaponLoot` mit
  ihrem aktuellen Magazin **und** ihrer Reserve. Wer sie wieder aufhebt, hat
  genau so viel Munition wie beim Ablegen. Die Spitzhacke bleibt im Gepaeck.
- **Volle Slots**: eine neue Waffe bleibt liegen, im HUD steht
  `[G] Waffe ablegen, um aufzunehmen`. **[E]** tauscht direkt - die Waffe in
  der Hand faellt an den Boden, die gefundene wandert in den freien Slot.
- **Respawn** setzt wieder auf die Spitzhacke zurueck: Waffen sind Beute, kein
  Besitz.

## Schema

`Player` trägt fünf Waffenfelder, die automatisch zu allen Clients laufen:
`currentWeaponId`, `ammo`, `reserveAmmo`, `isReloading`, `reloadEndsAt` – dazu `skinId`,
`accentColor` und `backpackId` für das Aussehen (siehe *Charaktere*). Aus `reloadEndsAt`
berechnet der Client seinen Fortschrittsbalken, ohne eigene Timer-Logik.
`Projectile` trägt Geschwindigkeit (`vx/vy/vz`), Ballistik, Flugstrecke, Optik-Typ
und Explosionsradius – deshalb fliegt und trifft jede Kugel anders.

## Client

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

## Maschinengewehr (lmg)

| Wert | Zahl |
| --- | --- |
| Schaden | 15 pro Schuss |
| Feuerrate | 145 ms (Dauerfeuer, ~6,9 Schuss/s) |
| Magazin | 50 Schuss, 150 in Reserve |
| Nachladen | 2600 ms |
| Anlauf | **keiner** - der erste Schuss faellt sofort |
| Visier | `zoomFov` 52 (leichtes Zoomen mit F) |
| Lauftempo | 0,94x |

`server/src/weapons/LmgWeapon.ts` leitet direkt von `BaseWeapon` ab und
verbraucht nur Munition und Feuerrate - Anlauf und Ueberhitzung bleiben der
Minigun vorbehalten. Das Modell in `client/src/weapons/WeaponMeshFactory.ts`
folgt der Skizze: schweres dunkelgraues Gehaeuse, gestufter Lauf, braunes
V-Zweibein unter dem Lauf, abgestufte Muendungsbremse, gold-kupferner
Patronengurt und ein aufgesetztes Zielfernrohr mit zwei Montage-Ringen,
Verstellturm (Hoehe) und Seitenturm. Waffen-Loot am Boden benutzt dasselbe Modell
in klein (`client/src/entities/LootEntity.ts`), damit man ein MG schon aus der
Ferne erkennt; Schild- und Heiltrank sind dort eine bauchige blaue Glasflasche
mit Korken.

### Oberflaeche

Die Silhouette folgt der Vorlage: **abgerundetes Gehaeuse** (Gehaeuse,
Deckel und Pistolengriff als RoundedBoxGeometry mit Radius 25 mm), ein
**runder Kuehlmantel** um den Lauf mit fuenf dunklen Lueftungsringen und eine
**geschwungene Schulterstuetze** - ein 2D-Profil (Wangenauflage, Ruecken,
Unterseite als Quadratics), das mit Bevel in die Breite extrudiert wird,
statt eines geraden Kastens. Die Rundungen brechen das Licht weich.

Stahl und Polymer tragen feine prozedurale Karten (Schleiflinien bzw.
Griffkoernung, siehe *Grafik-Pipeline*); das dunkle Gehaeuse benutzt die
finer gebuerstete darkSteel-Karte, Messing spiegelt hart (metalness 0,92 /
roughness 0,18). Am Gehaeuse sitzen Schraubenkoepfe mit Schlitz und eine fein
gerippte Picatinny-Schiene - alles je Baugruppe zu einer Geometrie
verschmolzen.

### Schuss-Effekte (lmg)

Was beim Abdruecken am MG passiert, verteilt sich auf vier Stellen:

- **Muendungsfeuer** (`buildLmgFlash`): sternfoermig - sieben Strahlen quer
  zur Schussrichtung, ein Hauptstrahl nach vorn, gluehender Kern und zwei
  Gasblitze seitlich aus der Bremse. `WeaponAttachment.onShot()` dreht den
  Stern bei jedem Schuss zufaellig, keine Salve sieht wie die andere aus.
- **Licht und Gas** (`VfxManager.lmgMuzzleBlast`): warmes Licht aus dem
  Blitz-Pool (kein neues Licht in der Szene) plus zwei kurze Gas-Schwaden
  quer zur Schussrichtung; das Licht streicht ueber den runden Kuehlmantel.
- **Laufhitze** (`WeaponAnimator`): jeder Schuss legt Hitze zu, der Lauf
  im Kuehlmantel glueht dunkelrot-orange (max. Emissive 0,5) und kuehlt mit
  ~0,3 pro Sekunde wieder ab. Nach 8+ Schuessen ohne Pause meldet der
  Animator das **Salvenende**; `GameApp` setzt dann fuenf leichte
  Pulverdampf-Schwaden an die Laufspitze (`VfxManager.powderSmoke`).
- **Leuchtspur** (`ProjectileEntity`): MG-Geschosse sind gold-orange
  Streaks mit hellem Kern und Leuchtband; jeder dritte Schuss eines
  Schuetzen ist breiter und heller. Die Huelsen bekommen beim Auswurf einen
  winzigen weissen Rauch-Puff (`VfxManager.casingPuff`).

Nebenbei behoben: die Projektli-Gruppe wurde nie in die Szene gehaengt -
sichtbar waren bisher nur die Leuchtbaender, nicht der Kern.

### Klang (AudioManager)

Das MG hat ein eigenes Synthese-Profil (`client/src/audio/AudioManager.ts`),
weiterhin ohne Audiodateien:

- **Schuss** (`playLmgShot`, gerufen ueber `shot('lmg')`): Bass-Punch von
  110 auf 38 Hz, darueber ein kurzer gefilterter Muendungsknall und ein
  metallisches Verschluss-Klackern bei ~2400 Hz - passend zum Ladehebel.
  Bei den letzten **acht** Patronen (`LMG_LOW_AMMO`) kommen vier helle
  Gurt-Tipps dazu: das Magazin meldet sich hoerbar, nicht nur im HUD.
  Im Offline-Render liegt die Energie in 80-200 ms dann bei rund 2,5x des
  normalen Schusses.
- **Nachladen** (`playLmgReload`, ueber `reload('lmg')`): drei Takte -
  Deckel auf (tiefer Thunk plus Metallschaben), Gurt-Rasseln (14 kurze
  Klicks zwischen 0,34 und 1,6 s), Deckel zu und Ladehebel durchziehen
  (~2,0-2,2 s) -, dazu vier kurze Klimperer der ausgeworfenen Huelsen.

Die Bausteine (`burstOn`, `punchOn`, `renderLmgShot`, `renderLmgReload`)
nehmen einen beliebigen `BaseAudioContext` - so laesst sich das Profil mit
einem `OfflineAudioContext` rendern und pruefen, ohne Lautsprecher.

### Gurt, Ladehebel und Huelsen

Die Kleinteile stecken in `client/src/weapons/WeaponAnimator.ts` (der
`WeaponAttachment` ruft ihn pro Frame auf):

- **Patronengurt** aus 15 Gliedern, frei haengend in einem Bogen an der rechten
  Gehaeuseseite. Im Stand schwingt er leicht, beim Laufen deutlich staerker
  (Amplitude kommt aus dem Lauftempo). Beim Feuern blendet der Animator Glieder
  am freien Ende aus - der Gurt wird sichtbar kuerzer; nach dem Nachladen ist er
  wieder voll. Ein kurzer Ruck pro Schuss zeigt die arbeitende Zufuehrung.
- **Ladehebel** seitlich am Gehaeuse: faehrt bei jedem Schuss 8,5 cm zurueck und
  federt in 110 ms wieder vor (eigene Schiene, damit die Bewegung lesbar ist).
- **Leere Huelsen** fliegen aus der Auswurfklappe: `VfxManager.ejectCasing()`
  wirft kleine Messinghuelse mit Schwerkraft, Drall und Luftwiderstand. Sie
  teilen sich **eine** Geometrie und **ein** Material, der Pool ist auf 48
  gedeckelt - bei 6,9 Schuss pro Sekunde waere alles andere Verschwendung.
  Huelsen anderer Spieler entstehen nur im Umkreis von 45 m.
- **Zielfernrohr-Linse**: Emissive und Glanz schwingen langsam, vorne und am
  Okular. Das Rohr ist offen modelliert, sonst deckt der Zylinderdeckel genau
  die Glasflaeche ab.

Das MG verteilt sich ueber die Karte: Nordterrasse der Plateau-Arena,
Nordwest-Turm jeder Festung, Sektor-Bruecken der Werkzeugkarte und als
Truhen-Beute (`CHEST_WEAPONS`).

## Wucht ("Game Juice")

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
