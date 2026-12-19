# Höhlenabenteuer

Ein kleines Koop-Browserspiel für **zwei Spieler im LAN**. Vater und Sohn sitzen an
zwei Geräten (oder zwei Browser-Tabs) und müssen zusammen einen Schatz aus einer
Höhle holen.

Keine Abhängigkeiten, kein Build, kein Internet: reines Node.js + HTML/Canvas.

## Starten

```bash
cd repos/kkuehneGames/hoehlenabenteuer
npm start
```

Im Terminal stehen dann die Adressen:

```
Auf diesem Rechner:  http://localhost:4711/
Im LAN:              http://192.168.x.x:4711/
```

Anderes Port gewünscht: `PORT=5000 npm start` (Windows: `set PORT=5000 && npm start`).

## Spielen

1. Beide öffnen die LAN-Adresse im Browser.
2. Der **erste** Browser wird **Flink**, der **zweite** wird **Brumm**.
3. Ziel: **beide Schlüssel** finden, dann die Truhe berühren.

| Held | Begabung | Spawn |
| --- | --- | --- |
| 🧝 **Flink** | passt durch enge Spalten (`,`), kann keine Kisten schieben | links oben |
| 🧔 **Brumm** | schiebt schwere Kisten (`📦`), passt nicht durch Spalten | links oben |

### Warum ihr euch braucht

- Der Schlüssel hinter der **engen Spalte** ist nur für Flink erreichbar.
- Das **Tor** (`G`) öffnet sich nur, wenn die **Druckplatte** (`P`) gedrückt wird –
  entweder von einer Kiste, die Brumm draufschiebt, oder von einem Spieler, der
  stehen bleibt, während der andere durchgeht.
- Der zweite Schlüssel liegt hinter dem Tor.

### Steuerung

- **WASD** oder **Pfeiltasten** (beide gleichzeitig, also auch an einer Tastatur spielbar)
- Auf dem Handy: Bildschirmtasten unten rechts auf der Karte
- **Neu starten** setzt die Höhle zurück (falls eine Kiste in einer Ecke klemmt)

`🟢` Schleimkugeln wandern zufällig umher. Wer berührt wird, landet wieder am Start –
es gibt kein Sterben, nur einen kleinen Rückweg.

## Aufbau

```
server.js          Spielserver: Karte, Regeln, HTTP-API, Zeitgeber für Schleime
smoke-test.js      automatischer Durchspiel-Test
public/index.html  Oberfläche
public/game.js     Zeichnen (Canvas) und Eingabe
public/style.css   Aussehen
```

Server und Client reden über vier Endpunkte:

| Endpunkt | Zweck |
| --- | --- |
| `POST /api/join` | Held zuweisen, Token zurückgeben |
| `GET /api/state` | kompletter Spielstand (Client fragt alle 250 ms) |
| `POST /api/move` | einen Schritt gehen/schieben |
| `POST /api/reset` | Höhle zurücksetzen |

Der Server ist die Wahrheit: Bewegung, Tore, Schlüssel und Schleime werden dort
berechnet, der Client zeichnet nur.

## Prüfen, ob die Höhle noch durchspielbar ist

```bash
npm start        # in einem Terminal
npm test         # in einem zweiten Terminal
```

`smoke-test.js` spielt die Höhle automatisch durch: es prüft die Rollenverteilung,
schiebt die Kiste auf die Druckplatte, schlüpft durch die enge Spalte, sammelt beide
Schlüssel und öffnet die Truhe. Nach Kartenänderungen lohnt sich der Lauf.

## Karte ändern

Die Karte steht als Zeichenfeld oben in `server.js`:

```
#  Wand          .  Boden        ,  enge Spalte (nur Flink)
G  Tor           P  Druckplatte  C  Kiste (Start)
K  Schlüssel     T  Schatz       f  Start Flink   b  Start Brumm
```

Einfach Zeilen umbauen – solange alle Zeilen gleich lang sind und das Ziel erreichbar
bleibt. Die Schlüsselanzahl wird automatisch gezählt.

## Ideen für später

- Zweite Druckplatte, die gleichzeitig gehalten werden muss
- Ein Hebel, den nur Flink erreicht und der Brumm den Weg öffnet
- Mehrere Höhlenlevel statt einem
- Punkte oder Zeit für einen Wettkampf

## Wenn das andere Gerät nicht verbinden kann

Meist blockt die Windows-Firewall. Beim ersten Start fragt Windows nach einem
Netzwerkzugriff für Node.js – **private Netzwerke** erlauben. Alternativ prüfen, ob
beide Geräte im selben WLAN sind und die angezeigte LAN-Adresse stimmt.
