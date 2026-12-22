/**
 * TreehouseMaterials - die Werkstoffe des Baumhaus-Dorfs.
 *
 * Bewusst eigene Materialien statt der Welt-Texturen: das Dorf soll wie in
 * der Vorlage aussehen - warmer brauner Holzbau, dunkles Schraegdach, gruene
 * Krone ueber dem Dach, ein blau schimmerndes Bullauge. Die Karten der Welt
 * (Beton, Stahl, normales Bauholz) wuerden das Dorf wie eine Festung wirken
 * lassen.
 *
 * Ein Satz Materialien gilt fuer alle Baumhaeuser und alle Bruecken; die
 * Builder verschmelzen ihre Teile je Material zu einer Geometrie, deshalb
 * bleiben es rund zehn Draw-Calls fuer das ganze Dorf.
 */

import * as THREE from 'three';

export class TreehouseMaterials {
  /** Rinde des dicken Stamms */
  public readonly bark: THREE.MeshStandardMaterial;
  /** Warmes Kabinenholz (die Hauptfarbe der Vorlage) */
  public readonly wood: THREE.MeshStandardMaterial;
  /** Etwas hellerer Ton fuer den Verandaboden */
  public readonly woodWarm: THREE.MeshStandardMaterial;
  /** Dunkleres Holz fuer Boden, Gelander und Balken */
  public readonly woodDark: THREE.MeshStandardMaterial;
  /** Fachwerk, Tuerrahmen, Dachfirst */
  public readonly frame: THREE.MeshStandardMaterial;
  /** Schraegdach */
  public readonly roof: THREE.MeshStandardMaterial;
  /** Baumkrone ueber dem Dach */
  public readonly leaf: THREE.MeshStandardMaterial;
  /** Hellere Kronenpartie (Sonnenlicht von oben) */
  public readonly leafLight: THREE.MeshStandardMaterial;
  /** Seilgelander der Haengebruecken */
  public readonly rope: THREE.MeshStandardMaterial;
  /** Beschlaege, Naegel, Ringe */
  public readonly metal: THREE.MeshStandardMaterial;
  /** Blau schimmerndes Bullauge */
  public readonly glass: THREE.MeshStandardMaterial;
  /** Kleine blaue Fenster */
  public readonly pane: THREE.MeshStandardMaterial;

  private readonly all: THREE.MeshStandardMaterial[];

  constructor() {
    this.bark = new THREE.MeshStandardMaterial({
      color: 0x5a3d2a,
      roughness: 0.95,
      metalness: 0.02,
      flatShading: true,
    });
    this.wood = new THREE.MeshStandardMaterial({
      color: 0xb96a35,
      roughness: 0.72,
      metalness: 0.03,
    });
    this.woodWarm = new THREE.MeshStandardMaterial({
      color: 0xc97a41,
      roughness: 0.7,
      metalness: 0.03,
    });
    this.woodDark = new THREE.MeshStandardMaterial({
      color: 0x8f4d26,
      roughness: 0.78,
      metalness: 0.03,
    });
    this.frame = new THREE.MeshStandardMaterial({
      color: 0x6b3d1e,
      roughness: 0.8,
      metalness: 0.04,
    });
    this.roof = new THREE.MeshStandardMaterial({
      color: 0x7a3c19,
      roughness: 0.68,
      metalness: 0.05,
      flatShading: true,
    });
    this.leaf = new THREE.MeshStandardMaterial({
      color: 0x3f7a3c,
      roughness: 0.88,
      metalness: 0,
      flatShading: true,
    });
    this.leafLight = new THREE.MeshStandardMaterial({
      color: 0x549340,
      roughness: 0.86,
      metalness: 0,
      flatShading: true,
    });
    this.rope = new THREE.MeshStandardMaterial({
      color: 0xb99a6b,
      roughness: 0.95,
      metalness: 0,
    });
    this.metal = new THREE.MeshStandardMaterial({
      color: 0x9fa9b5,
      roughness: 0.45,
      metalness: 0.8,
    });
    this.glass = new THREE.MeshStandardMaterial({
      // Sattes Blau statt Weiss: die Vorlage zeigt ein tiefblaues Bullauge,
      // kein Leuchtfeuer. Zu viel Emissive brennt im Tonemapping aus.
      color: 0x1d4ed8,
      emissive: new THREE.Color(0x1e40af),
      emissiveIntensity: 0.85,
      roughness: 0.18,
      metalness: 0.25,
    });
    this.pane = new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: new THREE.Color(0x1d4ed8),
      emissiveIntensity: 0.6,
      roughness: 0.25,
      metalness: 0.2,
    });

    this.all = [
      this.bark,
      this.wood,
      this.woodWarm,
      this.woodDark,
      this.frame,
      this.roof,
      this.leaf,
      this.leafLight,
      this.rope,
      this.metal,
      this.glass,
      this.pane,
    ];
  }

  public dispose(): void {
    for (const material of this.all) material.dispose();
  }
}
