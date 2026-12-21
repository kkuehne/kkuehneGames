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
| **Linksklick** | schießen (im Baumodus: bauen · gehalten: Turbo-Bau) |
| **Rechtsklick halten** | Schnellbau – immer, mit jeder Waffe (Vorschau, Rad wechselt, R dreht, loslassen baut) |
| **1 - 5** | Waffen-Slot 1 (Spitzhacke) bis 5 (im Baumodus: Wand, Boden, Rampe) |
| **Mausrad** | Waffe durchschalten (im Baumodus oder bei Schnellbau: Bauteil) |
| **G** | Waffe in der Hand ablegen - auch die Spitzhacke (bleibt mit ihrer Munition vor dir liegen) |
| **E** | Truhe oeffnen · Waffe am Boden tauschen, wenn alle Slots voll sind |
| **R** | nachladen (im Baumodus oder bei Schnellbau: um 90° drehen) |
| **Shift** | Sprint – 1,45× Tempo, solange man läuft |
| **F** | Rucksack-Fähigkeit · gehalten: Zielfernrohr (Sniper) bzw. Vorwärmen (Minigun) |
| **B** / **Q** | Baumodus an/aus |
| **Y / X / C** | Wand, Boden, Rampe direkt wählen |
| **V** | Perspektive umschalten (First / Third Person) |
| **T** | Endlosmodus an/aus (kein Rundentimer) |
| **+ / -** | Bots live dazunehmen bzw. wegnehmen (0-24) |
| **ESC** | Maus freigeben |

## Perspektive

Standard ist die **Egoperspektive**: Die Kamera sitzt auf Augenhöhe (1,6 Einheiten)
und schaut genau in Blickrichtung (FOV 80°). Der eigene Körper wird ausgeblendet,
die Waffe hängt als View-Modell unten rechts an der Kamera — man sieht also, was man
in der Hand hält.

Mit **V** schaltet man auf die **Third-Person-Ansicht** um: Kamera 6,2 Einheiten
hinter der Figur, FOV 72°, der eigene Körper und die getragene Waffe werden sichtbar.
Der Blickbereich unterscheidet sich bewusst — in der Egoansicht darf man deutlich
weiter nach oben und unten schauen (bis ±1,25 rad) als im Orbit der Außenansicht.
