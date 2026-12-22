# Steuerung und Perspektive

_Arena TS - Dokumentation._

Zurueck zur [README](../README.md) · vorher: [08-runden.md](08-runden.md) · weiter: [10-charaktere.md](10-charaktere.md)

Tastenbelegung und der Wechsel zwischen Ego- und Aussenansicht.

## Steuerung

| Eingabe | Wirkung |
| --- | --- |
| **W A S D** / Pfeiltasten | laufen (relativ zur Blickrichtung) |
| **Leertaste** | springen, auch auf Kisten · im Fall ab 3,5 m: Gleitschirm (Paragleiter-Rucksack) |
| **Maus** | umsehen, Klick ins Bild fängt die Maus (Pointer Lock) |
| **Linksklick** | schießen – immer (gehalten: Dauerfeuer) |
| **Rechtsklick** | Bauvorschau; baut beim **Loslassen** ein Teil (nach Mausrad-Drehung gar nicht) |
| **Rechtsklick + Mausrad** | Wand → Boden → Rampe live in der Vorschau; Loslassen baut das neue Teil |
| **Mittlere Maustaste (Mausrad-Klick) halten** | Turbo-Bau: sofort, dann alle 85 ms |
| **1 - 5** | Waffen-Slot 1 (Spitzhacke) bis 5 — **während der Bau-Vorschau** wählen 1/2/3 Wand · Boden · Rampe |
| **Mausrad** | Waffe durchschalten (mit rechter Maustaste: Bauteil) |
| **G** | Waffe in der Hand ablegen - auch die Spitzhacke (bleibt mit ihrer Munition vor dir liegen) |
| **E** | Truhe oeffnen · Waffe am Boden tauschen, wenn alle Slots voll sind |
| **R** | nachladen |
| **Shift** | Sprint – 1,45× Tempo, solange man läuft |
| **F** | Rucksack-Fähigkeit · gehalten: Zielfernrohr (Sniper) bzw. Vorwärmen (Minigun) |
| **Q** | Spezialangriff des Charakters - Luftschlag, Shuriken, Bodenschlag oder EMP-Laser |
| **C** | hinlegen/aufstehen - im Liegen 35 % Tempo, Leertaste steht auf |
| **V** | Perspektive umschalten (First / Third Person) |
| **T** | Endlosmodus an/aus (kein Rundentimer) |
| **+ / -** | Bots live dazunehmen bzw. wegnehmen (0-24) |
| **H** | Hilfe: die vollstaendige Tastenbelegung ein-/ausblenden |
| **ESC** | Maus freigeben |

Unten in der Mitte steht nur **eine** schmale Zeile mit sechs Tasten: Shift
Sprint, C Liegen, V Sicht, Rechts Bauen, Mausrad Turbo und [H] Hilfe. Sie
leuchtet mit, solange eine Taste wirkt. Alles Uebrige holt **H** - die Hilfe
liegt als Karte in der Bildmitte (`ui/hud/HelpPanelWidget.ts`).

## Liegen und Ausdauer

**C** legt die Figur hin und wieder auf; im Liegen steht auch die **Leertaste**
auf (und springt nicht sofort). Die Kapsel wird flacher (1,0 m), die Kamera
sinkt auf **0,45 m** und das Tempo faellt auf **35 %**. Im hohen Gras ist man
liegend **komplett unsichtbar** - Namensschild, Lebensbalken und Figur.

Die **Ausdauer** (0-100) steht als eigener Balken direkt unter den
Lebenspunkten:

- **Sprinten** kostet 18/s.
- **Schwere Waffen** (LMG, Minigun, Sniper, Rakete) kosten im Stehen Ausdauer:
  Feuern 16/s, Zielen 6/s.
- **Liegen oder aufgelegt** kosten Waffen nichts; ohne Verbrauch regeneriert
  die Ausdauer mit **22/s**.
- Unter **15 %** ist Sprinten gesperrt und schwere Waffen schwanken im Stehen
  deutlich staerker (Scope-Schwanken und Streuung).

## Perspektive

Standard ist die **Egoperspektive**: Die Kamera sitzt auf Augenhöhe (1,6 Einheiten)
und schaut genau in Blickrichtung (FOV 80°). Der eigene Körper wird ausgeblendet,
die Waffe hängt als View-Modell unten rechts an der Kamera — man sieht also, was man
in der Hand hält.

Mit **V** schaltet man auf die **Third-Person-Ansicht** um: Kamera 6,2 Einheiten
hinter der Figur, FOV 72°, der eigene Körper und die getragene Waffe werden sichtbar.
Der Blickbereich unterscheidet sich bewusst — in der Egoansicht darf man deutlich
weiter nach oben und unten schauen (bis ±1,25 rad) als im Orbit der Außenansicht.
