import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { TextureFactory } from '../graphics/TextureFactory.ts';
import { mergeSiblingMeshes } from '../graphics/MeshMerge.ts';


import { buildMinigun, buildRocket } from './mesh/LauncherMeshBuilder.ts';
import { buildFlamethrower } from './mesh/FlamethrowerMeshBuilder.ts';
import { buildLmg } from './mesh/LmgMeshBuilder.ts';
import { buildBlaster, buildPickaxe, buildPistol, buildShotgun } from './mesh/SidearmMeshBuilder.ts';
import { buildSniper } from './mesh/SniperMeshBuilder.ts';
import type { WeaponMaterials } from './mesh/WeaponMaterials.ts';
import type { WeaponModel } from './mesh/WeaponModel.ts';

export { WeaponMaterials } from './mesh/WeaponMaterials.ts';
export { muzzleFlashColor, muzzleLightPeak, type WeaponModel } from './mesh/WeaponModel.ts';

/**
 * WeaponMeshFactory - Einstiegspunkt fuer die Waffenmodelle.
 *
 * Die Geometrie steckt in weapons/mesh/ (ein Builder je Waffengruppe); hier
 * wird nur noch nach Waffe ausgewaehlt.
 */

export function createWeaponModel(weaponId: WeaponId, materials: WeaponMaterials): WeaponModel {
  const model = buildWeapon(weaponId, materials);

  // Magazin wird ueber den Namen gesucht - so muss jeder Bauplan nur das
  // bewegliche Teil markieren, nicht die Animationsdaten mitpflegen.
  const magazine = model.root.getObjectByName('magazine') ?? null;
  const travel: Record<string, number> = { pistol: 0.14, sniper: 0.17, flamethrower: 0.23 };

  const complete: WeaponModel = {
    ...model,
    magazine,
    magazineTravel: magazine ? (travel[weaponId] ?? 0.14) : 0,
  };

  // Statische Teile je Material verschmelzen: eine Waffe bestand aus bis zu
  // 45 Meshes, die sich nicht gegeneinander bewegen. Verschmolzen wird nur
  // innerhalb eines Knotens; alles, was die Animation anfasst (Schlitten,
  // Magazin, Kammer, Leuchtkern, Muendungsfeuer ...), bleibt ein eigenes Mesh.
  mergeSiblingMeshes(complete.root, [
    complete.muzzle,
    complete.flash,
    complete.spin,
    complete.slide,
    complete.pump,
    complete.bolt,
    complete.warhead,
    complete.magazine,
    complete.ejectPort,
    complete.charge,
    complete.belt?.pivot,
    ...(complete.belt?.links ?? []),
    complete.hose,
    complete.pilotFlame,
  ]);

  return complete;
}


function buildWeapon(weaponId: WeaponId, materials: WeaponMaterials): WeaponModel {
  switch (weaponId) {
    case 'pickaxe':
      return buildPickaxe(materials);
    case 'shotgun':
      return buildShotgun(materials);
    case 'blaster':
      return buildBlaster(materials);
    case 'lmg':
      return buildLmg(materials);
    case 'flamethrower':
      return buildFlamethrower(materials);
    case 'sniper':
      return buildSniper(materials);
    case 'minigun':
      return buildMinigun(materials);
    case 'rocket':
      return buildRocket(materials);
    case 'pistol':
    default:
      return buildPistol(materials);
  }
}

