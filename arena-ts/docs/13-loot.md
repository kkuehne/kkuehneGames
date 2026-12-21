# Loot, Schild und Truhen

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [12-waffen.md](12-waffen.md) · weiter: [14-bauen.md](14-bauen.md)

Truhen, Drops, Schildtraenke, Aktionsleiste, Leuchtspuren und die Minigun-Hitze.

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
  prüft jeden Tick die Aufhebe-Reichweite (1,3 m). Waffen kommen **nur noch
  aus Truhen** (oder von besiegten Gegnern): jede Truhe würfelt ihre Waffe
  beim Öffnen neu über `rollChestWeapon()` - gewichtet nach Seltenheit
  (Pistole/Schrot häufig, Sniper/Minigun/Rakete selten).

Die Truhen stehen an festen Plätzen aus `ArenaLayout`: zwei im offenen
Feld (Nord und Süd), je eine auf den Seitenplattformen, eine **versteckt im
Tunnel** und die **goldene Truhe ganz oben auf dem Wachturm**. Goldene Truhen
spucken immer drei Drops aus, die Waffe darin ist Legendär. Jede normale Truhe
enthält ebenfalls genau eine Waffe - eine Truhe ohne Waffe wäre eine
Enttäuschung.

Gefallener Loot ist 0,7 s gesperrt (`armedAt`), damit man ihn sieht statt ihn
im selben Tick einzusammeln.

**Schild**: `Player.shield` (max 100) fängt Schaden zuerst ab; erst der Rest
geht an die Lebenspunkte. Der Schild startet bei 0, Loot füllt ihn.

**Waffen**: Beim Spawn und nach jedem Tod gibt es **nur die Spitzhacke**
(`weaponMask` Bit 64). Jede Schusswaffe kommt aus einer Truhe (dort liegt
höchstens eine, zufällig gewürfelt) oder von einem besiegten Gegner: der lässt
seine Waffe in der Hand mit Restmunition fallen. Der Server lehnt gesperrte
Wechsel ab (`weapon-locked`).

**Client**: `LootEntity` (rotierendes, schwebendes Modell mit leuchtendem
Seltenheits-Ring), `ChestEntity` (Holz, Metallbänder, goldenes Schloss,
aufklappender Deckel mit Goldfutter), HUD mit blauem Schildbalken über den
Lebenspunkten, `[E] Loot-Kiste öffnen` in Reichweite und Pickup-Toast + Ton.

Für Tests gibt es die Join-Option `unlockAll` (Client: `?unlock=1`), damit
Prüfskripte alle Waffen nutzen können.

## Aktionsleiste

Unten in der Mitte steht die kontextabhängige Leiste (`Hud.setActions()`) mit den
Tasten der aktuellen Waffe - und darüber die kompakte Bau-Zeile
`[Rechtsklick] Bauen: Wand · [Rechtsklick + Mausrad] Teil wechseln`
(`Hud.setBuildHint()`):

| Zeile | Einträge |
| --- | --- |
| **Aktionen** | Shift Sprint · C Hinlegen · Leertaste Springen · R Nachladen · V Perspektive · Rechtsklick Bauen (loslassen) · Mausrad Turbo-Bau, dazu bei Sniper „F Zielfernrohr" und bei Minigun „F Vorwärmen" |
| **Bauen** | Rechtsklick Vorschau & Bauen (loslassen) · Rechts + Mausrad Teil wählen · Mausrad halten Turbo-Bau |

`Hud` baut das DOM nur neu, wenn sich die Belegung wirklich ändert (Signatur-
Vergleich pro Frame). Die alten statischen Hinweise in Waffen- und Bau-Panel
sind entfallen, damit es genau eine Wahrheit über die Tasten gibt.

## Waffengefühl (Client)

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

## Leuchtspuren und Aufprall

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

## Minigun: Hitze und Überhitzung

- `heat` (0..1) steigt um 0,04 pro Schuss, kühlt mit 0,15/s ab und steht im
  Player-Schema; bei 100 % folgt eine **2,5-s-Sperre** (`isOverheated`).
- Im HUD erscheint ein kompakter Hitze-Balken unter dem Fadenkreuz (blau → gelb
  → rot, pulsierend bei Überhitzung).
- Die sechs Läufe glühen mit steigender Hitze rot-orange (`WeaponAttachment.setHeat`).
- `WeaponAudio` erzeugt den Motor als Sawtooth-Oszillator, dessen Frequenz mit
  der Drehzahl steigt (55 → 220 Hz), und ein kurzes Zischen beim Überhitzen.
