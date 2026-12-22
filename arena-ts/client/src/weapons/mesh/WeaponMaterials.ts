import * as THREE from 'three';

import { TextureFactory } from '../../graphics/TextureFactory.ts';

/**
 * WeaponMaterials - die PBR-Materialien der Waffenmodelle.
 *
 * Zwei Gruppen:
 *
 * - **Geteilt** (`steel`, `gunmetal`, `polymer`, `rubber`, `wood`, `brass`,
 *   `flash`): Oberflaechen, die bei jeder Waffe gleich aussehen. Sie werden
 *   **einmal** gebaut und von allen Traegern benutzt - sonst haette jeder
 *   Spieler einen eigenen Satz und ein Waffen-Batch koennte sie nicht
 *   zusammenfassen.
 * - **Je Traeger** (`accent`, `lens`, `core`, `heat`, `barrelGlow`, `warhead`):
 *   die Akzentfarbe gehoert dem Spieler, und die anderen werden animiert
 *   (Linsenschimmer, Glut des Laufs, verbrauchter Sprengkopf). Ein geteiltes
 *   Material wuerde hier alle Waffen gleichzeitig aufgluehen lassen.
 *
 * `dispose()` gibt deshalb nur die traeger-eigenen Materialien frei.
 */


import {
  perforationTexture,
  weaponEnvironment,
} from './WeaponMaterialMaps.ts';

export { perforationTexture, weaponEnvironment } from './WeaponMaterialMaps.ts';

// --- Geteilte Materialien ------------------------------------------------

/** Die Oberflaechen, die alle Waffen gemeinsam nutzen (und batchen). */
export interface SharedWeaponMaterials {
  steel: THREE.MeshStandardMaterial;
  gunmetal: THREE.MeshStandardMaterial;
  polymer: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  flash: THREE.MeshBasicMaterial;
}

let sharedSet: SharedWeaponMaterials | null = null;

/**
 * Einmal bauen, alle Traeger teilen.
 *
 * `flash` ist bewusst weiss: die Farbe des Muendungsfeuers je Waffe kommt als
 * Instanzfarbe aus dem Waffen-Batch (additiv gemischt bleibt die Reihenfolge
 * egal).
 */
export function sharedWeaponMaterials(): SharedWeaponMaterials {
  if (sharedSet) return sharedSet;

  const env = weaponEnvironment();
  const steelMaps = TextureFactory.weaponMaps('steel');
  const darkSteelMaps = TextureFactory.weaponMaps('darkSteel');
  const polymerMaps = TextureFactory.weaponMaps('polymer');

  const steel = new THREE.MeshStandardMaterial({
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

  const gunmetal = new THREE.MeshStandardMaterial({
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

  const polymer = new THREE.MeshStandardMaterial({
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

  const rubber = new THREE.MeshStandardMaterial({
    color: 0x121418,
    metalness: 0.05,
    roughness: 0.95,
    roughnessMap: polymerMaps.roughnessMap,
    bumpMap: polymerMaps.bumpMap,
    bumpScale: polymerMaps.bumpScale,
    map: polymerMaps.map,
  });

  const wood = new THREE.MeshStandardMaterial({
    color: 0x8a5a2b,
    metalness: 0.05,
    roughness: 0.82,
    envMap: env,
    envMapIntensity: 0.3,
  });

  const brass = new THREE.MeshStandardMaterial({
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

  const flash = new THREE.MeshBasicMaterial({
    color: 0xfff0c8,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  // Namen fuer Messungen (`pnpm test:meshcount`) und den Blick in den Debugger
  for (const [name, material] of Object.entries({
    steel,
    gunmetal,
    polymer,
    rubber,
    wood,
    brass,
    flash,
  })) {
    material.name = `weapon-${name}`;
  }

  sharedSet = { steel, gunmetal, polymer, rubber, wood, brass, flash };
  return sharedSet;
}

/** PBR-Materialsatz einer Waffe (die traeger-eigenen Teile davon). */
export class WeaponMaterials {
  /** Geteilt: gebuersteter Waffenstahl */
  public readonly steel: THREE.MeshStandardMaterial;
  /** Geteilt: dunkles Gunmetal fuer Laeufe und Innenteile */
  public readonly gunmetal: THREE.MeshStandardMaterial;
  /** Geteilt: mattes Taktik-Polymer (Griff, Schaft, Handschutz) */
  public readonly polymer: THREE.MeshStandardMaterial;
  /** Geteilt: gummierte Auflagen (Kolbenkappe, Griff-Panels) */
  public readonly rubber: THREE.MeshStandardMaterial;
  /** Geteilt: braunes Holz (Zweibein des MGs, Griffschalen) */
  public readonly wood: THREE.MeshStandardMaterial;
  /** Geteilt: gold-kupfernes Patronenmetall (MG-Gurt) */
  public readonly brass: THREE.MeshStandardMaterial;
  /** Geteilt: Muendungsfeuer (additiv, Farbe je Instanz im Batch) */
  public readonly flash: THREE.MeshBasicMaterial;

  /** Je Traeger: Spielerfarbe (Akzente, Ringe, Visierkorpus) */
  public readonly accent: THREE.MeshStandardMaterial;
  /** Je Traeger: Zielfernrohr-Linse, blaeulich schimmernd (animiert) */
  public readonly lens: THREE.MeshStandardMaterial;
  /** Je Traeger: Leuchtkern des Blasters (animiert) */
  public readonly core: THREE.MeshStandardMaterial;
  /** Je Traeger: Minigun-Laeufe gluehen mit der Hitze (animiert) */
  public readonly heat: THREE.MeshStandardMaterial;
  /** Je Traeger: Innenlauf des MGs, glueht bei Dauerfeuer (animiert) */
  public readonly barrelGlow: THREE.MeshStandardMaterial;
  /** Je Traeger: roter Sprengkopf der Rakete (wird ausgeblendet) */
  public readonly warhead: THREE.MeshStandardMaterial;
  /** Je Traeger: Industrie-Lack der orangen Gasflasche */
  public readonly gasPaint: THREE.MeshStandardMaterial;
  /** Je Traeger: gerippter Gummischlauch (eigene BumpMap) */
  public readonly hose: THREE.MeshStandardMaterial;
  /** Je Traeger: blaues Visierglas (dezentes Emissive) */
  public readonly visor: THREE.MeshStandardMaterial;
  /** Je Traeger: hitze-angelaufene Duese */
  public readonly nozzle: THREE.MeshStandardMaterial;
  /** Je Traeger: Pilotflamme (additiv, flackert) */
  public readonly flame: THREE.MeshBasicMaterial;

  /** Nur die traeger-eigenen Materialien (die geteilten bleiben leben). */
  public readonly all: THREE.Material[];

  public constructor(color: number) {
    const shared = sharedWeaponMaterials();
    this.steel = shared.steel;
    this.gunmetal = shared.gunmetal;
    this.polymer = shared.polymer;
    this.rubber = shared.rubber;
    this.wood = shared.wood;
    this.brass = shared.brass;
    this.flash = shared.flash;

    const env = weaponEnvironment();
    const polymerMaps = TextureFactory.weaponMaps('polymer');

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

    // --- Flammenwerfer --------------------------------------------------
    // Orange Industrie-Lack: die Rauheitskarte traegt den Lackglanz, die
    // Huegel-Karte die Kratzer. Metallness bleibt mittig - Farbe auf Metall.
    const paintMaps = TextureFactory.weaponMaps('paint');
    const ribbedMaps = TextureFactory.weaponMaps('ribbed');

    this.gasPaint = new THREE.MeshStandardMaterial({
      color: 0xe2701e,
      metalness: 0.55,
      roughness: 0.72,
      map: paintMaps.map,
      roughnessMap: paintMaps.roughnessMap,
      bumpMap: paintMaps.bumpMap,
      bumpScale: paintMaps.bumpScale,
      envMap: env,
      envMapIntensity: 0.75,
    });

    this.hose = new THREE.MeshStandardMaterial({
      color: 0x191b1f,
      metalness: 0.04,
      roughness: 0.94,
      map: ribbedMaps.map,
      roughnessMap: ribbedMaps.roughnessMap,
      bumpMap: ribbedMaps.bumpMap,
      bumpScale: ribbedMaps.bumpScale,
      envMap: env,
      envMapIntensity: 0.18,
    });

    this.visor = new THREE.MeshStandardMaterial({
      color: 0x0a2540,
      metalness: 0.92,
      roughness: 0.08,
      emissive: 0x2f9dff,
      emissiveIntensity: 0.38,
      envMap: env,
      envMapIntensity: 1.35,
    });

    this.nozzle = new THREE.MeshStandardMaterial({
      // Anlauffarbe: dunkles Braun mit warmem Schimmer an der Spitze
      color: 0x4a3228,
      metalness: 0.9,
      roughness: 0.38,
      emissive: 0x6b2400,
      emissiveIntensity: 0.3,
      envMap: env,
      envMapIntensity: 0.9,
    });

    this.flame = new THREE.MeshBasicMaterial({
      color: 0xffa64a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.all = [
      this.accent,
      this.lens,
      this.core,
      this.heat,
      this.barrelGlow,
      this.warhead,
      this.gasPaint,
      this.hose,
      this.visor,
      this.nozzle,
      this.flame,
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
