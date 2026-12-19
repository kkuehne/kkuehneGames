# Arena TS

Modulares 3D-Multiplayer-Spiel als TypeScript-Monorepo.
**Colyseus** im Backend, **Vite + Three.js** im Frontend, geteilte Konstanten in `shared/`.

## Starten

```bash
cd repos/kkuehneGames/arena-ts
pnpm install       # nur beim ersten Mal
pnpm dev           # Server + Client zusammen
```

Dann im Browser:

| Was | Adresse |
| --- | --- |
| Spiel (Vite) | `http://localhost:5173/` |
| Im LAN | `http://<deine-IP>:5173/` |
| Colyseus-Server | `ws://localhost:2567` (gebunden an `0.0.0.0`) |

Getrennt starten:

```bash
pnpm dev:server    # nur Colyseus auf 2567
pnpm dev:client    # nur Vite auf 5173
```

Der Client verbindet sich automatisch mit `ws://<hostname>:2567` – also derselbe
Rechner, auf dem die Seite geladen wurde. Abweichender Server:
`VITE_SERVER_URL=ws://192.168.0.50:2567 pnpm dev:client`.

## Aufbau

```
arena-ts/
├── shared/                     von Server UND Client benutzt
│   ├── config/GameConfig.ts    alle Zahlen: Speed, Schaden, Respawn, Kisten
│   ├── schema/GameState.ts     Colyseus-Schema: GameState, Player, Projectile
│   └── utils/ArenaMath.ts      Kollisionen, Kisten, Startpunkte
├── server/
│   └── src/
│       ├── index.ts            Colyseus-Server, bindet an 0.0.0.0:2567
│       ├── rooms/GameRoom.ts   Spielregeln: Treffer, HP, Respawn
│       └── schema/GameState.ts Re-Export der Schema-Klassen
├── client/
│   └── src/
│       ├── main.ts             Einstiegspunkt
│       ├── core/GameApp.ts     Orchestrierung: Szene, Loop, Kamera, Netzwerk
│       ├── core/NetworkManager.ts  die einzige Stelle mit Colyseus-Kontakt
│       ├── core/InputController.ts Tastatur, Maus, Pointer Lock
│       ├── world/ArenaBuilder.ts   Boden, Licht, Kisten
│       ├── entities/PlayerEntity.ts  Figur + Namensschild + Lebensbalken
│       ├── entities/HealthBar3D.ts   wiederverwendbarer 3D-Lebensbalken
│       └── ui/Hud.ts           HP-Anzeige, Punktetafel, Todes-Overlay
└── scripts/smoke-test.mjs      automatischer Test mit zwei echten Clients
```

## Klassen und ihre Aufgaben

| Klasse | Verantwortung | Kennt keine |
| --- | --- | --- |
| `GameApp` | Schleife, Kamera, eigene Bewegung, Entities zusammenhalten | Colyseus-Details |
| `NetworkManager` | Verbindung, `state`/`shoot` senden, Ereignisse weiterreichen | Three.js |
| `InputController` | Tastatur, Maus, Pointer Lock, Blickwinkel | Spielregeln |
| `ArenaBuilder` | Boden, Gitter, Rand, Licht, Kisten | Netzwerk |
| `PlayerEntity` | Figur, Farbe, Name, Lebensbalken, Interpolation | Netzwerk |
| `HealthBar3D` | Sprite mit Canvas-Textur, Farbe nach HP-Anteil | alles andere |
| `Hud` | DOM über der Szene | Three.js |
| `GameRoom` | Treffer, Schaden, Tod, Respawn, Projektile | Darstellung |

## Steuerung

| Eingabe | Wirkung |
| --- | --- |
| **W A S D** / Pfeiltasten | laufen (relativ zur Blickrichtung) |
| **Leertaste** | springen, auch auf Kisten |
| **Maus** | umsehen, Klick ins Bild fängt die Maus (Pointer Lock) |
| **Linksklick** | Energiekugel schießen |
| **ESC** | Maus freigeben |

## Spielregeln

- 100 HP, ein Treffer kostet 25 HP (vier Treffer eliminieren)
- Bei 0 HP: „Eliminiert! Respawn in 3…", danach 100 HP an zufälligem Startpunkt
- Eliminierte sind eingefroren: kein Laufen, kein Schießen, nicht treffbar
- Über jedem Mitspieler schwebt ein Lebensbalken (grün → gelb → rot)
- Eigene HP groß oben links, mit Blitz und Wackeln beim Treffer
- Ein Treffer = ein Punkt für den Schützen

## Wer rechnet was

```
Client ──state (20/s)────► GameRoom ──patch (30/s)──► alle Clients
Client ──shoot───────────► GameRoom ──player-hit / player-eliminated / player-respawned
```

- **Eigene Bewegung:** rechnet der Client (sofortige Reaktion). Der Server übernimmt
  die Position und klemmt sie auf die Arena.
- **Projektile, Treffer, HP, Respawn:** rechnet ausschließlich `GameRoom` mit 60 Hz.
  Kein Client kann sich HP zurückgeben oder einen Treffer erfinden.
- **Zustand:** läuft über das Colyseus-Schema (`GameState` → `players`, `projectiles`).
  HP und `alive` stecken im Zustand, deshalb braucht es für die HP-Anzeige keine
  eigene Synchronisation.

## Gemeinsame Konstanten

Alles Zentrale steht in `shared/config/GameConfig.ts`:

| Konstante | Bedeutung |
| --- | --- |
| `NETWORK` | Port 2567, Host `0.0.0.0`, Raumname, 20 Client-Updates/s |
| `ARENA` | halbe Kantenlänge, Gitter |
| `PLAYER` | 100 HP, Tempo, Sprungkraft, Schwerkraft, Radius |
| `PROJECTILE` | Tempo, **25 Schaden**, Lebensdauer, 190 ms Feuerrate |
| `RESPAWN` | **3000 ms** |
| `CAMERA` | Abstand, FOV, Maus-Empfindlichkeit |
| `CRATES` | Kistenlayout, deterministisch erzeugt |

Server und Client importieren dieselbe Datei – eine Änderung wirkt überall.

## Testen

```bash
pnpm dev:server    # Terminal 1
pnpm test          # Terminal 2
```

`scripts/smoke-test.mjs` verbindet zwei echte Colyseus-Clients und prüft:
Verbindung, Spielerzahl, Namen, Start-HP, Positionsabgleich, 25 Schaden,
Eliminierung nach vier Treffern, eingefrorene Eliminierte, Respawn nach 3 Sekunden
mit vollen HP, Kisten als Deckung und das Verlassen des Raums.

Typprüfung:

```bash
pnpm typecheck     # alle drei Pakete
pnpm build         # Client bauen
```

## Hinweise

- **pnpm 11** verlangt eine Freigabe für Build-Skripte. Sie steht als `allowBuilds`
  in `pnpm-workspace.yaml` (esbuild braucht sein Postinstall). Ändern mit
  `pnpm approve-builds`.
- **tsx und Decorators:** Der Server startet mit
  `tsx --tsconfig ../tsconfig.base.json`. Ohne den Flag würde esbuild die
  Schema-Decorators als ES-Decorators übersetzen und Colyseus bricht beim Start ab.
- **Firewall:** Beim ersten Start fragt Windows nach Netzzugriff – private
  Netzwerke erlauben, sonst erreichen andere Geräte Port 2567 nicht.
- **Nur fürs Heimnetz:** keine Anmeldung, kein Anti-Cheat. Wer im WLAN ist, spielt mit.
- Three.js liegt im Client-Bundle (ca. 650 kB), es braucht kein CDN und kein Internet.

## Ideen für später

- Kisten als echte Physik (Springen auf Kanten, Herunterfallen)
- Teams, Punkte pro Runde, Rundentimer
- Waffen mit unterschiedlichem Schaden (Werte in `GameConfig`)
- Server-seitige Bewegung statt Client-Vorhersage mit Rollback
- Level-Dateien statt einer festen Arena in `GameConfig`
