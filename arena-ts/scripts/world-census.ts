#!/usr/bin/env node
/**
 * Welt-Inventur: wie viele Objekte der Generator aus einem Seed baut.
 *
 * Das ist die Grundlage jeder Draw-Call-Rechnung: die offene Welt entsteht aus
 * *einer* Liste (`map.boxes`, `map.props`, `map.decks`) plus der Vegetation und
 * den Sprungpads. Wer wissen will, wie viele Draw-Calls eine Karte kostet,
 * zaehlt hier mit:
 *
 * - Bauwerks-Boxen werden je Material verschmolzen (`map/WorldStructures.ts`)
 * - Requisiten laufen als `InstancedMesh` (`map/WorldProps.ts`)
 * - Pflanzen laufen als `InstancedMesh` (`graphics/FoliageBuilder.ts`)
 *
 * Aufruf: pnpm census:world
 */
import { generateOpenWorld } from '../shared/world/WorldGenerator';
import { generateFoliage } from '../shared/terrain/FoliageGenerator';

const world = generateOpenWorld(12345);
const map = world.map;

const byRole: Record<string, number> = {};
const bySurface: Record<string, number> = {};
for (const box of map.boxes) {
  byRole[box.role] = (byRole[box.role] ?? 0) + 1;
  bySurface[box.surface] = (bySurface[box.surface] ?? 0) + 1;
}

const props: Record<string, number> = {};
for (const prop of map.props) props[prop.kind] = (props[prop.kind] ?? 0) + 1;

const foliage = generateFoliage(map, world.terrain);
const foliageByKind: Record<string, number> = {};
for (const item of foliage) foliageByKind[item.kind] = (foliageByKind[item.kind] ?? 0) + 1;

console.log('Bauwerks-Boxen:', map.boxes.length, byRole);
console.log('                 je Material:', bySurface);
console.log('Requisiten:', map.props.length, props);
console.log('Pflanzen:', foliage.length, foliageByKind);
console.log('Sprungpads:', world.jumpPads.length);
console.log('Graszonen:', world.tallGrass.zones.length);
console.log('Truhen:', map.chests.length, '| Landmarken:', map.landmarks.length);
console.log('Decks:', map.decks?.length ?? 0);
