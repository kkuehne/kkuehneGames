# Starten, Netzwerk und Keep-Awake

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · weiter: [02-lobby.md](02-lobby.md)

Alle Wege, den Server zu starten: gemeinsam, getrennt, im LAN, mit anderem Server-Ziel - und wie der Laptop dabei wach bleibt.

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

### Laptop bleibt wach

`pnpm dev` startet zusätzlich `scripts/keep-awake.mjs`. Solange Server und Client
laufen, blockiert es den Standby (`SetThreadExecutionState` mit
`ES_SYSTEM_REQUIRED`), damit eine laufende Runde nicht mitten im Spiel einschläft.
Der Bildschirm darf weiter ausgehen; mit `pnpm keep-awake -- --display` bleibt er an.

- **Nichts wird dauerhaft umgestellt.** Kein `powercfg`, keine Änderung am
  Energiesparplan: der Request hängt am Prozess und verschwindet mit ihm – auch
  nach Strg+C oder einem Absturz, denn der Helfer prüft alle 20 s, ob sein
  Elternprozess noch lebt.
- `pnpm dev:server` und `pnpm dev:client` bringen den Helfer ebenfalls mit.
- Nur wachhalten, solange bestimmte Prozesse leben (z. B. eine schon laufende
  Instanz): `node scripts/keep-awake.mjs --watch 1234 --watch 5678`.
- macOS nutzt `caffeinate`, Linux `systemd-inhibit`. Fehlt beides, läuft das Spiel
  normal weiter – nur ohne Standby-Schutz.
- Wer nachsehen will, was den Rechner gerade wachhält: `powercfg /requests`
  (braucht eine Administrator-Eingabeaufforderung).
