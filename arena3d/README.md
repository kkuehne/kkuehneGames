# Arena3D

3D-Multiplayer-Arena fürs lokale Netzwerk. Third-Person-Shooter im Browser:
Kisten als Deckung, leuchtende Energiekugeln, Punktetafel.

**Stack:** Node.js · Express · Socket.io · Three.js (per CDN)

## Starten

```bash
cd repos/kkuehneGames/arena3d
npm install     # nur beim ersten Mal
npm start
```

Der Server lauscht auf `0.0.0.0:3000`. Im Terminal stehen die Adressen:

```
Auf diesem Rechner:  http://localhost:3000/
Im LAN:              http://192.168.x.x:3000/
```

Anderer Port: `set PORT=8080` (PowerShell: `$env:PORT=8080`), dann `npm start`.

## Steuerung

| Eingabe | Wirkung |
| --- | --- |
| **W A S D** (oder Pfeiltasten) | laufen, relativ zur Blickrichtung |
| **Leertaste** | springen (auch auf Kisten) |
| **Maus** | umsehen – Klick ins Bild fängt die Maus (Pointer Lock) |
| **Linksklick** | Energiekugel schießen |
| **ESC** | Maus freigeben |

Jeder Spieler sieht die anderen als farbige Kapsel-Figur mit Visier und
Namensschild. Die Kamera schwebt hinter der eigenen Figur.

## Regeln

- 56 × 56 Einheiten große Arena, 24 bunte Kisten als Deckung
- Ein Treffer zählt einen Punkt, das Opfer erscheint an einem zufälligen Startpunkt neu
- Feuerrate: ein Schuss alle 190 ms (der Server bremst)
- Maximal 12 Spieler gleichzeitig
- Wer die Seite schließt, verschwindet für die anderen

## Wie die Synchronisation läuft

Die Rechenlast ist geteilt:

- **Eigene Bewegung** rechnet jeder Client selbst (sofortige Reaktion, kein Lag) und
  schickt Position und Blickrichtung 20×/s an den Server.
- **Der Server** verteilt 30×/s einen Snapshot mit allen Spielern, Punkten und
  fliegenden Kugeln. Entfernte Figuren werden im Client weich nachgezogen.
- **Projektile und Treffer** rechnet ausschließlich der Server (60×/s). Er prüft
  Kisten, Arena-Grenzen und Spielertreffer – damit niemand sich selbst Punkte
  gutschreiben kann.

```
Client ──state (20/s)──► Server ──snapshot (30/s)──► alle Clients
Client ──shoot────────► Server ──impact / you-were-hit──► alle
```

## Aufbau

```
server.js          Express, Socket.io, Kisten, Projektile, Trefferlogik
smoke-test.js      automatischer Test mit zwei echten Socket-Clients
public/index.html  HUD, Overlay, Importmap für Three.js
public/game.js     Szene, Figuren, Physik, Kamera, Eingabe, Netzkram
public/style.css   HUD und Overlay
```

## Testen

```bash
npm start      # Terminal 1
npm test       # Terminal 2
```

Der Test verbindet zwei Socket-Clients, prüft den Positionsabgleich, schießt auf
einen Spieler, auf eine Kiste und an die Decke und kontrolliert Punkte,
Feuerrate und Abmeldung.

## Kisten und Arena anpassen

- Kisten: `CRATE_LAYOUT` in `server.js` (Koordinatenpaare) und `buildCrates()`
  (Größen, Farben). Der Server schickt die Liste beim Beitritt an alle Clients –
  Client und Server können also nie auseinanderlaufen.
- Arena-Größe: `ARENA_HALF` (Standard 28 = halbe Kantenlänge)
- Tempo, Sprunghöhe, Schwerkraft: Konstanten oben in `public/game.js`
- Schussgeschwindigkeit, Feuerrate, Trefferradius: Konstanten in `server.js`

## Hinweise

- **Internet nötig:** Three.js kommt per CDN (jsDelivr, Ausweichweg unpkg). Ohne
  Internet lädt die Seite nicht. Wenn das stört, kann Three.js lokal in
  `public/` gelegt werden – dann läuft alles offline.
- **Firewall:** Beim ersten Start fragt Windows nach Netzzugriff für Node.js –
  private Netzwerke erlauben.
- **Nur fürs Heimnetz gedacht.** Es gibt keine Anmeldung, jeder im WLAN kann
  mitspielen und Punkte sammeln.
