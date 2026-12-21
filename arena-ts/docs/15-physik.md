# Physik

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [14-bauen.md](14-bauen.md) · weiter: [16-ki.md](16-ki.md)

Rapier, Kapseln, Raycasts und die Arbeitsteilung zwischen Client und Server.

Die Bewegung läuft über **Rapier 3D** (`@dimforge/rapier3d-compat`), nicht mehr über
eine Höhenfunktion. `shared/physics/PhysicsWorld.ts` kapselt die Welt:

| Methode | Zweck |
| --- | --- |
| `PhysicsWorld.initialize()` | lädt das WASM – **vor** Server- und Client-Start |
| `addTerrain(terrain)` | Landschaft als Rapier-**Heightfield** (65 × 65) |
| `addArenaFloor()` / `addCrate()` | flacher Boden (Werkzeugkarte) und Kisten |
| `addCylinder()` | Baumstämme der Vegetation |
| `addBuildingPiece()` | Bauteil als echte 3D-Box, Rampen um 45° gekippt |
| `removeCollider()` | Bauteil zerstört → Collider weg |
| `createCharacter()` | kinematische Kapsel + Character-Controller |
| `moveCharacter()` | Bewegung mit Kollisionsauflösung, meldet Bodenkontakt |
| `raycast()` | Treffer für Projektile und Sichtlinien |

Der Character-Controller ist eingestellt auf **maxSlopeClimbAngle 50°** (steiler
wird nicht erklommen), **minSlopeSlideAngle 55°** (darüber rutscht man ab) und
**Snap-to-Ground 0,5**. Rampen sind echte gekippte Boxen – deshalb kann man sie
hochlaufen, an der Oberkante mit Schwung abheben, fallen und **unter** ihnen
hindurchlaufen (wenn die Deckenhöhe reicht).

Hügel und Senken sind **kein** flacher Boden mit Bemalung: `buildMapPhysics()`
trägt statt der Bodenplatte `ColliderDesc.heightfield(...)` mit exakt den Daten
aus dem `TerrainGenerator` ein. Rapier liest die Matrix spaltenweise (entlang Z);
`getHeightfieldSamples()` sortiert die Höhenkarte entsprechend um, sonst stünde
die Landschaft in der Physik an der Diagonale gespiegelt. Server und Client
rufen dieselbe Funktion, deshalb treffen Raycasts auf beiden Seiten identisch.

## Wer rechnet was

| | Server (`GameRoom`) | Client (`GameApp`) |
| --- | --- | --- |
| Arena, Kisten, Bauteile | Collider aus denselben Konfigurationswerten | dieselben Collider |
| Bots | `moveCharacter` – autoritativ | – |
| Menschliche Figur | folgt der Clientposition (Kapsel für Raycasts) | **Client-Side-Prediction** mit derselben Physik |
| Projektile | **Raycast** pro Schritt gegen Wände, Rampen, Kisten, Figuren | nur Darstellung |

Die eigene Figur rechnet der Client selbst – die Steuerung fühlt sich dadurch
verzögerungsfrei an. Der Server führt dieselbe Geometrie und nutzt die Kapseln für
Raycast-Treffer, damit Schüsse dort ankommen, wo sie sollen. Eine
Rollback-Reconciliation (Server korrigiert den Client) ist bewusst **nicht**
eingebaut – bei LAN-Latenz ist der Unterschied nicht spürbar.

## Wichtig für Erweiterungen

- **Schwerkraft nur in der Luft anwenden.** Wirkt sie auch bei Bodenkontakt, sinkt
die Figur langsam in den Boden (der Controller holt nur einen Teil zurück). Genau
dieser Fehler ist beim Umbau aufgetreten.
- **Raycasts brauchen einen Simulationsschritt.** `PhysicsWorld` merkt sich
strukturelle Änderungen und holt den Schritt in `raycast()` nach.
- **Kollisionsabfragen nur nach `initialize()`** – sonst wirft der Konstruktor.
- **Bauteile setzen auf der Feldhöhe auf.** `cellGroundHeight()` nimmt den
  höchsten Punkt des 4 × 4-Feldes; `BuildingPiece.baseY` steht im Schema, damit
  Vorschau, Client-Modell und Rapier-Collider dieselbe Unterkante benutzen. Eine
  Wand im Hang schwebt dadurch nicht, sie steckt höchstens ein Stück im Boden.
