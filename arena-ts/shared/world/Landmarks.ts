/**
 * Landmarks - die Wahrzeichen der offenen Welt.
 *
 * Das grosse Wahrzeichen ist ein **Fels-Ring-Monument** (Rock Arch) auf einem
 * markanten Bergplateau ueber dem Hauptsee:
 *
 * - zwei aus dem Plateau wachsende Steinbeine,
 * - ein geschlossener Felsring mit freiem Ringloch (man kann hindurchsehen
 *   und unten durchlaufen),
 * - eine begehbare Krone, eine Holzbruecke vom Plateau zur Krone und eine
 *   goldene LootChest ganz oben.
 *
 * Alles besteht aus `ArenaBox`-Bausteinen und `deck`-Flaechen. Damit bauen
 * Server (Rapier) und Client (Three.js) **exakt dieselben Collider** - der
 * Felsbogen ist keine Deko, sondern begehbar.
 *
 * Die Platzierung ist deterministisch: das groesste zusammenhaengende
 * Wassergebiet wird gesucht, danach der markanteste Gipfel in seiner Naehe.
 */

import { OPEN_WORLD } from '../config/GameConfig';
import type { ArenaSurface } from '../map/ArenaLayout';
import { MapDraft, round } from '../map/MapTemplates';
import type { TerrainGenerator } from '../terrain/TerrainGenerator';

const DEG = Math.PI / 180;

/** Geometrie des Felsrings (Meter, relativ zur Plateauhoehe). */
export const ROCK_ARCH = {
  /** Radius der Ringmittellinie */
  radius: 7,
  /** Halbe Dicke des Felsrings (radial und in die Tiefe) */
  tube: 1.6,
  /** Halbe Tiefe des Rings entlang X */
  depth: 2.4,
  /** Anzahl der Felsbloecke um den Ring */
  segments: 24,
  /** Unter diesem cos wird der Ring geoeffnet (Bogen-Durchgang) */
  openCos: -0.9,
  /** Hoehe der Ringmitte ueber dem Plateau */
  centerHeight: 7.4,
  get crownHeight(): number {
    return this.centerHeight + this.radius + this.tube;
  },
} as const;

export interface RockArch {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly z: number;
  /** Eingeebnete Plateauhoehe */
  readonly y: number;
  /** Ungefaehrer Grundradius des Monuments */
  readonly radius: number;
  /** Begehbare Krone (Oberkante des Rings) */
  readonly crownY: number;
  readonly chestId: string;
  /** Hoehe des Hauptsees, ueber dem der Bogen steht */
  readonly lakeX: number;
  readonly lakeZ: number;
}

/** Mittelpunkt des groessten zusammenhaengenden Sees. */
export function findMainLakeCenter(terrain: TerrainGenerator): { x: number; z: number; cells: number } {
  const samples = terrain.samples;
  const heights = terrain.heightSamples;
  const visited = new Uint8Array(samples * samples);
  const queue = new Int32Array(samples * samples);

  let best = { x: 0, z: 0, cells: 0 };

  for (let start = 0; start < heights.length; start += 1) {
    if (visited[start] === 1) continue;
    if (heights[start]! >= OPEN_WORLD.waterLevel) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let cells = 0;
    let sumX = 0;
    let sumZ = 0;

    while (head < tail) {
      const index = queue[head++]!;
      cells += 1;
      const ix = index % samples;
      const iz = Math.floor(index / samples);
      sumX += -terrain.halfSize + ix * terrain.cellSize;
      sumZ += -terrain.halfSize + iz * terrain.cellSize;

      // 4er-Nachbarschaft: diagonale Wasserzellen gehoeren nicht sicher zusammen
      const neighbours = [
        ix > 0 ? index - 1 : -1,
        ix < samples - 1 ? index + 1 : -1,
        iz > 0 ? index - samples : -1,
        iz < samples - 1 ? index + samples : -1,
      ];

      for (const next of neighbours) {
        if (next < 0 || visited[next] === 1) continue;
        if (heights[next]! >= OPEN_WORLD.waterLevel) continue;
        visited[next] = 1;
        queue[tail++] = next;
      }
    }

    if (cells > best.cells) {
      best = { x: sumX / cells, z: sumZ / cells, cells };
    }
  }

  return best;
}

export interface LandmarkSite {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly score: number;
}

/**
 * Sucht den markantesten Gipfel in der Naehe des Hauptsees.
 *
 * "Markant" heisst: hoch, aber ringsum mindestens 4 m tiefer. So steht der
 * Felsbogen sichtbar ueber dem Wasser und nicht in einer Senke.
 */
export function pickRockArchSite(
  terrain: TerrainGenerator,
  lake: { x: number; z: number },
  exclude: readonly { x: number; z: number; r: number }[] = []
): LandmarkSite {
  const limit = terrain.halfSize - 54;
  const step = 8;

  let best: LandmarkSite | null = null;

  for (let x = -limit; x <= limit; x += step) {
    for (let z = -limit; z <= limit; z += step) {
      const distanceToLake = Math.hypot(x - lake.x, z - lake.z);
      if (distanceToLake > 190) continue;
      if (Math.hypot(x, z) < 55) continue;

      const height = terrain.getHeightAt(x, z);
      if (height < 16 || height > 52) continue;
      if (terrain.getSlopeAt(x, z) > 0.9) continue;
      if (exclude.some((area) => Math.hypot(x - area.x, z - area.z) < area.r)) continue;

      // Ringsum niedriger? Nur dann ist es ein Gipfel und kein Hang.
      let higher = 0;
      for (const angle of [0, 45, 90, 135, 180, 225, 270, 315]) {
        const ox = Math.cos(angle * DEG) * 16;
        const oz = Math.sin(angle * DEG) * 16;
        if (terrain.getHeightAt(x + ox, z + oz) > height - 1.5) higher += 1;
      }
      if (higher > 2) continue;

      const score = height - distanceToLake * 0.045;
      if (!best || score > best.score) {
        best = {
          x: round(x, 1),
          z: round(z, 1),
          y: round(height, 2),
          score: round(score, 2),
        };
      }
    }
  }

  if (best) return best;

  // Notfall: irgendein hoher Punkt, der nicht in einer Festung liegt.
  return {
    x: round(lake.x, 1),
    z: round(lake.z + 120, 1),
    y: round(Math.max(4, terrain.getHeightAt(lake.x, lake.z + 120)), 2),
    score: 0,
  };
}

/**
 * Baut das Fels-Ring-Monument in einen Kartenentwurf.
 *
 * Der Aufrufer hat das Plateau vorher mit `flattenArea(..., site.y)`
 * eingeebnet. Alle Hoehen hier sind absolut (`site.y` plus lokale Hoehe),
 * damit sie ohne Umrechnung in Schema, Rendering und Physik stehen.
 */
export function buildRockArch(
  draft: MapDraft,
  site: LandmarkSite,
  lakeCenter: { x: number; z: number }
): RockArch {
  const base = site.y;
  const cx = site.x;
  const cz = site.z;
  const ring = ROCK_ARCH;
  const cy = base + ring.centerHeight;
  const crownTop = base + ring.crownHeight;

  // Dieselbe braune Schachbrett-Klippe wie die Plateau-Arena - der Felsbogen
  // gehoert zur selben Inselwelt und nicht zu einer grauen Betonruine.
  const stone: ArenaSurface = 'cliff';

  // --- Felsring ---------------------------------------------------------
  // 24 Bloecke, um X geneigt. Ein Block ist lokal in Y radial und in Z
  // tangential; damit schliesst sich der Ring ohne sichtbare Luecken.
  //
  // Die beiden untersten erhaltenen Bloecke sind die Bogenfuesse. Ihre
  // Position wird gemerkt, damit darunter ein sauberes Verbindungsstueck
  // (kein schwebendes Seitensegment) bis auf das Plateau reicht.
  let lowestRingBlock: { cos: number; y: number; z: number } | null = null;

  for (let index = 0; index < ring.segments; index += 1) {
    const angle = (index / ring.segments) * Math.PI * 2;
    const cos = Math.cos(angle);
    if (cos < ring.openCos) continue; // Durchgang am Boden

    const y = cy + cos * ring.radius;
    const z = cz + Math.sin(angle) * ring.radius;
    const tangentHalf = (Math.PI * ring.radius) / ring.segments + 0.35;

    if (!lowestRingBlock || cos < lowestRingBlock.cos) {
      lowestRingBlock = { cos, y, z };
    }

    draft.box(
      `lm-ring-${index}`,
      stone,
      'solid',
      [cx, round(y, 2), round(z, 2)],
      [ring.depth, ring.tube, round(tangentHalf, 2)],
      (angle * 180) / Math.PI,
      0
    );
  }

  // Goldene Kanten markieren das Ringloch von weitem
  draft.box('lm-ring-gold-left', 'gold', 'decor', [cx, cy, cz - ring.radius], [ring.depth + 0.12, ring.tube + 0.12, 0.16]);
  draft.box('lm-ring-gold-right', 'gold', 'decor', [cx, cy, cz + ring.radius], [ring.depth + 0.12, ring.tube + 0.12, 0.16]);
  draft.box('lm-ring-gold-top', 'gold', 'decor', [cx, crownTop - 0.02, cz], [ring.depth + 0.12, 0.12, 0.5]);

  // --- Plateau / Fundament ---------------------------------------------
  // Zwei breite Felsfuesse unter den Beinen. In der Mitte bleibt der
  // Durchgang frei - man geht wirklich durch den Bogen.
  for (const side of [-1, 1] as const) {
    draft.box(
      `lm-foot-${side}`,
      stone,
      'solid',
      [cx, base + 0.8, cz + side * 4.6],
      [3.6, 0.8, 2.2]
    );
  }

  // Das seitliche Bogen-Segment: eine senkrechte Steinsaeule vom Fundament
  // bis in den untersten Ringblock. Sie schliesst die Luecke zwischen Fuss
  // und Ring und sitzt mit ihrer Unterseite fest auf dem Plateau.
  if (lowestRingBlock) {
    const legBottom = base + 1.55;
    const legTop = lowestRingBlock.y + ring.tube * 0.55;
    const legHeight = Math.max(0.2, legTop - legBottom);
    const legZ = lowestRingBlock.z;

    for (const side of [-1, 1] as const) {
      draft.box(
        `lm-leg-${side > 0 ? 'n' : 's'}`,
        stone,
        'solid',
        [cx, legBottom + legHeight / 2, side > 0 ? legZ : cz - (legZ - cz)],
        [ring.depth * 0.82, legHeight / 2, ring.tube * 0.9]
      );
    }
  }

  // Ein paar stilisierte Felsbrocken ringsum (Schachbrett-Optik kommt aus der
  // Gelaendefaerbung; hier bleiben es bewusst grobe Quader).
  const outcrops: readonly { angle: number; radius: number; height: number; width: number }[] = [
    { angle: 20, radius: 15, height: 4.2, width: 2.6 },
    { angle: 78, radius: 13, height: 2.8, width: 2.1 },
    { angle: 132, radius: 17, height: 5.6, width: 3.1 },
    { angle: 205, radius: 14, height: 3.4, width: 2.4 },
    { angle: 262, radius: 18, height: 6.2, width: 3.4 },
    { angle: 322, radius: 12, height: 2.4, width: 1.9 },
  ];
  outcrops.forEach((rock, index) => {
    const x = cx + Math.cos(rock.angle * DEG) * rock.radius;
    const z = cz + Math.sin(rock.angle * DEG) * rock.radius;
    draft.box(
      `lm-outcrop-${index + 1}`,
      stone,
      'decor',
      [round(x, 1), base + rock.height / 2, round(z, 1)],
      [rock.width, rock.height / 2, rock.width * 0.8],
      0,
      rock.angle
    );
  });

  // --- Krone, Holzbruecke und Rampe ------------------------------------
  // Begehbare Flaeche auf der Ringkrone
  draft.deck(crownTop, {
    minX: cx - 2.8,
    maxX: cx + 2.8,
    minZ: cz - 2.2,
    maxZ: cz + 2.2,
  });

  // Holzbruecke von der Krone zum Plateau (entlang +Z)
  const bridgeStart = 1.2;
  const bridgeEnd = 14;
  const bridgeCenter = (bridgeStart + bridgeEnd) / 2;
  const bridgeHalf = (bridgeEnd - bridgeStart) / 2;
  draft.box(
    'lm-bridge',
    'wood',
    'solid',
    [cx, crownTop - 0.16, round(cz + bridgeCenter, 2)],
    [1.3, 0.16, bridgeHalf]
  );
  draft.deck(crownTop, {
    minX: cx - 1.3,
    maxX: cx + 1.3,
    minZ: cz + bridgeStart,
    maxZ: cz + bridgeEnd,
  });

  for (const side of [-1, 1] as const) {
    draft.box(
      `lm-bridge-rail-${side}`,
      'wood',
      'decor',
      [cx + side * 1.34, crownTop + 0.55, round(cz + bridgeCenter, 2)],
      [0.12, 0.55, bridgeHalf]
    );
  }

  // Zwei Brueckenpfeiler aus Holz, damit die Bruecke nicht schwebt
  for (const distance of [6, 11]) {
    draft.box(
      `lm-bridge-pillar-${distance}`,
      'wood',
      'decor',
      [cx, base + (crownTop - base) / 2, round(cz + distance, 2)],
      [0.28, (crownTop - base) / 2, 0.28]
    );
  }

  // Begehbare Rampe vom Plateau zur Bruecke (rund 37 Grad)
  const rampStartZ = cz + 36;
  draft.ramp(
    'lm-ramp',
    'wood',
    { x: cx, y: base, z: round(rampStartZ, 2) },
    { x: cx, y: round(crownTop, 2), z: round(cz + bridgeEnd, 2) },
    3.4
  );

  // --- Truhe und Waffe --------------------------------------------------
  const chestId = 'chest-rock-arch-crown';
  draft.chest(chestId, cx, round(crownTop, 2), cz, 0, 'golden', 'Felsbogen: Krone');
  draft.loot(cx, round(crownTop, 2), round(cz + 9, 2), 'sniper', 'Felsbogen: Holzbruecke');

  draft.landmark('rock-arch', cx, cz, 24, 'Felsbogen');

  return {
    id: 'rock-arch',
    label: 'Felsbogen',
    x: cx,
    z: cz,
    y: base,
    radius: 24,
    crownY: round(crownTop, 2),
    chestId,
    lakeX: round(lakeCenter.x, 1),
    lakeZ: round(lakeCenter.z, 1),
  };
}
