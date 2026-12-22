import * as THREE from 'three';

import { TextureFactory } from '../../graphics/TextureFactory.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * WeaponMaterials - die geteilten PBR-Materialien aller Waffen.
 *
 * Aus WeaponMeshFactory ausgelagert (reines Refactoring): einmal gebaut,
 * von jedem Builder wiederverwendet.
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
export function perforationTexture(): THREE.Texture {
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
export function weaponEnvironment(): THREE.Texture {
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

