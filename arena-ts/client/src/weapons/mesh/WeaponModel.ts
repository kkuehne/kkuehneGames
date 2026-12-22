import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';
import { WeaponMaterials } from './WeaponMaterials.ts';
import { TextureFactory } from '../../graphics/TextureFactory.ts';

/**
 * WeaponModel - Modell-Typ und Muendungsfeuer.
 *
 * Aus WeaponMeshFactory ausgelagert (reines Refactoring): Blitz-Geometrie und
 * die Farb-/Helligkeitswerte fuer das Licht an der Muendung.
 */

export interface WeaponModel {
  readonly root: THREE.Group;
  /** Laufmuendung in lokalen Koordinaten des Modells */
  readonly muzzle: THREE.Object3D;
  /** 3D-Muendungsfeuer (nur beim Schuss sichtbar) */
  readonly flash: THREE.Group;
  readonly flashScale: number;
  /** Drehbares Laufbuendel (Minigun) */
  readonly spin: THREE.Object3D | null;
  /** Material der Laeufe, glueht mit der Hitze */
  readonly heat: THREE.MeshStandardMaterial | null;
  /** Zurueckgleitender Schlitten (Pistole) */
  readonly slide: THREE.Object3D | null;
  /** Ruheposition des Schlittens auf der Z-Achse */
  readonly slideRestZ: number;
  readonly slideTravel: number;
  /** Repetier-Vorderschaft (Schrotflinte) */
  readonly pump: THREE.Object3D | null;
  readonly pumpRestZ: number;
  readonly pumpTravel: number;
  /** Kammerstengel (Sniper) */
  readonly bolt: THREE.Object3D | null;
  readonly boltRestZ: number;
  readonly boltTravel: number;
  /** Sprengkopf in der Muendung (Raketenwerfer) */
  readonly warhead: THREE.Object3D | null;
  /** Bewegliches Magazin (Nachlade-Animation), im Modell mit Namen markiert */
  readonly magazine?: THREE.Object3D | null;
  /** Wie weit das Magazin beim Nachladen herausfaehrt (Meter) */
  readonly magazineTravel?: number;
  /** Leuchtkern (Blaster) */
  readonly core: THREE.MeshStandardMaterial | null;
  /**
   * Haengender Patronengurt (Maschinengewehr).
   *
   * `pivot` ist die Gurtzufuehrung am Gehaeuse: dreht sie, pendelt der ganze
   * Gurt. `links` sind die einzelnen Glieder von der Zufuehrung (Index 0) bis
   * zum freien Ende - der Animator blendet sie beim Feuern von hinten aus.
   */
  readonly belt?: { readonly pivot: THREE.Object3D; readonly links: THREE.Object3D[] } | null;
  /** Ladehebel, schnappt bei jedem Schuss zurueck */
  readonly charge?: THREE.Object3D | null;
  /** Ruheposition des Ladehebels auf der Z-Achse */
  readonly chargeRestZ?: number;
  /** Wie weit der Ladehebel zurueckfaehrt (Meter, positiv = zum Schuetzen) */
  readonly chargeTravel?: number;
  /** Zielfernrohr-Linse: schimmert leicht (Emissive/Glanz werden animiert) */
  readonly lens?: THREE.MeshStandardMaterial | null;
  /** Auswurfklappe in lokalen Koordinaten (Huelsen fliegen nach rechts) */
  readonly ejectPort?: THREE.Object3D | null;
  /** Innenlauf, der bei Dauerfeuer glueht (Maschinengewehr) */
  readonly heatBarrel?: THREE.MeshStandardMaterial | null;
  /** Dauerhaft brennende Pilotflamme an der Duese (Flammenwerfer) */
  readonly pilotFlame?: THREE.Object3D | null;
  /** Gerippter Gasschlauch - schwingt beim Laufen mit */
  readonly hose?: THREE.Object3D | null;
  /** Orange Gasflasche am Schlauchende (wird beim Nachladen getauscht) */
  readonly bottle?: THREE.Object3D | null;
}

/** Muendungsfeuer: zwei Kegel plus Kern, additiv und ohne Tiefenschreiben. */
export function buildFlash(materials: WeaponMaterials, color: number, scale: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'muzzleFlash';
  // Die Farbe steht am Knoten, nicht am (geteilten) Material: der Waffen-Batch
  // setzt sie als Instanzfarbe, damit jede Waffe ihren eigenen Blitz behaelt.
  group.userData.flashColor = color;

  const outer = new THREE.Mesh(
    new THREE.ConeGeometry(0.075, 0.34, 8, 1, true),
    materials.flash
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.z = -0.13;
  group.add(outer);

  const inner = new THREE.Mesh(
    new THREE.ConeGeometry(0.038, 0.2, 8, 1, true),
    materials.flash
  );
  inner.rotation.x = -Math.PI / 2;
  inner.position.z = -0.08;
  group.add(inner);

  const core = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), materials.flash);
  group.add(core);

  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.018, 6, 14), materials.flash);
  group.add(halo);

  group.traverse((child) => {
    child.castShadow = false;
    child.receiveShadow = false;
    child.renderOrder = 4;
  });

  group.scale.setScalar(scale);
  group.visible = false;
  return group;
}

/**
 * Sternfoermiges Muendungsfeuer des Maschinengewehrs.
 *
 * Sieben Strahlen quer zur Schussrichtung, ein Hauptstrahl nach vorn, ein
 * gluehender Kern und zwei seitliche Gasblitze aus der Muendungsbremse.
 * `WeaponAttachment.onShot()` dreht die Gruppe bei jedem Schuss zufaellig um
 * die Schussachse - dadurch sieht keine Salve wie die andere aus.
 */
export function buildLmgFlash(materials: WeaponMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'muzzleFlash';
  group.userData.flashColor = 0xffc46e;

  const core = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), materials.flash);
  group.add(core);

  // Stern: Strahlen in der Ebene quer zum Lauf
  const rays = 7;
  for (let index = 0; index < rays; index += 1) {
    const angle = (index / rays) * Math.PI * 2;
    const ray = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.18, 5), materials.flash);
    ray.position.set(Math.cos(angle) * 0.11, Math.sin(angle) * 0.11, 0);
    // Kegel zeigt +Y; um Z gedreht zeigt die Spitze nach aussen
    ray.rotation.z = angle - Math.PI / 2;
    group.add(ray);
  }

  // Hauptstrahl nach vorn (-Z)
  const forward = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.34, 6), materials.flash);
  forward.rotation.x = -Math.PI / 2;
  forward.position.set(0, 0, -0.17);
  group.add(forward);

  // Gasblitze aus den Seiten der Muendungsbremse
  for (const side of [-1, 1] as const) {
    const jet = new THREE.Mesh(new THREE.ConeGeometry(0.019, 0.15, 5), materials.flash);
    jet.rotation.z = side * (Math.PI / 2) + side * 0.15;
    jet.position.set(side * 0.1, 0.005, 0.05);
    group.add(jet);
  }

  group.traverse((child) => {
    child.castShadow = false;
    child.receiveShadow = false;
    child.renderOrder = 4;
  });

  group.visible = false;
  return group;
}

/** Farbe des Muendungsfeuers je Waffe (auch fuer den Lichtblitz). */
export function muzzleFlashColor(weaponId: WeaponId): number {
  switch (weaponId) {
    case 'blaster':
      return 0x8be9ff;
    case 'lmg':
      // MG: gelb-weisser Blitz, etwas ruhiger als die Minigun
      return 0xffd27a;
    case 'flamethrower':
      // blau-orange Pilotflamme
      return 0xffa04a;
    case 'sniper':
      return 0xd8e9ff;
    case 'minigun':
      return 0xffb257;
    case 'rocket':
      return 0xff9a3c;
    case 'shotgun':
    case 'pistol':
    default:
      return 0xffd9a0;
  }
}

/** Farbe, die `buildFlash`/`buildLmgFlash` am Blitzknoten hinterlegt haben. */
export function flashColorOf(model: WeaponModel): number {
  const value = model.flash.userData.flashColor;
  return typeof value === 'number' ? value : 0xfff0c8;
}

/** Staerke des Lichtblitzes je Waffe. */
export function muzzleLightPeak(weaponId: WeaponId): number {
  switch (weaponId) {
    case 'rocket':
      return 34;
    case 'shotgun':
      return 26;
    case 'lmg':
      return 20;
    case 'flamethrower':
      // dauerhaftes Feuer: kleiner Spitzenwert, dafuer hohe Frequenz
      return 9;
    case 'sniper':
      return 24;
    case 'minigun':
      return 17;
    case 'blaster':
      return 19;
    case 'pistol':
    default:
      return 14;
  }
}

// --- Die einzelnen Waffen ------------------------------------------------

/**
 * Spitzhacke - einfache Taktik-Klinge mit Holzgriff und Stahlkopf.
 * Sie hat keine Mechanik zum Repetieren, aber einen Muzzle-Knoten, damit
 * Muendungslicht/Effekte nicht mit Sonderfaellen umgehen muessen.
 */
