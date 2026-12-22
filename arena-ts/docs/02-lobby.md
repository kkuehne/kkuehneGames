# Lobby: Raeume finden, oeffnen, verlassen

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [01-starten.md](01-starten.md) · weiter: [03-aufbau.md](03-aufbau.md)

Der Raum-Browser im Startmenue, die Raum-Metadaten, `GET /rooms` und der Weg zurueck ins Menue.

Das Startmenue verbindet nicht mehr starr per `joinOrCreate`, sondern zeigt ein
**3-Spalten-Dashboard** ohne Scrollen: links Name und Charakter, in der Mitte
die drehbare Figur, rechts Raeume und Start.

| Spalte | Inhalt |
| --- | --- |
| **Links** | Name, Skin-/Akzent-/Rucksack-Wahl (kompakt: Name und Rolle) und **eine** Info-Box mit Rolle, Spezialangriff, Abklingzeit und ungekuerzter Wirkung |
| **Mitte** | `canvas#lobbyStage`: die eigene `CharacterRig` auf einem beleuchteten Podest, langsam drehend (`ui/lobby/LobbyStage.ts`). Laeuft nur, solange das Menue offen ist - im Match haelt die Frame-Schleife an |
| **Rechts** | `Schnellstart`, Liste der laufenden Raeume, aufklappbares `+ Eigenen Raum oeffnen` |

Die Buehne ist eine eigene kleine Three.js-Szene mit eigenem Renderer (Podest,
drei Lichter, fuenf Rig-Batches): rund 5 Draw-Calls, und sie laesst sich mit
`stop()` sofort stilllegen. Faellt WebGL aus, bleibt das Menue bedienbar und die
Figur fehlt nur.

| Bereich | Was er zeigt |
| --- | --- |
| **Laufende Raeume** | Liste aller offenen Raeume, alle 3 s nachgeladen: Name, Modus-Badge (**Team** / **FFA**, bei Endlos zusaetzlich `· Endlos`), Spielerzahl **X / 12**, Schloss bei Passwort, `Beitreten` |
| **Neuen Raum oeffnen** | Formular mit Raumname, Rundenmodus (Kill-Limit / Endlos), Friendly-Fire-Schalter und optionalem Passwort |
| **Schnellstart** | Altes Verhalten: der Server sucht einen offenen Raum oder oeffnet einen neuen |
| **Raum verlassen** | Knopf oben links im HUD (Debug-Zone, also auch bei offenem Pausen-Overlay klickbar): trennt die Verbindung und fuehrt zurueck ins Startmenue |

**Spielmodus und Team** stehen oben im Menue - im gewohnten Block: Modus-Chips
("Jeder gegen jeden" / "Team Blau / Team Rot") und darunter die Team-Wahl
(Auto / Team Blau / Team Rot, nur im Teammodus bedienbar). Jede Auswahl gibt es
genau einmal. Der Modus gilt beim Oeffnen eines eigenen Raums; laufende Raeume
behalten ihren eigenen (Badge in der Liste, ein Beitritt aendert ihn nicht).
Im Formular stehen nur Raumname, Rundenmodus, Friendly Fire und Passwort.

Ein passwortgeschuetzter Raum fragt beim Beitritt nach dem Passwort; ein falsches
Passwort lehnt der Server mit Code **4001** ab, die Meldung steht im Startmenue.
`?name=` springt weiterhin direkt hinein (Schnellstart, praktisch fuer Tests und
Lesezeichen).

## Was der Raum veroeffentlicht

`GameRoom.onCreate` nimmt `roomName`, `gameMode`, `endless`, `friendlyFire` und
`password` und legt die oeffentlichen Felder per `this.setMetadata(...)` in die
Raumliste des MatchMakers - **ohne das Passwort**, nur `hasPassword`:

```json
{
  "roomName": "Kuehnes Arena",
  "gameMode": "ffa",
  "endless": true,
  "friendlyFire": false,
  "hasPassword": true,
  "playerCount": 2,
  "maxClients": 12
}
```

`playerCount` zaehlt Menschen (Bots belegen keinen der 12 Plaetze) und wird bei
jedem Join/Leave sowie bei den HUD-Schaltern fuer Endlos und Friendly Fire neu
geschrieben. `password` selbst bleibt im Raum; `GameRoom.onAuth(client, options)`
vergleicht es beim Beitritt (zeichenweise ohne fruehen Abbruch) und bricht mit
`ServerError(4001)` ab, wenn es nicht passt.

**Kein Mensch im Raum heisst: keine Bot-Arbeit.** `updateActivity()` laesst bei
null Menschen alle Bots schlafen (kein Zustandsautomat, keine Sensorik, keine
Wegfindung, kein Physikschritt). Zusammen mit `autoDispose = true` verschwindet
ein leerer Raum sofort aus der Liste - ein Lobby-Raum kostet nichts, sobald der
letzte Spieler geht.

## Raumliste: `GET /rooms`

Colyseus 0.16 hat `client.getAvailableRooms()` aus dem SDK entfernt. Der Server
reicht die Liste deshalb selbst als JSON heraus (`server/src/lobby/RoomDirectory.ts`,
`matchMaker.query({ name: 'arena' })`); der Client liest sie in
`NetworkManager.getAvailableRooms()` und normalisiert sie ueber
`shared/lobby/RoomLobby.ts`. Volle Raeume sind schon aussortiert.

Im Dev-Betrieb fragt der Client `/rooms` auf dem **Vite-Port (5173)** an;
`client/vite.config.ts` reicht das an den Colyseus-Port weiter. Damit ist die
Anfrage gleicher Herkunft - CORS kann den Lobby-Browser nicht mehr blockieren.
Klappt dieser Weg nicht (z. B. statisch ausgelieferter Build), geht der Client
direkt auf den Spielserver; ist der nicht erreichbar, steht das als Klartext im
Menue statt als "Failed to fetch".

| Datei | Aufgabe |
| --- | --- |
| `shared/lobby/RoomLobby.ts` | Raumnamen, Passwort-Regeln, `RoomMetadata`, `RoomListing`, `passwordMatches()` |
| `server/src/lobby/RoomDirectory.ts` | `listRooms()`: `matchMaker.query` -> `RoomListing[]` |
| `client/src/core/NetworkManager.ts` | `getAvailableRooms()`, `joinRoom(id, opts)`, `createRoom(opts)` |
| `client/src/ui/JoinOverlay.ts` | Raum-Browser, Formular, Passwort-Dialog |
| `client/src/ui/Hud.ts` | `onLeaveRoom` fuer den Knopf "Raum verlassen" |

## Zurueck in die Lobby

`GameApp` laeuft in einem Zyklus: Startmenue -> Raum -> Startmenue. "Raum
verlassen" trennt per `leave(true)` (kein Reconnect-Fenster); `onLeave` loest
denselben Weg aus wie ein Verbindungsabbruch, danach steht wieder der
Lobby-Browser (die alte Welt bleibt als Standbild stehen). Beim naechsten
Beitritt baut der Client die Welt ueber den neuen `worldSeed` komplett neu auf -
auch wenn zwei Raeume denselben Seed haetten.

Pruefen:

```bash
pnpm test:lobby        # Raumnamen, Passwort-Regeln, Metadaten, Raumliste (ohne Server)
pnpm test:lobby-live   # zwei Raeume, Browser-Liste, Passwort-Schutz, autoDispose (Port 2604)
```
