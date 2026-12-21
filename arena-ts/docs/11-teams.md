# Teammodus und Spielregeln

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [10-charaktere.md](10-charaktere.md) · weiter: [12-waffen.md](12-waffen.md)

Blau gegen Rot, Freundschutz, Team-KI - und die Regeln, die fuer alle gelten.

## Teammodus: Blau gegen Rot

Neben "Jeder gegen jeden" gibt es den Modus **Team Blau / Team Rot**. Die Wahl
steht im Startmenü unter dem Namen; im Teammodus kommt darunter die Team-Wahl
**Auto** (der Server gleicht aus), **Blau** oder **Rot**. Beides landet in
`localStorage` (`arena-ts.player-mode`), für Prüfungen geht es auch per URL:
`?mode=team&team=blue`.

| Modus | Schema | Punkte |
| --- | --- | --- |
| Jeder gegen jeden | `gameMode = 'ffa'`, alle `team = 'none'` | Einzelpunkte in der Rangliste |
| Blau gegen Rot | `gameMode = 'team'`, jeder `team = 'blue' \| 'red'` | `blueScore` / `redScore`, Sieg bei 25 |

### Schema und Zuweisung

`GameState` trägt `gameMode`, `blueScore` und `redScore`, `Player` zusätzlich
`team`. Die Regeln selbst stehen in `shared/teams/TeamConfig.ts` - Farben,
Namen, Ziel (25 Kills), `isFriendly()`, `planBotTeams()` und `winningTeam()`
sind damit auch ohne Server testbar.

`GameRoom.chooseTeam()` entscheidet beim Beitritt: eine feste Team-Wahl gewinnt,
"Auto" nimmt das kleinere Team (bei Gleichstand Blau). Im FFA bekommt niemand
ein Team.

Die Bots verteilt `BotManager.applyTeams()`: Menschen zählen vor, `bot-1` bekommt
das kleinere Team, `bot-2` das andere und so weiter. Der Raum ruft das nach jedem
Beitritt, jedem Verlassen und jeder Änderung der Bot-Zahl auf - so bleibt es
auch fair, wenn jemand mitten in der Runde dazukommt.

### Kein Freundschaden

Die Regel sitzt an **einer** Stelle: `GameRoom.applyDamage()` fragt
`isFriendlyFire()` und steigt vorher aus. Weil Kugeln, Explosionen und
Explosiv-Fässer alle dort landen, kann kein Pfad den Schutz umgehen. Ein Schuss
auf sich selbst (Rocket-Jump) bleibt erlaubt.

Jede Eliminierung zählt einen Punkt für den Schützen **und** einen Team-Kill für
dessen Team. Bei **25 Team-Kills** steht der Sieger fest - das übernimmt der
Runden-Loop (siehe *Geschlossener Runden-Loop*): 10 s Siegerehrung, dann eine
komplett neu generierte Welt mit 0:0 und vollen Truhen.

### Team-KI

- `BotPerception.isTarget()` filtert Teamkameraden aus der Zielwahl - im FFA
  (`none`) bleibt jeder andere ein Ziel.
- Deckung von Teamkameraden wird **nicht** zerschossen: `BotBrain` erkennt über
  `teamOf()` den Besitzer des getroffenen Bauteils und geht auf `FLANK` statt
  `BREACH`.
- `teamOf()` im Raum versteht Spieler- **und** Bauteil-IDs, weil Raycasts für
  Bauteile die Bauteil-ID als Besitzer melden.

### Client

- **Namensschild:** Name in Teamfarbe, Schild leicht eingefärbt (`Nameplate3D`).
- **Rüstung:** Helmrand, Gürtel und Schulterleisten (`trim`) plus Bodenring in
  Blau oder Rot; ohne Team kommen die Skin-Farben zurück (`CharacterRig.setTeam`).
- **Minimap:** Punkte und Bot-Dreiecke in Teamfarbe - Bots bleiben am Dreieck
  erkennbar.
- **HUD:** oben in der Mitte `BLAU 12 : 9 ROT` (`#teamScore`), führendes Team
  hervorgehoben; die Rangliste färbt Namen und Punkt in der Teamfarbe.

### Tests

```bash
pnpm test:team        # Zuweisung, Freundschutz, faire Bot-Verteilung, KI-Regeln (ohne Server)
pnpm test:team-live   # startet eigenen Server auf 2599: Schema, Team-Wahl,
                      # Freundschutz am echten Schuss, Gegenprobe auf den Gegner
```

## Spielregeln

- 100 HP, ein Pistolentreffer kostet 13 HP (acht Treffer eliminieren)
- Bei 0 HP: „Eliminiert! Respawn in 3…", danach 100 HP an zufälligem Startpunkt
- Eliminierte sind eingefroren: kein Laufen, kein Schießen, nicht treffbar
- Über jedem Mitspieler schwebt ein Lebensbalken (grün → gelb → rot)
- Eigene HP groß oben links, mit Blitz und Wackeln beim Treffer
- Ein Abschuss = ein Punkt für den Schützen (Eigenbeschuss zählt nicht)
- Im Teammodus: kein Schaden und keine Explosionstreffer unter Teamkameraden,
  jeder Kill zählt für das eigene Team, Sieg bei 25 Team-Kills
- Bots greifen im Teammodus nur Gegner an und schießen keine Deckung von
  Teamkameraden kaputt
