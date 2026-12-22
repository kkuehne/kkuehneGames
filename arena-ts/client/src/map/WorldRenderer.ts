import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { MAP_HEIGHTS, type ArenaMap, type MapProp } from '@arena/shared/map/MapTemplates';
import type { ArenaSurface } from '@arena/shared/map/ArenaLayout';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import { TextureFactory } from '../graphics/TextureFactory.ts';
import { WorldLights } from './WorldLights.ts';
import { WorldProps } from './WorldProps.ts';
import { WorldStructures } from './WorldStructures.ts';

/** Oben ist oben - eine Konstante statt einer Allokation pro Instanz. */
export const UP = new THREE.Vector3(0, 1, 0);

/**
 * Kantenlaenge der Schattenkarte in Texeln.
 *
 * 2048 x 2048 kostete auf einem Laptop gut 60 MB Speicher und einen teuren
 * Renderdurchgang; 1024 reichen fuer weiche Bauwerksschatten mit
 * `PCFSoftShadowMap` voellig.
 */
export const SHADOW_MAP_SIZE = 1024;

/**
 * WorldRenderer - baut die sichtbare, seed-generierte 120-m-Arena.
 *
 * Die Geometrie kommt ausschliesslich aus der `ArenaMap` des Generators - also
 * aus derselben Liste, aus der Server und Client ihre Rapier-Collider bauen.
 *
 * Zwei Wege, damit die grosse Karte fluessig bleibt:
 *
 * 1. **Instancing.** Wiederkehrende Elemente (Felsen, Baeume, Buesche, Kisten,
 *    Container, Faesser) landen in einem `THREE.InstancedMesh` je Bauart. Aus
 *    ~200 Props werden so sieben Draw-Calls; die GPU zeichnet dieselbe
 *    Geometrie mit vielen Matrizen.
 * 2. **Verschmolzene Bauwerke.** Die statischen Bloecke - allen voran die 24
 *    Ringsteine des grossen Felsbogens, die Bloecke des Plateau-Bogens, die
 *    Tunnelwaende und die Plateau-Sockel - werden je Material mit
 *    `mergeGeometries` zu **einer** Geometrie verschmolzen. Vorher ergab jede
 *    andere Steinmasse einen eigenen Draw-Call (86 Stueck), jetzt sind es
 *    rund eine Handvoll. Die Welt ist statisch - es gibt keinen Grund,
 *    dieselbe Steinsorte getrennt zu zeichnen.
 * 3. **Statische Matrizen.** Nichts in der Welt bewegt sich - `matrixAutoUpdate`
 *    ist aus, `frustumCulled` bleibt an, Schatten werfen nur die grossen
 *    Bauwerke.
 *
 * Boden-UVs laufen in Weltmass (eine Kachel = 2-4 m), damit die prozeduralen
 * Texturen auf einem 16-m-Deck genauso dicht sitzen wie auf einem 0,3-m-Pfosten.
 */
export class WorldRenderer {
  public readonly root = new THREE.Group();
  public readonly structureGroup = new THREE.Group();
  public readonly propGroup = new THREE.Group();
  public readonly lightGroup = new THREE.Group();

  public readonly geometries: THREE.BufferGeometry[] = [];
  public readonly materials: THREE.Material[] = [];
  public readonly instanced: THREE.InstancedMesh[] = [];
  public readonly lights: THREE.PointLight[] = [];

  public map: ArenaMap | null = null;
  /** Sonne - das Schattenfenster wandert mit dem Spieler */
  public sun: THREE.DirectionalLight | null = null;

  constructor(public readonly scene: THREE.Scene,
    /** Richtung zur Sonne (kommt aus dem EnvironmentBuilder) */
    public readonly sunDirection: THREE.Vector3 = new THREE.Vector3(0.5, 0.8, 0.3).normalize(),
    /** Landschaft der Karte - Props setzen auf ihrer Hoehe auf */
    private readonly terrain: TerrainGenerator | null = null
  ) {
    this.root.add(this.structureGroup, this.propGroup, this.lightGroup);
  }

  public get arenaMap(): ArenaMap | null {
    return this.map;
  }

  public build(map: ArenaMap): void {
    this.map = map;

    this.worldLights.buildLights(map);
    this.worldStructures.buildBorder(map);
    this.worldStructures.buildStructures(map);
    this.worldProps.buildProps(map);

    this.scene.add(this.root);
  }

  /** Laesst die Tunnellampen flackern (winzig, aber die Halle lebt). */
  public update(time: number): void {
    this.lights.forEach((light, index) => {
      const base = light.userData.baseIntensity as number;
      const flicker = Math.sin(time * 7.1 + index * 2.3) * 0.05 + Math.sin(time * 2.3 + index) * 0.03;
      light.intensity = base * (1 + flicker);
    });
  }

  /** Grundhoehe unter einem Prop (0 ohne Landschaft). */
  public groundAt(x: number, z: number): number {
    return this.terrain ? this.terrain.getHeightAt(x, z) : 0;
  }

  /**
   * Box mit UVs in Weltmass.
   *
   * `BoxGeometry` liefert je Flaeche 4 Eckpunkte in der Reihenfolge
   * +X, -X, +Y, -Y, +Z, -Z. Jede Flaeche bekommt ihre echte Kantenlaenge
   * geteilt durch die Kachelgroesse - so bleibt die Textur ueberall gleich gross.
   *
   * Diese Fassung bucht die Geometrie **nicht** ein: sie wird gleich
   * verschmolzen und danach weggeworfen.
   */
  public rawBoxGeometry(
    width: number,
    height: number,
    depth: number,
    tile: number
  ): THREE.BoxGeometry {
    const geometry = new THREE.BoxGeometry(width, height, depth);

    const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
    const faces: Array<[number, number]> = [
      [depth, height],
      [depth, height],
      [width, depth],
      [width, depth],
      [width, height],
      [width, height],
    ];

    for (let face = 0; face < 6; face += 1) {
      const [uSize, vSize] = faces[face]!;
      const uScale = uSize / tile;
      const vScale = vSize / tile;
      for (let corner = 0; corner < 4; corner += 1) {
        const index = face * 4 + corner;
        uv.setXY(index, uv.getX(index) * uScale, uv.getY(index) * vScale);
      }
    }
    uv.needsUpdate = true;

    return geometry;
  }

  /** Box mit Weltmass-UVs, die beim `dispose()` mit aufgeraeumt wird. */
  public boxGeometry(width: number, height: number, depth: number, tile: number): THREE.BoxGeometry {
    const geometry = this.rawBoxGeometry(width, height, depth, tile);
    this.geometries.push(geometry);
    return geometry;
  }

  public material(color: number, roughness: number, metalness: number, flatShading: boolean): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading });
    this.materials.push(material);
    return material;
  }

  public keep<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  public dispose(): void {
    this.scene.remove(this.root);
    this.structureGroup.clear();
    this.propGroup.clear();
    this.lightGroup.clear();

    for (const mesh of this.instanced) mesh.dispose();
    this.instanced.length = 0;

    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.lights.length = 0;
    this.map = null;
  }

  private readonly worldLights = new WorldLights(this);
  private readonly worldStructures = new WorldStructures(this);
  private readonly worldProps = new WorldProps(this);

  /** Delegiert an WorldLights. */
  public setShadowFocus(...args: Parameters<WorldLights['setShadowFocus']>): ReturnType<WorldLights['setShadowFocus']> {
    return this.worldLights.setShadowFocus(...args);
  }
}

/** Welche Prop-Art gehoert zu welchem InstancedMesh-Namen? */
export function matches(meshName: string, prop: MapProp): boolean {
  switch (meshName) {
    case 'props-rock':
      return prop.kind === 'rock';
    case 'props-tree':
      return prop.kind === 'tree';
    case 'props-leaf':
      return prop.kind === 'tree';
    case 'props-bush':
      return prop.kind === 'bush';
    case 'props-barrel':
      return prop.kind === 'barrel';
    default:
      return false;
  }
}

/**
 * Grosse Wahrzeichen-Teile, die immer Schatten werfen.
 *
 * `castShadow` haengt sonst nur an der Rolle: reine Deko wirft keinen
 * Schatten. Bei Ring, Saeulen, Bogen und Bruecken ist die Form aber wichtiger
 * als die Rolle - auch die Goldkante eines Bogens soll am Boden landen.
 */
export function isBigLandmarkPart(id: string): boolean {
  return (
    id.startsWith('lm-ring-') ||
    id.startsWith('lm-leg-') ||
    id.startsWith('lm-foot-') ||
    id.startsWith('lm-bridge') ||
    id.startsWith('pt-arch-') ||
    id.startsWith('pt-bridge')
  );
}
