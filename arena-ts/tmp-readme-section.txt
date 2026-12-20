## Arena-Map

`shared/map/ArenaLayout.ts` ist die eine Wahrheit Ã¼ber die Karte: 80 Boxen
(Position, halbe Kanten, Neigung, Drehung, Material, Rolle) plus acht Kisten,
sechs Truhen, zehn Startpunkte und drei feste Waffen-Spawns. Server und Client
bauen ihre Rapier-Welt mit derselben Funktion (`buildArenaPhysics` +
`buildChestPhysics`), damit die statischen Collider nicht auseinanderlaufen
kÃ¶nnen â€“ der Test `pnpm test:map` vergleicht beide Welten Ã¼ber 169 Raycasts.

Die Karte ist punktsymmetrisch (180Â°) und in X und Z gespiegelt:

| Bauwerk | Aufbau |
| --- | --- |
| **Wachturm** (Mitte) | Deck auf 4,4 m (14 Ã— 14), Spitze auf 7,4 m (6 Ã— 6). Zwei Rampen von Nord und SÃ¼d fÃ¼hren hinauf, zwei weitere vom Deck zur Spitze. Oben steht die **goldene Truhe** mit Leuchtfeuer. |
| **Zwei BrÃ¼cken** (4,4 m) | Je zwei Segmente von der Turmkante (x = Â±7) bis an die Seitenplattformen (x = Â±15), mit GelÃ¤nder und StÃ¼tzen. Sie verbinden Ost- und Westplattform Ã¼ber den Turm hinweg. |
| **Tunnel** (unter dem Turm) | Durchgang in X-Richtung unter dem Deck: zwei niedrige WÃ¤nde (1,3 m), sechs Pfeiler, warme Lampen und die **versteckte Truhe** im Zentrum. |
| **Seitenplattformen** | 12 Ã— 14 m auf 4,4 m, je vier StÃ¼tzen, GelÃ¤nder mit LÃ¼cke, zwei Rampen vom Boden. |
| **Container & Kisten** | Vier Metallcontainer (5 Ã— 2,6 Ã— 2,5 m) und acht Holzkisten als Deckung im offenen Feld. |

Alle Rampen liegen zwischen 26Â° und 38Â° und sind damit unter dem
`maxSlopeClimbAngle` von 50Â° begehbar. Die Startpunkte liegen im Ã¤uÃŸeren Ring
(der Turm steht in der Mitte) und blicken zur Arenamitte.

