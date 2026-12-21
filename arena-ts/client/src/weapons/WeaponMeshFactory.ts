import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import { TextureFactory } from '../graphics/TextureFactory.ts';

/**
 * WeaponMeshFactory - baut die 3D-Modelle der Waffen aus Einzelteilen.
 *
 * Kein externes Asset: alle Teile sind Three.js-Primitive (Kegel, Zylinder,
 * Quader, Tori). Die Modelle bestehen aus echten Baugruppen (Griff, Abzug,
 * Magazin, Schienen, Laeufe), damit die Animationen spaeter nur einzelne
 * Knoten bewegen muessen.
 *
 * Jede Waffe bekommt einen `muzzle`-Knoten an der Laufmuendung; dort sitzt das
 * Muendungsfeuer, und die Weltposition dient dem Lichtblitz.
 */

// --- Materialien ---------------------------------------------------------

let environment: THREE.Texture | null = null;
let perforation: THREE.Texture | null = null;

/**
 * Lochmuster fuer die Kuehlmanschetten der Minigun.
 *
 * AlphaMap: weisse Flaeche mit dunklen Loechern. Ueber die Zylinder-UVs
 * wiederholt ergibt das die typische gelochte Manschette - ohne Bilddatei.
 */
function perforationTexture(): THREE.Texture {
  if (perforation) return perforation;

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 32;

  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 64, 32);

    context.fillStyle = '#000000';
    for (let row = 0; row < 3; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        const x = 8 + column * 16 + (row % 2) * 8;
        const y = 5 + row * 11;
        context.beginPath();
        context.arc(x, y, 3.1, 0, Math.PI * 2);
        context.fill();
      }
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 1);
  perforation = texture;
  return texture;
}

/**
 * Kleine prozedurale Umgebungskarte.
 *
 * Ohne envMap spiegeln Metalle (metalness 0.85) fast nichts und wirken
 * schwarz. Die Karte ist ein Verlauf mit drei hellen Flecken - genug, damit
 * Stahl glaenzend und "gebuerstet" aussieht. Keine Bilddatei noetig.
 */
function weaponEnvironment(): THREE.Texture {
  if (environment) return environment;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;

  const context = canvas.getContext('2d');
  if (context) {
    // Himmel oben hell, Horizont warm, Boden dunkel: Metalle brauchen einen
    // klaren Verlauf, sonst spiegeln sie nur eine graue Flaeche und wirken
    // matt - auch mit feinen Schleiflinien.
    const gradient = context.createLinearGradient(0, 0, 0, 128);
    gradient.addColorStop(0, '#bcd9f7');
    gradient.addColorStop(0.34, '#9fb8d4');
    gradient.addColorStop(0.5, '#d8cdb8');
    gradient.addColorStop(0.62, '#5a6474');
    gradient.addColorStop(1, '#12161e');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 128);

    const blobs: Array<[number, number, string]> = [
      // Sonne: harter, heller Kern - das ist der Glanzpunkt auf dem Stahl
      [66, 26, '#fffdf4'],
      [196, 44, '#bfe6ff'],
      [128, 86, '#ffe6c8'],
      [24, 60, '#8fc4ef'],
    ];
    for (const [x, y, color] of blobs) {
      const spot = context.createRadialGradient(x, y, 1, x, y, 34);
      spot.addColorStop(0, color);
      spot.addColorStop(0.35, color);
      spot.addColorStop(1, 'rgba(0,0,0,0)');
      context.fillStyle = spot;
      context.fillRect(x - 34, y - 34, 68, 68);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  environment = texture;
  return texture;
}

/** PBR-Materialsatz einer Waffe (pro Traeger, damit die Farbe passt). */
export class WeaponMaterials {
  /** Gebuersteter Waffenstahl */
  public readonly steel: THREE.MeshStandardMaterial;
  /** Dunkles Gunmetal fuer Laeufe und Innenteile */
  public readonly gunmetal: THREE.MeshStandardMaterial;
  /** Mattes Taktik-Polymer (Griff, Schaft, Handschutz) */
  public readonly polymer: THREE.MeshStandardMaterial;
  /** Gummierte Auflagen (Kolbenkappe, Griff-Panels) */
  public readonly rubber: THREE.MeshStandardMaterial;
  /** Spielerfarbe (Akzente, Ringe, Visierkorpus) */
  public readonly accent: THREE.MeshStandardMaterial;
  /** Zielfernrohr-Linse, blaeulich schimmernd */
  public readonly lens: THREE.MeshStandardMaterial;
  /** Leuchtkern des Blasters */
  public readonly core: THREE.MeshStandardMaterial;
  /** Minigun-Laeufe: gluehen mit der Hitze */
  public readonly heat: THREE.MeshStandardMaterial;
  /**
   * Innenlauf des MGs: dunkelrot-orange Gluehen bei Dauerfeuer.
   * Kalt sieht das Material aus wie Gunmetal - erst die Emissive-Stufe macht
   * es sichtbar (siehe WeaponAnimator).
   */
  public readonly barrelGlow: THREE.MeshStandardMaterial;
  /** Roter Sprengkopf der Rakete */
  public readonly warhead: THREE.MeshStandardMaterial;
  /** Braunes Holz (Zweibein des MGs, Griffschalen) */
  public readonly wood: THREE.MeshStandardMaterial;
  /** Gold-kupfernes Patronenmetall (MG-Gurt) */
  public readonly brass: THREE.MeshStandardMaterial;
  /** Muendungsfeuer (additiv, ohne Tiefenschreiben) */
  public readonly flash: THREE.MeshBasicMaterial;

  public readonly all: THREE.Material[];

  constructor(color: number) {
    const env = weaponEnvironment();
    // Feine, geteilte PBR-Karten: Schleiflinien fuer Metall, Koernung fuer
    // Polymer. Die Materialien bleiben je Traeger eigen (Farbe), die Texturen
    // nicht - sonst haette jeder Spieler seine eigene 512er-Karte.
    const steelMaps = TextureFactory.weaponMaps('steel');
    const darkSteelMaps = TextureFactory.weaponMaps('darkSteel');
    const polymerMaps = TextureFactory.weaponMaps('polymer');

    this.steel = new THREE.MeshStandardMaterial({
      color: 0xa9b4c4,
      metalness: 0.85,
      // Rauheit kommt aus der Karte (Mittelwert ~0.36), der Faktor hier
      // skaliert sie auf den gewuenschten Glanz.
      roughness: 0.78,
      roughnessMap: steelMaps.roughnessMap,
      bumpMap: steelMaps.bumpMap,
      bumpScale: steelMaps.bumpScale,
      map: steelMaps.map,
      envMap: env,
      envMapIntensity: 1.0,
    });

    this.gunmetal = new THREE.MeshStandardMaterial({
      // eine Spur heller als frueher: auf pechschwarzem Metall sieht man
      // weder Schleiflinien noch Rauheitsflecken
      color: 0x2c333f,
      metalness: 0.82,
      roughness: 0.95,
      // dunkler, feiner gebuersteter Stahl: eigene Karte mit mehr Struktur
      roughnessMap: darkSteelMaps.roughnessMap,
      bumpMap: darkSteelMaps.bumpMap,
      bumpScale: darkSteelMaps.bumpScale,
      map: darkSteelMaps.map,
      envMap: env,
      envMapIntensity: 1.0,
    });

    this.polymer = new THREE.MeshStandardMaterial({
      color: 0x242932,
      metalness: 0.1,
      roughness: 0.92,
      roughnessMap: polymerMaps.roughnessMap,
      bumpMap: polymerMaps.bumpMap,
      bumpScale: polymerMaps.bumpScale,
      map: polymerMaps.map,
      envMap: env,
      envMapIntensity: 0.35,
    });

    this.rubber = new THREE.MeshStandardMaterial({
      color: 0x121418,
      metalness: 0.05,
      roughness: 0.95,
      roughnessMap: polymerMaps.roughnessMap,
      bumpMap: polymerMaps.bumpMap,
      bumpScale: polymerMaps.bumpScale,
      map: polymerMaps.map,
    });

    this.accent = new THREE.MeshStandardMaterial({
      color,
      metalness: 0.4,
      roughness: 0.45,
      emissive: color,
      emissiveIntensity: 0.16,
      envMap: env,
      envMapIntensity: 0.6,
    });

    this.lens = new THREE.MeshStandardMaterial({
      color: 0x0b2b3d,
      metalness: 0.95,
      roughness: 0.06,
      emissive: 0x5ec8ff,
      emissiveIntensity: 1.1,
      envMap: env,
      envMapIntensity: 1.3,
    });

    this.core = new THREE.MeshStandardMaterial({
      color: 0x0a1a24,
      metalness: 0.3,
      roughness: 0.3,
      emissive: 0x9be8ff,
      emissiveIntensity: 1.4,
      envMap: env,
      envMapIntensity: 0.7,
    });

    this.heat = new THREE.MeshStandardMaterial({
      color: 0x3b414b,
      metalness: 0.9,
      roughness: 0.32,
      emissive: 0xff3300,
      emissiveIntensity: 0,
      envMap: env,
      envMapIntensity: 0.9,
      side: THREE.DoubleSide,
      // gelochte Kuehlmanschette: Loecher werden ausgestanzt
      alphaMap: perforationTexture(),
      alphaTest: 0.45,
    });

    this.barrelGlow = new THREE.MeshStandardMaterial({
      // kalt wie Gunmetal ...
      color: 0x2c333f,
      metalness: 0.82,
      roughness: 0.42,
      // ... und heiss ueber die Emissive-Stufe (Animator faehrt sie hoch)
      emissive: 0xff3a00,
      emissiveIntensity: 0,
      envMap: env,
      envMapIntensity: 1.0,
    });

    this.warhead = new THREE.MeshStandardMaterial({
      color: 0xd8453a,
      metalness: 0.35,
      roughness: 0.5,
      // leichte Eigenhelligkeit: im dunklen Rohr sonst kaum als Rot zu erkennen
      emissive: 0x4a0a06,
      emissiveIntensity: 0.6,
      envMap: env,
      envMapIntensity: 0.5,
    });

    this.wood = new THREE.MeshStandardMaterial({
      color: 0x8a5a2b,
      metalness: 0.05,
      roughness: 0.82,
      envMap: env,
      envMapIntensity: 0.3,
    });

    this.brass = new THREE.MeshStandardMaterial({
      color: 0xd9a441,
      // Messing: harter Glanz, feine Schleifspuren vom Ziehen der Huelsen
      metalness: 0.92,
      roughness: 0.18,
      roughnessMap: steelMaps.roughnessMap,
      bumpMap: steelMaps.bumpMap,
      bumpScale: steelMaps.bumpScale * 0.6,
      map: steelMaps.map,
      emissive: 0x3a1e00,
      emissiveIntensity: 0.25,
      envMap: env,
      envMapIntensity: 1.1,
    });

    this.flash = new THREE.MeshBasicMaterial({
      color: 0xfff0c8,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.all = [
      this.steel,
      this.gunmetal,
      this.polymer,
      this.rubber,
      this.accent,
      this.lens,
      this.core,
      this.heat,
      this.barrelGlow,
      this.warhead,
      this.wood,
      this.brass,
      this.flash,
    ];
  }

  public setColor(color: number): void {
    this.accent.color.setHex(color);
    this.accent.emissive.setHex(color);
  }

  public dispose(): void {
    for (const material of this.all) material.dispose();
  }
}

// --- Geometrie-Helfer ----------------------------------------------------

function box(width: number, height: number, depth: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.castShadow = true;
  return mesh;
}

/**
 * Quader mit weichen Kanten.
 *
 * `radius` ist der Kantenradius; er muss kleiner als die halbe kleinste
 * Kante sein, sonst frisst die Rundung das Bauteil. Das Licht bricht sich auf
 * der Rundung - genau das laesst ein Gehaeuse wie gefraesten Stahl aussehen
 * statt wie einen Karton.
 */
function roundedBox(
  width: number,
  height: number,
  depth: number,
  radius: number,
  material: THREE.Material,
  segments = 3
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new RoundedBoxGeometry(width, height, depth, segments, radius),
    material
  );
  mesh.castShadow = true;
  return mesh;
}

/**
 * Geschwungene Schulterstuetze.
 *
 * Das Profil wird als 2D-Kurve gezeichnet (x = laengs, y = hoch), in die
 * Breite extrudiert und mit einem Bevel versehen - Wangenauflage, Ruecken und
 * Unterseite laufen dadurch in weichen Kurven statt in Geraden.
 */
function curvedStock(materials: WeaponMaterials): THREE.Mesh {
  const shape = new THREE.Shape();
  const x0 = 0.3;

  shape.moveTo(x0, 0.055);
  shape.quadraticCurveTo(x0 + 0.13, 0.088, x0 + 0.24, 0.058); // Wangenauflage
  shape.quadraticCurveTo(x0 + 0.31, 0.038, x0 + 0.305, -0.03); // Ruecken
  shape.quadraticCurveTo(x0 + 0.298, -0.088, x0 + 0.235, -0.092); // Kolben unten
  shape.quadraticCurveTo(x0 + 0.11, -0.128, x0 + 0.015, -0.072); // Unterseite
  shape.quadraticCurveTo(x0 - 0.012, -0.012, x0, 0.055);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 14,
  });

  // Extrusion laeuft in +Z; gedreht liegt die Dicke in X und das Profil in Z/Y.
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(0.05, 0, 0);

  const mesh = new THREE.Mesh(geometry, materials.polymer);
  mesh.castShadow = true;
  return mesh;
}

function cylinder(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  material: THREE.Material,
  segments = 10,
  openEnded = false
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, openEnded),
    material
  );
  mesh.castShadow = true;
  // Laengsachse der Zylinder ist Y; Waffen laufen entlang -Z
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}

function torus(
  radius: number,
  tube: number,
  material: THREE.Material,
  segments = 18
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, segments), material);
  mesh.castShadow = true;
  return mesh;
}

function sphere(radius: number, material: THREE.Material, segments = 10): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, segments, segments), material);
  mesh.castShadow = true;
  return mesh;
}

/**
 * Abzugsbuegel als U aus drei Stegen.
 *
 * Ein Torus war im Bild kaum zu erkennen (zu duenn, Bogen teilweise verdeckt);
 * drei Quader lesen sich als Buegel und sind aus jeder Richtung sichtbar.
 */
function triggerGuard(material: THREE.Material, radius = 0.05, height = 0.06): THREE.Group {
  const group = new THREE.Group();

  const front = box(0.012, height, 0.012, material);
  front.position.set(0, -height / 2, -radius);
  group.add(front);

  const bottom = box(0.012, 0.012, radius * 2, material);
  bottom.position.set(0, -height, 0);
  group.add(bottom);

  const rear = box(0.012, height * 0.8, 0.012, material);
  rear.position.set(0, -height * 0.4, radius);
  group.add(rear);

  return group;
}

/**
 * Fasst mehrere Quader zu **einer** Geometrie zusammen.
 *
 * Schrauben, Luftungsschlitze und Schienenzaehne bestehen aus vielen kleinen
 * Quadern. Einzeln waeren das schnell dreissig Draw-Calls pro Waffe - gemergt
 * bleibt es einer.
 */
function mergedBoxes(
  parts: THREE.BufferGeometry[],
  material: THREE.Material
): THREE.Mesh | null {
  if (parts.length === 0) return null;

  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!merged) return null;

  const mesh = new THREE.Mesh(merged, material);
  mesh.castShadow = true;
  return mesh;
}

/** Quader als Geometrie an einer Stelle (fuer `mergedBoxes`). */
function boxPart(
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  geometry.translate(x, y, z);
  return geometry;
}

/**
 * Picatinny-Schiene: Grundplatte, Seitenlippen und fein gerippte Zaehne.
 *
 * Die Rippen quer auf jeder Zahnoberkante sind der Unterschied zwischen
 * "Kamm" und "Schiene" - sie brechen das Licht in kleine Streifen.
 */
function rail(
  parent: THREE.Object3D,
  material: THREE.Material,
  y: number,
  zStart: number,
  count: number,
  width = 0.05,
  step = 0.026
): void {
  const parts: THREE.BufferGeometry[] = [];
  const center = zStart + ((count - 1) * step) / 2;
  const length = count * step;

  // Grundplatte unter den Zaehnen
  parts.push(boxPart(width, 0.012, length, 0, y - 0.008, center));

  // Seitenlippen (die Schiene hat einen Kragen)
  for (const side of [-1, 1] as const) {
    parts.push(boxPart(0.008, 0.015, length, side * (width / 2 + 0.004), y - 0.003, center));
  }

  for (let index = 0; index < count; index += 1) {
    const z = zStart + index * step;
    parts.push(boxPart(width, 0.014, 0.013, 0, y, z));

    // feine Rippen auf der Zahnoberkante
    for (const offset of [-width * 0.27, width * 0.27]) {
      parts.push(boxPart(0.006, 0.005, step * 0.55, offset, y + 0.009, z));
    }
  }

  const mesh = mergedBoxes(parts, material);
  if (mesh) parent.add(mesh);
}

/**
 * Schraubenkopf mit Schlitz an einer Gehaeuseseite.
 *
 * `axis` sagt, aus welcher Richtung der Kopf schaut; der Schlitz liegt leicht
 * ausserhalb der Flaeche, damit er nicht im Kopf verschwindet.
 */
function screwHead(
  parent: THREE.Object3D,
  materials: WeaponMaterials,
  x: number,
  y: number,
  z: number,
  axis: 'x' | 'y' | 'z' = 'x'
): void {
  const parts: THREE.BufferGeometry[] = [];

  const head = new THREE.CylinderGeometry(0.011, 0.011, 0.008, 8);
  if (axis === 'x') head.rotateZ(Math.PI / 2);
  else if (axis === 'z') head.rotateX(Math.PI / 2);
  head.translate(x, y, z);
  parts.push(head);

  const mesh = mergedBoxes(parts, materials.steel);
  if (mesh) parent.add(mesh);

  // Schlitz: kurzer dunkler Steg auf dem Kopf
  const sign = axis === 'x' ? Math.sign(x) || 1 : 1;
  const slotParts: THREE.BufferGeometry[] = [];
  if (axis === 'x') {
    slotParts.push(boxPart(0.003, 0.013, 0.003, x + sign * 0.004, y, z));
  } else if (axis === 'y') {
    slotParts.push(boxPart(0.013, 0.003, 0.003, x, y + 0.005, z));
  } else {
    slotParts.push(boxPart(0.013, 0.003, 0.003, x, y, z + 0.004));
  }

  const slot = mergedBoxes(slotParts, materials.gunmetal);
  if (slot) parent.add(slot);
}

/**
 * Lueftungsschlitze im Laufmantel: eingelassene dunkle Schlitze mit
 * angedeuteter Metallkante.
 */
function ventSlots(
  parent: THREE.Object3D,
  materials: WeaponMaterials,
  x: number,
  y: number,
  z: number,
  count = 3,
  step = 0.06
): void {
  const slots: THREE.BufferGeometry[] = [];
  const lips: THREE.BufferGeometry[] = [];
  const side = Math.sign(x) || 1;

  for (let index = 0; index < count; index += 1) {
    const slotZ = z - index * step;
    slots.push(boxPart(0.013, 0.016, 0.04, x, y, slotZ));
    lips.push(boxPart(0.015, 0.004, 0.045, x, y + 0.012, slotZ));
  }

  // Der Schlitz selbst ist dunkler als das Gehaeuse (Gummi), die Lippe ist Stahl
  const slotMesh = mergedBoxes(slots, materials.rubber);
  if (slotMesh) parent.add(slotMesh);
  const lipMesh = mergedBoxes(lips, materials.steel);
  if (lipMesh) lipMesh.position.x = side * 0.001;
  if (lipMesh) parent.add(lipMesh);
}
/** Hohle Laufmuendung: Aussenring plus dunkler Innenkreis. */
function hollowMuzzle(
  parent: THREE.Object3D,
  materials: WeaponMaterials,
  z: number,
  radius: number,
  y = 0
): void {
  const ring = cylinder(radius, radius, 0.04, materials.steel, 14);
  ring.position.set(0, y, z);
  parent.add(ring);

  const bore = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.62, 14), materials.gunmetal);
  bore.position.set(0, y, z - 0.021);
  bore.rotation.y = Math.PI;
  parent.add(bore);
}

// --- Modell-Schnittstelle ------------------------------------------------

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
}

/** Muendungsfeuer: zwei Kegel plus Kern, additiv und ohne Tiefenschreiben. */
function buildFlash(materials: WeaponMaterials, color: number, scale: number): THREE.Group {
  materials.flash.color.setHex(color);

  const group = new THREE.Group();
  group.name = 'muzzleFlash';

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
function buildLmgFlash(materials: WeaponMaterials): THREE.Group {
  materials.flash.color.setHex(0xffc46e);

  const group = new THREE.Group();
  group.name = 'muzzleFlash';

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

/** Staerke des Lichtblitzes je Waffe. */
export function muzzleLightPeak(weaponId: WeaponId): number {
  switch (weaponId) {
    case 'rocket':
      return 34;
    case 'shotgun':
      return 26;
    case 'lmg':
      return 20;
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
function buildPickaxe(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.034, 0.92, 8), materials.polymer);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.set(0, -0.02, -0.34);
  root.add(shaft);

  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.24, 8), materials.rubber);
  grip.rotation.x = Math.PI / 2;
  grip.position.set(0, -0.02, -0.02);
  root.add(grip);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.13), materials.steel);
  head.position.set(0, 0.16, -0.78);
  root.add(head);

  const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.24, 5), materials.steel);
  spike.rotation.z = -Math.PI / 2;
  spike.position.set(0.32, 0.16, -0.78);
  root.add(spike);

  const band = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 5, 10), materials.accent);
  band.rotation.y = Math.PI / 2;
  band.position.set(0, 0.16, -0.78);
  root.add(band);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.16, -0.9);
  root.add(muzzle);

  const flash = new THREE.Group();
  flash.visible = false;
  root.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 0,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
  };
}

function buildPistol(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(1.25);

  // Rahmen und Staubdeckelschiene
  const frame = box(0.095, 0.07, 0.3, materials.polymer);
  frame.position.set(0, -0.02, -0.03);
  root.add(frame);

  const underRail = box(0.062, 0.026, 0.16, materials.polymer);
  underRail.position.set(0, -0.062, -0.12);
  root.add(underRail);
  rail(root, materials.gunmetal, -0.08, -0.06, 4, 0.06, 0.026);

  // Schrauben im Rahmen (Feldseite, rechts und links)
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.0485, -0.02, 0.06);
    screwHead(root, materials, side * 0.0485, -0.02, -0.1);
  }

  // Griff, geneigt, mit gummierten Seitenflaechen
  const grip = box(0.085, 0.2, 0.115, materials.polymer);
  grip.position.set(0, -0.135, 0.045);
  grip.rotation.x = -0.26;
  root.add(grip);

  for (const side of [-1, 1]) {
    const panel = box(0.006, 0.14, 0.08, materials.rubber);
    panel.position.set(side * 0.046, -0.135, 0.045);
    panel.rotation.x = -0.26;
    root.add(panel);
  }

  // Magazin im Griff: faehrt beim Nachladen heraus
  const magazine = new THREE.Group();
  magazine.name = 'magazine';
  magazine.position.set(0, -0.24, 0.078);
  magazine.rotation.x = -0.26;
  root.add(magazine);

  const magBody = box(0.07, 0.12, 0.095, materials.gunmetal);
  magBody.position.set(0, 0.07, 0);
  magazine.add(magBody);

  const magBase = box(0.1, 0.024, 0.125, materials.rubber);
  magazine.add(magBase);

  // Beavertail: verhindert, dass der Schlitten in die Hand schneidet
  const beavertail = box(0.05, 0.022, 0.08, materials.polymer);
  beavertail.position.set(0, -0.004, 0.14);
  beavertail.rotation.x = 0.22;
  root.add(beavertail);

  // Abzug und Buegel
  const guard = triggerGuard(materials.steel, 0.05);
  guard.position.set(0, -0.045, -0.015);
  root.add(guard);

  const trigger = box(0.012, 0.05, 0.018, materials.steel);
  trigger.position.set(0, -0.065, -0.012);
  trigger.rotation.x = 0.25;
  root.add(trigger);

  // Schlitten als bewegliche Baugruppe (Kimme, Korn, Lauf sitzen darin)
  const slide = new THREE.Group();
  slide.name = 'slide';
  slide.position.set(0, 0.045, -0.09);
  root.add(slide);

  const slideBody = box(0.105, 0.072, 0.42, materials.steel);
  slide.add(slideBody);

  for (let index = 0; index < 5; index += 1) {
    for (const side of [-1, 1]) {
      const serration = box(0.005, 0.05, 0.012, materials.gunmetal);
      serration.position.set(side * 0.053, 0, 0.1 + index * 0.021);
      slide.add(serration);
    }
  }

  const ejectionPort = box(0.006, 0.032, 0.09, materials.gunmetal);
  ejectionPort.position.set(0.053, 0.006, -0.05);
  slide.add(ejectionPort);

  const frontSight = box(0.012, 0.02, 0.02, materials.gunmetal);
  frontSight.position.set(0, 0.046, -0.19);
  slide.add(frontSight);

  for (const side of [-1, 1]) {
    const rearSight = box(0.02, 0.022, 0.014, materials.gunmetal);
    rearSight.position.set(side * 0.033, 0.046, 0.17);
    slide.add(rearSight);
  }

  const barrel = cylinder(0.024, 0.024, 0.12, materials.gunmetal, 12);
  barrel.position.set(0, 0, -0.245);
  slide.add(barrel);

  hollowMuzzle(slide, materials, -0.305, 0.03);

  // Muendungspunkt fuer Feuer und Licht
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.045, -0.36);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('pistol'), 0.85);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 0.85,
    spin: null,
    heat: null,
    slide,
    slideRestZ: slide.position.z,
    slideTravel: 0.07,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
  };
}

function buildShotgun(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(1.1);

  const receiver = box(0.15, 0.135, 0.36, materials.steel);
  receiver.position.set(0, 0, 0.05);
  root.add(receiver);
  rail(root, materials.gunmetal, 0.077, -0.05, 6, 0.05, 0.024);

  // Gehaeuse-Schrauben an den Seiten
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.076, 0.03, 0.16);
    screwHead(root, materials, side * 0.076, 0.03, 0.035);
  }

  // Lauf mit Magazinrohr darunter
  const barrel = cylinder(0.048, 0.05, 0.9, materials.steel, 14);
  barrel.position.set(0, 0.05, -0.56);
  root.add(barrel);

  const magTube = cylinder(0.028, 0.028, 0.72, materials.gunmetal, 12);
  magTube.position.set(0, -0.02, -0.5);
  root.add(magTube);

  const tubeCap = cylinder(0.034, 0.034, 0.04, materials.steel, 12);
  tubeCap.position.set(0, -0.02, -0.86);
  root.add(tubeCap);

  hollowMuzzle(root, materials, -1.0, 0.055, 0.05);

  // Repetier-Vorderschaft (beweglich)
  const pump = new THREE.Group();
  pump.name = 'pump';
  pump.position.set(0, -0.02, -0.44);
  root.add(pump);

  const pumpBody = box(0.135, 0.098, 0.26, materials.polymer);
  pump.add(pumpBody);

  for (let index = 0; index < 5; index += 1) {
    const rib = box(0.148, 0.014, 0.016, materials.polymer);
    rib.position.set(0, 0, -0.085 + index * 0.043);
    pump.add(rib);
  }

  // Schaft, Wangenauflage, Kolbenkappe
  const stock = box(0.115, 0.135, 0.36, materials.polymer);
  stock.position.set(0, -0.045, 0.42);
  stock.rotation.x = 0.07;
  root.add(stock);

  const comb = box(0.09, 0.04, 0.2, materials.polymer);
  comb.position.set(0, 0.04, 0.44);
  root.add(comb);

  const buttPad = box(0.118, 0.142, 0.03, materials.rubber);
  buttPad.position.set(0, -0.052, 0.605);
  root.add(buttPad);

  const grip = box(0.08, 0.2, 0.11, materials.polymer);
  grip.position.set(0, -0.14, 0.2);
  grip.rotation.x = -0.3;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.048);
  guard.position.set(0, -0.058, 0.19);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.08, 0.195);
  trigger.rotation.x = 0.25;
  root.add(trigger);

  const bead = sphere(0.013, materials.accent);
  bead.position.set(0, 0.115, -0.9);
  root.add(bead);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.05, -1.04);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('shotgun'), 1.45);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.45,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump,
    pumpRestZ: pump.position.z,
    pumpTravel: 0.13,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
  };
}

function buildBlaster(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();

  const stock = box(0.14, 0.13, 0.38, materials.polymer);
  stock.position.set(0, -0.005, 0.06);
  root.add(stock);

  const railTop = box(0.06, 0.02, 0.2, materials.gunmetal);
  railTop.position.set(0, 0.075, -0.02);
  root.add(railTop);

  const barrel = cylinder(0.042, 0.055, 1.05, materials.steel, 14);
  barrel.position.set(0, 0.02, -0.66);
  root.add(barrel);

  // Kuehlrippen auf dem Rohr
  for (let index = 0; index < 4; index += 1) {
    const fin = torus(0.055, 0.008, materials.gunmetal, 14);
    fin.position.set(0, 0.02, -0.36 - index * 0.11);
    root.add(fin);
  }

  const emitterHousing = cylinder(0.062, 0.05, 0.12, materials.gunmetal, 14);
  emitterHousing.position.set(0, 0.02, -1.1);
  root.add(emitterHousing);

  const emitter = sphere(0.058, materials.core, 14);
  emitter.position.set(0, 0.02, -1.17);
  emitter.castShadow = false;
  root.add(emitter);

  const grip = box(0.09, 0.24, 0.12, materials.polymer);
  grip.position.set(0, -0.16, 0.09);
  grip.rotation.x = -0.2;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.045);
  guard.position.set(0, -0.06, 0.05);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.082, 0.055);
  trigger.rotation.x = 0.22;
  root.add(trigger);

  const canister = cylinder(0.035, 0.035, 0.16, materials.accent, 12);
  canister.position.set(0.1, -0.02, 0.04);
  root.add(canister);

  // Lueftungsschlitze am Gehaeuse, Schrauben an der Seite
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.071, 0.035, 0.17);
  }
  // Schlitze nur links: rechts sitzt der Kanister
  ventSlots(root, materials, -0.071, -0.01, 0.0, 3, 0.075);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, -1.22);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('blaster'), 1.0);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.0,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: materials.core,
  };
}

function buildSniper(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.78);
  root.position.z = -0.22;

  const body = box(0.13, 0.15, 0.58, materials.gunmetal);
  body.position.set(0, 0, 0.08);
  root.add(body);
  rail(root, materials.steel, 0.085, -0.14, 9, 0.05, 0.026);

  // Gehaeuse-Schrauben seitlich
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.066, 0.02, 0.24);
    screwHead(root, materials, side * 0.066, 0.02, 0.0);
  }

  const barrel = cylinder(0.031, 0.034, 1.5, materials.steel, 14);
  barrel.position.set(0, 0.02, -1.02);
  root.add(barrel);

  // Muendungsbremse mit Schlitzen
  const brake = cylinder(0.052, 0.052, 0.18, materials.gunmetal, 14);
  brake.position.set(0, 0.02, -1.78);
  root.add(brake);

  for (let index = 0; index < 3; index += 1) {
    const slot = box(0.115, 0.016, 0.03, materials.gunmetal);
    slot.position.set(0, 0.02, -1.73 - index * 0.045);
    root.add(slot);
  }

  hollowMuzzle(root, materials, -1.885, 0.055, 0.02);

  // Zielfernrohr: Rohr, Ringe, Montagen, Linse
  const scopeTube = cylinder(0.052, 0.052, 0.42, materials.gunmetal, 16);
  scopeTube.position.set(0, 0.19, -0.04);
  root.add(scopeTube);

  for (const z of [-0.16, 0.08]) {
    const ring = torus(0.056, 0.009, materials.steel, 16);
    ring.position.set(0, 0.19, z);
    root.add(ring);

    const mount = box(0.032, 0.062, 0.05, materials.steel);
    mount.position.set(0, 0.142, z);
    root.add(mount);
  }

  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.046, 18), materials.lens);
  lens.position.set(0, 0.19, -0.256);
  lens.rotation.y = Math.PI;
  lens.castShadow = false;
  root.add(lens);

  const reticleCap = new THREE.Mesh(new THREE.CircleGeometry(0.04, 14), materials.rubber);
  reticleCap.position.set(0, 0.19, 0.172);
  root.add(reticleCap);

  // Schaft mit Wangenauflage
  const stock = box(0.1, 0.12, 0.4, materials.polymer);
  stock.position.set(0, -0.03, 0.5);
  root.add(stock);

  const cheek = box(0.088, 0.048, 0.24, materials.polymer);
  cheek.position.set(0, 0.04, 0.38);
  root.add(cheek);

  const buttPad = box(0.104, 0.126, 0.028, materials.rubber);
  buttPad.position.set(0, -0.03, 0.706);
  root.add(buttPad);

  const grip = box(0.085, 0.22, 0.115, materials.polymer);
  grip.position.set(0, -0.15, 0.2);
  grip.rotation.x = -0.2;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.048);
  guard.position.set(0, -0.068, 0.16);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.082, 0.165);
  trigger.rotation.x = 0.22;
  root.add(trigger);

  const magazine = box(0.07, 0.13, 0.1, materials.gunmetal);
  magazine.name = 'magazine';
  magazine.position.set(0, -0.12, 0.02);
  root.add(magazine);

  // Kammerstengel (beweglich)
  const bolt = new THREE.Group();
  bolt.name = 'bolt';
  bolt.position.set(0.085, 0.03, 0.14);
  root.add(bolt);

  const handle = cylinder(0.012, 0.012, 0.11, materials.steel, 8);
  handle.rotation.set(0, 0, Math.PI / 2);
  handle.position.set(0.055, 0, 0);
  bolt.add(handle);

  const knob = sphere(0.022, materials.steel, 10);
  knob.position.set(0.11, 0, 0);
  bolt.add(knob);

  // Zweibein
  for (const side of [-1, 1]) {
    const leg = cylinder(0.008, 0.008, 0.3, materials.gunmetal, 6);
    leg.rotation.set(0, 0, side * 0.5);
    leg.position.set(side * 0.07, -0.1, -1.0);
    root.add(leg);

    const foot = sphere(0.014, materials.rubber, 8);
    foot.position.set(side * 0.145, -0.24, -1.0);
    root.add(foot);
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, -1.93);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('sniper'), 1.15);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.15,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt,
    boltRestZ: bolt.position.z,
    boltTravel: 0.075,
    warhead: null,
    core: null,
  };
}

function buildMinigun(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.68);
  root.position.z = -0.22;

  const receiver = box(0.24, 0.22, 0.42, materials.steel);
  receiver.position.set(0, 0, 0.16);
  root.add(receiver);

  // Verstaerkungen und Schiene auf dem Gehaeuse
  const receiverRail = box(0.06, 0.022, 0.3, materials.gunmetal);
  receiverRail.position.set(0, 0.12, 0.16);
  root.add(receiverRail);
  rail(root, materials.gunmetal, 0.135, 0.05, 8, 0.058, 0.028);

  for (const side of [-1, 1]) {
    const panel = box(0.012, 0.12, 0.24, materials.gunmetal);
    panel.position.set(side * 0.124, -0.01, 0.18);
    root.add(panel);
  }

  // Schrauben auf den Seitenblechen
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.131, 0.02, 0.24);
    screwHead(root, materials, side * 0.131, -0.04, 0.1);
  }

  // Munitionskasten mit Gurt
  const ammoBox = box(0.16, 0.2, 0.3, materials.polymer);
  ammoBox.position.set(0.23, -0.05, 0.1);
  root.add(ammoBox);

  for (let index = 0; index < 3; index += 1) {
    const link = box(0.06, 0.014, 0.03, materials.gunmetal);
    link.position.set(0.16, 0.03 - index * 0.03, 0.16);
    root.add(link);
  }

  // Laufbuendel mit Kuehlmanschetten
  const rotor = new THREE.Group();
  rotor.position.set(0, 0, -0.62);
  root.add(rotor);

  const hub = cylinder(0.055, 0.055, 0.86, materials.gunmetal, 12);
  rotor.add(hub);

  for (let index = 0; index < 6; index += 1) {
    const angle = (index / 6) * Math.PI * 2;
    const x = Math.cos(angle) * 0.085;
    const y = Math.sin(angle) * 0.085;

    const barrel = cylinder(0.026, 0.026, 1.05, materials.gunmetal, 8);
    barrel.position.set(x, y, 0);
    rotor.add(barrel);

    // gelochte Manschetten: offene Roehren, die mit der Hitze gluehen
    for (const z of [-0.23, 0.23]) {
      const sleeve = cylinder(0.042, 0.042, 0.14, materials.heat, 10, true);
      sleeve.position.set(x, y, z);
      rotor.add(sleeve);
    }
  }

  for (const z of [-0.42, -0.02, 0.3]) {
    const clamp = torus(0.1, 0.012, materials.steel, 18);
    clamp.position.set(0, 0, z);
    rotor.add(clamp);
  }

  const facePlate = cylinder(0.11, 0.11, 0.03, materials.gunmetal, 18);
  facePlate.position.set(0, 0, -0.55);
  rotor.add(facePlate);

  const frontHousing = cylinder(0.13, 0.13, 0.12, materials.steel, 18);
  frontHousing.position.set(0, 0, -0.28);
  root.add(frontHousing);

  const accentRing = torus(0.13, 0.012, materials.accent, 20);
  accentRing.position.set(0, 0, -0.22);
  root.add(accentRing);

  const grip = box(0.085, 0.22, 0.12, materials.polymer);
  grip.position.set(0, -0.2, 0.32);
  grip.rotation.x = -0.15;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.045);
  guard.position.set(0, -0.11, 0.3);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.115, 0.305);
  trigger.rotation.x = 0.2;
  root.add(trigger);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0, -1.18);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('minigun'), 1.1);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.1,
    spin: rotor,
    heat: materials.heat,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
  };
}

/**
 * Maschinengewehr (LMG) - nach der Skizze.
 *
 * Merkmale, die das Modell tragen:
 *
 * - **schweres, dunkelgraues Gehaeuse** mit Deckel, Schiene und Seitenblechen
 * - **gestufter Lauf**: drei Absaetze werden nach vorne duenner
 * - **braunes V-Zweibein** unter dem Lauf (Holz, zwei Beine nach aussen)
 * - **sichtbarer Patronengurt**: gold-kupferne Patronen steigen aus dem
 *   Gurtkasten an der rechten Seite ins Gehaeuse
 * - **aufgesetztes Visier/Zielfernrohr** auf der Deckelschiene
 */
function buildLmg(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.74);
  root.position.z = -0.2;

  // --- Gehaeuse ----------------------------------------------------------
  // Gerundete Kanten (Radius 25 mm): das Licht laeuft ueber die Rundung, statt
  // an einer harten Kante zu brechen.
  const receiver = roundedBox(0.2, 0.2, 0.66, 0.025, materials.gunmetal, 4);
  receiver.position.set(0, 0, 0.08);
  root.add(receiver);

  const cover = roundedBox(0.17, 0.06, 0.5, 0.025, materials.polymer, 3);
  cover.position.set(0, 0.125, 0.06);
  root.add(cover);
  rail(root, materials.gunmetal, 0.163, -0.08, 9, 0.05, 0.03);

  for (const side of [-1, 1]) {
    const panel = box(0.012, 0.13, 0.34, materials.polymer);
    panel.position.set(side * 0.104, -0.01, 0.12);
    root.add(panel);
  }

  // --- Runder Kuehlmantel um den Lauf ------------------------------------
  // Offenes Rohr: man sieht den Lauf darin, die dunklen Ringe unterbrechen die
  // Flaeche und lesen sich als Lueftungsschlitze.
  const shroud = cylinder(0.088, 0.082, 0.36, materials.gunmetal, 20, true);
  shroud.position.set(0, 0.004, -0.36);
  root.add(shroud);

  const shroudRear = torus(0.086, 0.009, materials.steel, 20);
  shroudRear.position.set(0, 0.004, -0.185);
  root.add(shroudRear);

  const shroudFront = torus(0.083, 0.009, materials.steel, 20);
  shroudFront.position.set(0, 0.004, -0.538);
  root.add(shroudFront);

  for (let index = 0; index < 5; index += 1) {
    const ring = torus(0.089, 0.0075, materials.rubber, 20);
    ring.position.set(0, 0.004, -0.235 - index * 0.062);
    root.add(ring);
  }

  // --- Gestufter Lauf ----------------------------------------------------
  const barrelSteps: Array<[number, number, number]> = [
    [0.052, 0.18, -0.54],
    [0.042, 0.18, -0.7],
    [0.032, 0.16, -0.85],
  ];
  for (const [radius, length, z] of barrelSteps) {
    // Innenlauf in gluehfähigem Material: kalt wie Gunmetal, heiss dunkelrot
    const step = cylinder(radius, radius, length, materials.barrelGlow, 12);
    step.position.set(0, 0, z);
    root.add(step);
  }

  // Ring am Kuehlmantel in Spielerfarbe
  const barrelRing = torus(0.09, 0.011, materials.accent, 20);
  barrelRing.position.set(0, 0.004, -0.56);
  root.add(barrelRing);

  // --- Braunes V-Zweibein unter dem Lauf ---------------------------------
  const bipodMount = box(0.07, 0.06, 0.07, materials.gunmetal);
  bipodMount.position.set(0, -0.085, -0.5);
  root.add(bipodMount);

  for (const side of [-1, 1] as const) {
    const leg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.017, 0.36, 6),
      materials.wood
    );
    leg.castShadow = true;
    // Fuss weiter aussen als die Aufhaengung -> V von vorne gesehen
    leg.position.set(side * 0.06, -0.21, -0.5);
    leg.rotation.z = side * 0.5;
    root.add(leg);

    const foot = sphere(0.02, materials.rubber, 6);
    foot.position.set(side * 0.145, -0.36, -0.5);
    root.add(foot);
  }

  // --- Patronengurt: 15 Glieder, frei haengend ---------------------------
  // Kein Kasten mehr: der Gurt kommt direkt aus der Zufuehrung an der rechten
  // Gehaeuseseite und haengt in einem Bogen nach unten. Die Glieder sind
  // einzeln adressierbar, damit der Animator sie beim Feuern von hinten
  // ausblenden kann (der Gurt wird kuerzer).
  const feedTray = box(0.055, 0.08, 0.15, materials.gunmetal);
  feedTray.position.set(0.092, 0.025, 0.0);
  root.add(feedTray);

  // Schrauben an der Gehaeuseseite (gegenueber der Gurtzufuehrung)
  screwHead(root, materials, -0.101, 0.03, 0.2);
  screwHead(root, materials, -0.101, -0.03, 0.31);

  const feedLid = box(0.06, 0.018, 0.15, materials.gunmetal);
  feedLid.position.set(0.092, 0.072, 0.0);
  root.add(feedLid);

  const beltPivot = new THREE.Object3D();
  beltPivot.position.set(0.104, 0.028, 0.01);
  root.add(beltPivot);

  const BELT_LINKS = 15;
  const beltCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.03, -0.17, 0.045),
    new THREE.Vector3(0.07, -0.35, 0.13),
    new THREE.Vector3(0.108, -0.43, 0.26),
  ]);

  const beltLinks: THREE.Object3D[] = [];
  const linkTangent = new THREE.Vector3();
  const linkDown = new THREE.Vector3(0, -1, 0);
  const linkQuaternion = new THREE.Quaternion();

  for (let index = 0; index < BELT_LINKS; index += 1) {
    const t = index / (BELT_LINKS - 1);
    const link = new THREE.Group();
    link.position.copy(beltCurve.getPointAt(t));
    // Die Kette laeuft entlang der Kurve: lokal zeigt -Y weiter zum Ende.
    beltCurve.getTangentAt(t, linkTangent);
    linkQuaternion.setFromUnitVectors(linkDown, linkTangent.normalize());
    link.quaternion.copy(linkQuaternion);

    // Patrone quer zur Kette (Achse entlang der lokalen Z-Achse)
    const cartridge = cylinder(0.0185, 0.0185, 0.075, materials.brass, 8);
    link.add(cartridge);

    const bullet = new THREE.Mesh(new THREE.ConeGeometry(0.0185, 0.032, 8), materials.brass);
    bullet.rotation.x = -Math.PI / 2;
    bullet.position.z = -0.052;
    link.add(bullet);

    // Gurtglied hinter der Patrone haelt sie in der Kette
    const clamp = box(0.034, 0.034, 0.012, materials.gunmetal);
    clamp.position.z = 0.018;
    link.add(clamp);

    beltPivot.add(link);
    beltLinks.push(link);
  }

  // --- Ladehebel an der rechten Seite ----------------------------------
  const charge = new THREE.Group();
  charge.name = 'chargeHandle';
  charge.position.set(0.106, 0.088, 0.21);
  root.add(charge);

  // Schiene, auf der der Hebel laeuft (macht die Bewegung lesbar)
  const chargeTrack = box(0.016, 0.014, 0.12, materials.polymer);
  chargeTrack.position.set(0.104, 0.088, 0.21);
  root.add(chargeTrack);

  const chargeArm = box(0.05, 0.024, 0.03, materials.steel);
  chargeArm.position.set(0.028, 0, 0);
  charge.add(chargeArm);

  // Runder Griff statt Quader: liest sich als Knauf eines Ladehebels
  const chargeKnob = new THREE.Mesh(
    new THREE.CylinderGeometry(0.027, 0.027, 0.055, 10),
    materials.steel
  );
  chargeKnob.rotation.z = Math.PI / 2;
  chargeKnob.position.set(0.062, 0, 0);
  chargeKnob.castShadow = true;
  charge.add(chargeKnob);

  // Auswurfklappe: von hier fliegen die Huelsen nach rechts hinaus
  const ejectPort = new THREE.Object3D();
  ejectPort.position.set(0.112, 0.066, -0.16);
  root.add(ejectPort);

  const ejectLips = box(0.022, 0.034, 0.13, materials.gunmetal);
  ejectLips.position.set(0.102, 0.064, -0.16);
  root.add(ejectLips);

  // Dunkler Schlitz in der Klappe - liest sich als Oeffnung
  const ejectSlot = box(0.008, 0.018, 0.1, materials.polymer);
  ejectSlot.position.set(0.113, 0.064, -0.16);
  root.add(ejectSlot);

  // --- Zielfernrohr mit Ringen, Tuermen und Linse ------------------------
  for (const z of [-0.1, 0.09]) {
    const mount = box(0.03, 0.075, 0.03, materials.steel);
    mount.position.set(0, 0.145, z);
    root.add(mount);
  }

  // offenes Rohr: die Linsen liegen als Glas in den Enden, sonst deckt der
  // Zylinderdeckel genau die schimmernde Flaeche ab
  const scope = cylinder(0.045, 0.045, 0.24, materials.gunmetal, 12, true);
  scope.position.set(0, 0.2, 0);
  root.add(scope);

  // Zwei Montage-Ringe um das Rohr
  for (const z of [-0.07, 0.075]) {
    const ring = torus(0.05, 0.011, materials.steel, 16);
    ring.position.set(0, 0.2, z);
    root.add(ring);
  }

  const scopeBack = torus(0.045, 0.008, materials.steel, 14);
  scopeBack.position.set(0, 0.2, 0.115);
  root.add(scopeBack);

  // Verstelltuereme: Hoehe oben, Seite rechts
  const elevationTurret = new THREE.Mesh(
    new THREE.CylinderGeometry(0.021, 0.021, 0.032, 10),
    materials.steel
  );
  elevationTurret.position.set(0, 0.252, 0.012);
  root.add(elevationTurret);

  const windageTurret = new THREE.Mesh(
    new THREE.CylinderGeometry(0.019, 0.019, 0.028, 10),
    materials.steel
  );
  windageTurret.rotation.z = Math.PI / 2;
  windageTurret.position.set(0.056, 0.2, 0.012);
  root.add(windageTurret);

  const lensRim = torus(0.037, 0.007, materials.steel, 18);
  lensRim.position.set(0, 0.2, -0.118);
  root.add(lensRim);

  const frontLens = new THREE.Mesh(new THREE.CircleGeometry(0.036, 18), materials.lens);
  frontLens.position.set(0, 0.2, -0.121);
  frontLens.rotation.y = Math.PI;
  root.add(frontLens);

  // Okular: dieselbe schimmernde Glasflaeche von hinten - in der Egoansicht
  // schaut der Spieler genau darauf.
  const rearLens = new THREE.Mesh(new THREE.CircleGeometry(0.031, 18), materials.lens);
  rearLens.position.set(0, 0.2, 0.117);
  root.add(rearLens);

  // --- Griff, Abzug, Kolben ---------------------------------------------
  const grip = roundedBox(0.075, 0.2, 0.11, 0.025, materials.polymer, 3);
  grip.position.set(0, -0.17, 0.3);
  grip.rotation.x = -0.18;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.045);
  guard.position.set(0, -0.1, 0.29);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.15, 0.29);
  trigger.rotation.x = 0.2;
  root.add(trigger);

  const stock = curvedStock(materials);
  root.add(stock);

  const buttPad = roundedBox(0.104, 0.15, 0.028, 0.012, materials.rubber, 2);
  buttPad.position.set(0, -0.012, 0.612);
  buttPad.rotation.x = 0.05;
  root.add(buttPad);

  // --- Abgestufte Muendungsbremse ---------------------------------------
  // Drei Ringe werden nach vorne kleiner, dazwischen liegen die seitlichen
  // Auslassschlitze - von der Seite die typische Stufenform.
  const brakeSteps: Array<[number, number, boolean]> = [
    [0.058, 0.032, false],
    [0.05, 0.026, true],
    [0.056, 0.03, false],
    [0.045, 0.026, true],
    [0.038, 0.022, false],
  ];
  let brakeZ = -0.948;
  for (const [radius, length, bright] of brakeSteps) {
    const step = cylinder(
      radius,
      radius * 1.06,
      length,
      bright ? materials.steel : materials.gunmetal,
      12
    );
    step.position.set(0, 0, brakeZ);
    root.add(step);
    brakeZ -= length * 0.94;
  }

  // Seitliche Auslassschlitze, sichtbar ueber den Ringdurchmesser hinaus
  for (const side of [-1, 1] as const) {
    for (let index = 0; index < 3; index += 1) {
      const slot = box(0.02, 0.03, 0.016, materials.polymer);
      slot.position.set(side * 0.048, 0, -0.958 - index * 0.026);
      root.add(slot);
    }
  }

  // --- Muendung ---------------------------------------------------------
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0, -1.02);
  root.add(muzzle);

  // Sternfoermiges Muendungsfeuer statt eines einfachen Kegels
  const flash = buildLmgFlash(materials);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.15,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
    belt: { pivot: beltPivot, links: beltLinks },
    charge,
    chargeRestZ: 0.16,
    chargeTravel: 0.085,
    lens: materials.lens,
    ejectPort,
    heatBarrel: materials.barrelGlow,
  };
}

function buildRocket(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.72);
  root.position.z = -0.2;

  // offenes Rohr: sonst verschliesst ein Deckel die Muendung und der
  // Sprengkopf waere in der Egoansicht unsichtbar
  const tube = cylinder(0.145, 0.145, 1.0, materials.steel, 18, true);
  tube.position.set(0, 0.02, -0.3);
  root.add(tube);

  const innerTube = cylinder(0.126, 0.126, 0.98, materials.gunmetal, 18, true);
  innerTube.position.set(0, 0.02, -0.3);
  root.add(innerTube);

  const frontRing = torus(0.145, 0.022, materials.accent, 20);
  frontRing.position.set(0, 0.02, -0.79);
  root.add(frontRing);

  const rearRing = torus(0.145, 0.018, materials.steel, 20);
  rearRing.position.set(0, 0.02, 0.18);
  root.add(rearRing);

  const venturi = cylinder(0.12, 0.155, 0.14, materials.gunmetal, 18);
  venturi.position.set(0, 0.02, 0.26);
  root.add(venturi);

  // Schrauben am Rohr und Lueftungsschlitze am Venturi
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.147, 0.02, 0.02);
    ventSlots(root, materials, side * 0.15, 0.02, 0.3, 3, 0.05);
  }

  // Schulterstuetze und Seitenvisier
  const shoulder = box(0.14, 0.2, 0.26, materials.polymer);
  shoulder.position.set(0, -0.06, 0.38);
  shoulder.rotation.x = 0.12;
  root.add(shoulder);

  const pad = box(0.145, 0.2, 0.04, materials.rubber);
  pad.position.set(0, -0.08, 0.52);
  root.add(pad);

  const sightPost = box(0.022, 0.17, 0.05, materials.steel);
  sightPost.position.set(0.15, 0.16, -0.12);
  root.add(sightPost);

  const sightFrame = box(0.055, 0.09, 0.02, materials.gunmetal);
  sightFrame.position.set(0.15, 0.24, -0.12);
  root.add(sightFrame);

  const sightLens = new THREE.Mesh(new THREE.CircleGeometry(0.022, 12), materials.lens);
  // Linse zeigt nach hinten zum Schuetzen - so ist sie auch in der Egoansicht
  // ein leuchtendes Viereck statt eines unsichtbaren Punktes von der Seite.
  sightLens.position.set(0.15, 0.24, -0.109);
  root.add(sightLens);

  const grip = box(0.085, 0.22, 0.12, materials.polymer);
  grip.position.set(0, -0.17, 0.04);
  grip.rotation.x = -0.2;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.045);
  guard.position.set(0, -0.13, 0.0);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.085, 0.005);
  trigger.rotation.x = 0.2;
  root.add(trigger);

  const foregrip = box(0.08, 0.14, 0.09, materials.polymer);
  foregrip.position.set(0, -0.13, -0.5);
  root.add(foregrip);

  // Sprengkopf: sitzt sichtbar in der Muendung, verschwindet beim Schuss
  const warhead = new THREE.Group();
  warhead.name = 'warhead';
  warhead.position.set(0, 0.02, -0.9);
  root.add(warhead);

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.108, 0.32, 14), materials.warhead);
  cone.rotation.x = -Math.PI / 2;
  cone.position.set(0, 0, -0.16);
  cone.castShadow = true;
  warhead.add(cone);

  // Ring statt Scheibe: von hinten bleibt der rote Sprengkopf sichtbar
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.079, 0.014, 8, 16), materials.polymer);
  band.position.set(0, 0, -0.11);
  band.castShadow = true;
  warhead.add(band);

  for (let index = 0; index < 4; index += 1) {
    const fin = box(0.008, 0.055, 0.1, materials.steel);
    fin.position.set(Math.cos((index / 4) * Math.PI * 2) * 0.1, Math.sin((index / 4) * Math.PI * 2) * 0.1, 0.1);
    fin.rotation.z = (index / 4) * Math.PI * 2;
    warhead.add(fin);
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, -1.14);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('rocket'), 1.85);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.85,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead,
    core: null,
  };
}

/** Baut das Modell zu einer Waffe. Unbekannte IDs fallen auf die Pistole zurueck. */
export function createWeaponModel(weaponId: WeaponId, materials: WeaponMaterials): WeaponModel {
  const model = buildWeapon(weaponId, materials);

  // Magazin wird ueber den Namen gesucht - so muss jeder Bauplan nur das
  // bewegliche Teil markieren, nicht die Animationsdaten mitpflegen.
  const magazine = model.root.getObjectByName('magazine') ?? null;
  const travel: Record<string, number> = { pistol: 0.14, sniper: 0.17 };

  return {
    ...model,
    magazine,
    magazineTravel: magazine ? (travel[weaponId] ?? 0.14) : 0,
  };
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
