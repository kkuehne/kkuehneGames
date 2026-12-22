/**
 * DescribeWorld - Kurzbeschreibung einer Welt fuer das Server-Log.
 *
 * Bewusst ohne eigene Rechnung an der Karte: die Zahlen kommen alle aus der
 * fertig generierten `OpenWorld`. Ausgelagert aus `WorldGenerator.ts`, weil
 * die Datei an der 400-Zeilen-Grenze steht (AGENTS.md §2).
 */

import type { OpenWorld } from './WorldGenerator';

/**
 * Kurzbeschreibung fuer das Server-Log.
 *
 * Enthaelt bewusst die Hoehenspanne und die Anzahl der Seen-Zellen: damit
 * sieht man sofort, ob ein Seed eine brauchbare Welt erzeugt hat.
 */
export function describeWorld(world: OpenWorld): string {
  const { map, terrain } = world;
  const heights = terrain.heightSamples;
  let min = Infinity;
  let max = -Infinity;
  let water = 0;

  for (let index = 0; index < heights.length; index += 1) {
    const value = heights[index]!;
    if (value < min) min = value;
    if (value > max) max = value;
    if (value < world.waterLevel) water += 1;
  }

  const waterShare = Math.round((water / heights.length) * 100);
  const golden = map.chests.filter((chest) => chest.tier === 'golden').length;

  return (
    `Seed ${world.seed}: ${map.halfSize * 2} x ${map.halfSize * 2} m, ` +
    `Hoehen ${min.toFixed(1)} .. ${max.toFixed(1)} m (${waterShare}% Wasser), ` +
    `${world.sites.length} Festungen, ${map.boxes.length} Bauwerk-Boxen, ` +
    `${map.props.length} Props, ${golden} goldene Truhen, ${world.jumpPads.length} Sprungpads, ` +
    `${world.barrels.length} Explosiv-Faesser, Felsbogen auf ${world.landmark.y.toFixed(1)} m, ` +
    `${world.tallGrass.zones.length} Graszonen, ` +
    `${world.treehouses.treehouses.length} Baumhaeuser mit ${world.treehouses.bridges.length} Haengebruecken`
  );
}
