# Testen

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [17-netzwerk.md](17-netzwerk.md) · weiter: [19-hinweise.md](19-hinweise.md)

Alle Testbefehle: deterministische Suiten ohne Server, Live-Tests gegen den Server und Typpruefung.

```bash
pnpm dev:server    # Terminal 1
pnpm test          # Terminal 2
```

`scripts/smoke-test.mjs` verbindet zwei echte Colyseus-Clients und prüft:
Verbindung, Spielerzahl, Namen, Start-HP, Positionsabgleich, 25 Schaden,
Eliminierung nach vier Treffern, eingefrorene Eliminierte, Respawn nach 3 Sekunden
mit vollen HP, Kisten als Deckung und das Verlassen des Raums.

Für das Waffen-System kommen dazu: Startwaffe und Munition, Schaden und
Geschwindigkeit im Projektil, Waffenwechsel, 5 Schrotkugeln mit Streuung,
Nachladen (Start, Dauer, volle Munition), Feuerraten-Bremse des Blasters und der
komplette Waffen-Reset beim Respawn.

Für das Bau-System: Platzieren von Wand und Boden mit den richtigen HP, Ablehnung
belegter Felder und Feldern ausserhalb der Arena, Zerstörung einer Wand nach vier
Treffern (18 Schaden, Haltbarkeit aus der Bauteil-Config) sowie der Nachweis, dass
der Boden daneben stehen bleibt.

Für die KI: drei Bots mit roter Farbe, eigenen Namen, HP und Waffen, nachweisbare
Bewegung, Schaden durch Spielertreffer, Eliminierung, Punkte und Wiederbelebung nach
drei Sekunden. Dazu das Umschalten der Schwierigkeit – inklusive Ablehnung
ingueltiger Werte.

Typprüfung:

```bash
pnpm typecheck     # alle drei Pakete
pnpm build         # Client bauen
```

Deterministische Tests ohne Server und Browser:

```bash
pnpm test:world     # 50 Pruefungen: Determinismus, 120-m-Mass, Bauwerke, Spawns,
                    #                   Truhen, Laufwege, Rampe + A*, Server = Client
pnpm test:terrain   # 37 Pruefungen: Hoehenkarte, Plateaus, Heightfield = Karte,
                    #                   Vegetation, Felskanten, Bauen im Hang,
                    #                   Laufen auf dem Gelaende
pnpm test:openworld # 64 Pruefungen: 480-m-Welt, Seen/Berge, 4 Festungen,
                    #                   goldene Truhen, Felsbogen (Ringloch, Rampe, Krone),
                    #                   Explosiv-Faesser, Sprungpads, Chunks, Durchlaufen,
                    #                   Server-Heightfield = Chunk-Heightfield
pnpm test:treehouse # Baumhaus-Dorf: Koordinaten (12-16 m, trocken, abseits der
                    #                   Festungen), Bruecken-Verbindungen, 120-HP-Planken
                    #                   mit Collider und NavGrid, Luecke nach dem Abschuss,
                    #                   Rampe vom Boden auf die Veranda
pnpm test:impulse   # 18 Pruefungen: Druckwelle, Rocket-Jump-Formel, BFS-Einsturz,
                    #                   dynamische Faesser, Kettenreaktion, Wegstoss
pnpm test:stealth   # 28 Pruefungen: Gras-Zonen aus dem Seed, kein Gras im Wasser
                    #                   oder Fels, 2-s-Tarnung, Bot-Sicht unter 4 m
pnpm test:stealth-live # 9 Pruefungen am echten Server: Graszone -> concealed,
                    #                   Schuss hebt Tarnung auf, 2 s spaeter wieder
                    #                   getarnt, im Wasser nie
pnpm test:prone     # 31 Pruefungen: Liegen, Zweibein-Kanten, Sniper 65/105, LMG-Feuerrate, Ausdauer
pnpm test:map       # 123 Pruefungen: Symmetrie, Startpunkte, Truhen auf Grund,
                    #                   Rampen/Tunnel/Bruecken begehbar,
                    #                   Server- und Client-Collider identisch
pnpm test:ramp      # 20 Pruefungen: Steigung, Drehung, Stufen, Kleben
pnpm test:building  # zwei Dateien: 3D-Blickpunkt, Etagenrundung, Blick hoch/runter,
                    #   Client = Server, Naht Rampe/obere Platte + Socket-System
                    #   (geschlossene 1x1-Box, 3 Etagen hoch/runter ab 14,3 m,
                    #   Kanten-Snapping und Fundamentalsockel)
pnpm test:controller # BuildController: Rechtsklick baut beim Loslassen, Mausrad im
                    #                   Zug = nur Auswahl, Mittel halten = Turbo sofort/85 ms
pnpm test:killfeed  # Todesursachen im Kill-Feed: Name oder Klartext, nie "Unbekannt"
pnpm test:turbo     # Turbo-Bau (85 ms), Wand-/Rampen-Ausrichtung, Hoch-/Runter-Snapping,
                    #                   Stuetzpunkte samt Bau-Durchlauf, Siegbedingung 15/25,
                    #                   Podest, Arena-Reset
pnpm test:round-loop # 48 Pruefungen: Kill-Limit, Endlos, Support-Punkte, winnerTitle,
                    #                   neuer worldSeed, Terrain/Festungen/Truhen/Spawns
pnpm test:physics   # 38 Pruefungen: Rapier, Raycasts, Splash-Deckung, Durchschlag, Explosionsradius
pnpm test:brain     # 50 Pruefungen: Sensorik, TURTLE/FORTIFY, Waffenwahl, Pfade, Bau-Budget, Anti-Feststecken
pnpm test:pathing   # 36 Pruefungen: 2-m-NavGrid, A*, Ecken, Waende, gebaute Rampe
pnpm test:blueprint # 58 Pruefungen: Reihenfolge, 220-ms-Takt, Tor, Festung am Rand
pnpm test:follower  # 6 Pruefungen: Follower laeuft in echter Physik um die Kiste
pnpm test:arena-nav # 26 Pruefungen: Tunnel, Rampe aufs Deck, Bruecke, Ebenen
pnpm test:ballistics # 81 Pruefungen: Abfall, Schwerkraft, Zuendung, DPS, Scope, Anlauf, Hitze
pnpm test:ammo      # Magazin/Reserve, Trockenklick, Auto-Fallback, Startwaffe, Kill-Drop
pnpm test:loadout   # Start mit Pistole, 5-Waffen-Limit, [G]-Drop, [E]-Tausch, lmg-Werte
pnpm test:anim      # MG-Kleinteile: Gurtlaenge, Pendel, Ladehebel, Linsenschimmer
pnpm test:skin      # 41 Pruefungen: Skins, Akzentfarben, Rucksaecke, Bot-Looks, Schema
pnpm test:team      # Teammodus: Team-Wahl, Freundschutz, faire Bots, Deckung, Punkte
pnpm test:lobby     # Raumnamen, Passwort-Regeln, Metadaten, Raumliste
pnpm test:backpack  # Rucksaecke, Munition, Fallschaden, Team-Gleiter, Motor, Cooldowns
pnpm test:skill     # 45 Pruefungen: vier Spezialangriffe (Q), Abklingzeit-Sperre,
                    #                   Zielpunkt/Reichweite, Radius, Schildfaktor,
                    #                   Strukturschaden, Freundschutz, Schema
```

Navigation im echten Server (Server muss laufen):

```bash
pnpm test:nav       # drei Bots, 20 s: Strecke, Stillstand, Arena-Grenze
pnpm test:round     # Karten-Seed, Truhen, Rundenwechsel (neuer Seed, neue Spawns)
pnpm test:weapons   # Sniper-Tracer, Minigun-Anlauf, Rakete zerstoert Bauteile im Radius
pnpm test:team-live # Teammodus am echten Server (startet eigenen Server auf 2599)
pnpm test:build-live # Bauen am echten Server (2603): Turbo-Takt, kein-halt, Stapeln
pnpm test:ammo-live # Startwaffe Pistole, Trockenklick/Auto-Wechsel und Kill-Drop am echten Server (2602)
pnpm test:backpack-live # Rucksaecke am echten Server (2598): Paket, Aufheben, Sturz, Gleiter, Sani
pnpm test:lobby-live # Lobby am echten Server (2604): zwei Raeume, Liste, Passwort, autoDispose
pnpm test:skill-live # Spezialangriffe am echten Server (2605): Warnphase, 3 Shuriken,
                    #                   8-m-Welle, 40-m-Strahl, 55 DMG im FFA, 0 DMG am Teamkameraden
```

## Live nachsehen (nur lesen)

Wenn im laufenden Spiel etwas schiefsteht, zeigt dieses Werkzeug, was wirklich
in der Welt steht — Position des Spielers und die nächsten Bauteile mit Zelle,
Etage, Drehung sowie Unter-/Oberkante:

```bash
pnpm inspect:pieces          # Spieler "Karsten" im ersten offenen Raum
pnpm inspect:pieces Anna     # beliebiger Spielername
```

Es tritt als stiller Zuschauer bei, liest den Zustand und geht wieder — es wird
nichts gesendet, nichts gebaut.
