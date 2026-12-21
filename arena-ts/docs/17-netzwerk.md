# Wer rechnet was, und die gemeinsamen Konstanten

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [16-ki.md](16-ki.md) · weiter: [18-tests.md](18-tests.md)

Der Datenfluss zwischen Client und Server und alle zentralen Zahlen aus `GameConfig`.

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
| `ARENA` | halbe Kantenlänge, Gitter (Alt-Arena, Werkzeugkarte) |
| `WORLD` | gespielte Karte: halbe Kantenlänge 60, Sektor 40, NavGrid 2 m |
| `ROUND` | Rundendauer (4 min) und damit der Takt der neuen Karten |
| `PLAYER` | 100 HP, Tempo, Sprungkraft, Schwerkraft, Radius |
| `PROJECTILE` | Tempo, **25 Schaden**, Lebensdauer, 190 ms Feuerrate |
| `RESPAWN` | **3000 ms** |
| `CAMERA` | First Person (Auge 1,6 · FOV 80 · Blick ±1,25) und Third Person (Abstand 6,2 · FOV 72) |
| `ARENA_CRATES` / `ARENA_STRUCTURES` | Kisten und Bauwerke (`shared/map/ArenaLayout.ts`) |

Server und Client importieren dieselbe Datei – eine Änderung wirkt überall.
