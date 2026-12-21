import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { MAP_HEIGHTS, type ArenaMap, type MapProp } from '@arena/shared/map/MapTemplates';
import type { ArenaSurface } from '@arena/shared/map/ArenaLayout';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import { TextureFactory } from '../graphics/TextureFactory.ts';

/** Oben ist oben - eine Konstante statt einer Allokation pro Instanz. */
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Kantenlaenge der Schattenkarte in Texeln.
 *
 * 2048 x 2048 kostete auf einem Laptop gut 60 MB Speicher und einen teuren
 * Renderdurchgang; 1024 reichen fuer weiche Bauwerksschatten mit
 * `PCFSoftShadowMap` voellig.
 */
const SHADOW_MAP_SIZE = 1024;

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
  private readonly root = new THREE.Group();
  private readonly structureGroup = new THREE.Group();
  private readonly propGroup = new THREE.Group();
  private readonly lightGroup = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly instanced: THREE.InstancedMesh[] = [];
  private readonly lights: THREE.PointLight[] = [];

  private map: ArenaMap | null = null;
  /** Sonne - das Schattenfenster wandert mit dem Spieler */
  private sun: THREE.DirectionalLight | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    /** Richtung zur Sonne (kommt aus dem EnvironmentBuilder) */
    private readonly sunDirection: THREE.Vector3 = new THREE.Vector3(0.5, 0.8, 0.3).normalize(),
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

    this.buildLights(map);
    this.buildBorder(map);
    this.buildStructures(map);
    this.buildProps(map);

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

  /**
   * Schattenfenster dem Spieler nachziehen.
   *
   * Eine 1024er-Schattenkarte ueber 480 m waere 47 cm pro Texel - Matsch. Das
   * Fenster deckt deshalb nur die naechsten ~155 m ab und wandert mit; der
   * Nebel verdeckt den Rest. Die Lichtrichtung bleibt gleich, nur Position und
   * Ziel verschieben sich.
   */
  public setShadowFocus(x: number, z: number): void {
    const sun = this.sun;
    if (!sun) return;

    const distance = 160;
    sun.position.set(
      x + this.sunDirection.x * distance,
      this.sunDirection.y * distance,
      z + this.sunDirection.z * distance
    );
    sun.target.position.set(x, 0, z);
    sun.target.updateMatrixWorld();
  }

  // --- Licht --------------------------------------------------------------

  private buildLights(map: ArenaMap): void {
    // Das Umgebungslicht kommt aus der gebackenen Sky-Environment-Map; hier
    // bleibt nur ein schwacher Himmelsrest, sonst wirkt alles flach.
    this.lightGroup.add(new THREE.HemisphereLight(0x9ec5ff, 0x1a2330, 0.3));

    const sun = new THREE.DirectionalLight(0xffe6bd, 3.1);
    sun.position.copy(this.sunDirection).multiplyScalar(150);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);

    // Schattenfenster: in der offenen Welt auf ~150 m begrenzt und vom
    // `setShadowFocus()` dem Spieler nachgezogen - 480 m in einer 1024er-Karte
    // waeren nur noch weiche Flecken.
    const extent = Math.min(map.halfSize + 14, 155);
    const shadowCamera = sun.shadow.camera;
    shadowCamera.left = -extent;
    shadowCamera.right = extent;
    shadowCamera.top = extent;
    shadowCamera.bottom = -extent;
    shadowCamera.near = 40;
    shadowCamera.far = 330;
    shadowCamera.updateProjectionMatrix();

    // Groebere Karte = groebere Texel: der Normalenversatz muss etwas groesser
    // sein, sonst kacheln die Decks.
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.07;
    sun.shadow.radius = 2.5;

    this.lightGroup.add(sun);
    this.lightGroup.add(sun.target);
    this.sun = sun;

    // Kuehles Gegenlicht von der Gegenseite des Sonnenazimuts.
    //
    // Ohne diese Kante bleiben die dunklen Waffenflaechen flach: Schleiflinien
    // und Griffkoernung sieht man nur, wenn das Licht schraeg darueber streicht.
    // Bewusst ohne Schatten (kostet keinen zweiten Durchgang) und schwach -
    // die Sonne bleibt die Hauptlichtquelle.
    const rim = new THREE.DirectionalLight(0x9ec8ff, 1.15);
    rim.position.copy(this.sunDirection).multiplyScalar(-120);
    rim.position.y = 110;
    rim.target.position.set(0, 0, 0);
    rim.castShadow = false;
    this.lightGroup.add(rim);
    this.lightGroup.add(rim.target);

    // Warme Lampen in den Tunneln - unten ist es sonst stockdunkel
    const tunnels = map.landmarks.filter((landmark) => landmark.kind === 'tunnel');
    // Die Werkzeugkarte hat ihren Kerntunnel ohne eigenen Landmark-Eintrag.
    const spots: Array<[number, number]> = map.halfSize <= 60 ? [[-4.2, 0], [4.2, 0]] : [];
    for (const tunnel of tunnels) {
      spots.push([tunnel.x - 4.2, tunnel.z], [tunnel.x + 4.2, tunnel.z]);
    }

    const tunnelY = tunnels[0]?.y ?? 0;
    for (const [x, z] of spots) {
      this.addLamp(x, tunnelY + MAP_HEIGHTS.tunnelRoof - 0.35, z, 0xffb066, 10, 13);
    }

    // Der Felsbogen bekommt einen warmen Goldschein auf die Krone - die
    // Truhe ist von weitem sichtbar, auch wenn sie im Schatten liegt.
    for (const arch of map.landmarks.filter((landmark) => landmark.kind === 'rock-arch')) {
      this.addLamp(arch.x, (arch.y ?? 0) + 16, arch.z, 0xffd27a, 22, 26);
    }

    // Kalter Spot auf die goldene Truhe (Werkzeugkarte mit Turm)
    if (map.landmarks.some((landmark) => landmark.kind === 'tower')) {
      this.addLamp(0, MAP_HEIGHTS.towerSummit + 2.4, 0, 0xffd27a, 16, 15);
    }

    // Zwei Farbakzente, damit die grosse Flaeche nicht monoton wirkt
    this.addLamp(-map.halfSize * 0.55, 9, -map.halfSize * 0.45, 0x22d3ee, 60, 55);
    this.addLamp(map.halfSize * 0.55, 9, map.halfSize * 0.45, 0xf472b6, 60, 55);
  }

  private addLamp(
    x: number,
    y: number,
    z: number,
    color: number,
    intensity: number,
    distance: number
  ): void {
    const light = new THREE.PointLight(color, intensity, distance, 2);
    light.position.set(x, y, z);
    light.userData.baseIntensity = intensity;
    this.lightGroup.add(light);
    this.lights.push(light);
  }

  /** Grundhoehe unter einem Prop (0 ohne Landschaft). */
  private groundAt(x: number, z: number): number {
    return this.terrain ? this.terrain.getHeightAt(x, z) : 0;
  }

  // --- Rand ---------------------------------------------------------------

  private buildBorder(map: ArenaMap): void {
    const half = map.halfSize;
    const points = [
      new THREE.Vector3(-half, 0.04, -half),
      new THREE.Vector3(half, 0.04, -half),
      new THREE.Vector3(half, 0.04, half),
      new THREE.Vector3(-half, 0.04, half),
      new THREE.Vector3(-half, 0.04, -half),
    ];

    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    this.geometries.push(geometry);
    const material = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.55,
    });
    this.materials.push(material);

    this.structureGroup.add(new THREE.Line(geometry, material));
  }

  // --- Bauwerke -----------------------------------------------------------

  /**
   * Alle Bauwerk-Boxen je Material zu einer Geometrie verschmelzen.
   *
   * Vorher bekam jede andere Steinmasse ihren eigenen `InstancedMesh` - bei
   * 378 Bloecken waren das 86 Draw-Calls fuer Ring, Boegen, Tunnel und
   * Plateau-Sockel. Jetzt entsteht pro Material **eine** Geometrie, in der die
   * Weltkoordinaten aller Bloecke schon eingebacken sind: rund eine Handvoll
   * Draw-Calls fuer die ganze Karte.
   *
   * Schatten bleiben getrennt: `castShadow` haengt an der Rolle eines Teils,
   * deshalb bekommt jede Kombination aus Material und Schattenflag ihre eigene
   * Gruppe.
   */
  private buildStructures(map: ArenaMap): void {
    const groups = new Map<
      string,
      {
        surface: ArenaSurface;
        castShadow: boolean;
        receiveShadow: boolean;
        parts: THREE.BufferGeometry[];
      }
    >();

    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3(1, 1, 1);
    const euler = new THREE.Euler();

    for (const item of map.boxes) {
      const decor = item.role === 'decor';
      // Die grossen Boegen und Bruecken werfen auch dann Schatten, wenn ein
      // einzelnes Zierteil (Goldkante, Seil) als `decor` gebuendelt wurde.
      const castShadow = !decor || isBigLandmarkPart(item.id);
      const receiveShadow = !decor;
      const key = `${item.surface}|${castShadow ? 1 : 0}|${receiveShadow ? 1 : 0}`;

      let group = groups.get(key);
      if (!group) {
        group = { surface: item.surface, castShadow, receiveShadow, parts: [] };
        groups.set(key, group);
      }

      const geometry = this.rawBoxGeometry(
        item.hx * 2,
        item.hy * 2,
        item.hz * 2,
        TextureFactory.tile(item.surface)
      );
      euler.set(
        THREE.MathUtils.degToRad(item.rotX),
        THREE.MathUtils.degToRad(item.rotY),
        0,
        'YXZ'
      );
      quaternion.setFromEuler(euler);
      position.set(item.x, item.y, item.z);
      matrix.compose(position, quaternion, scale);
      geometry.applyMatrix4(matrix);
      group.parts.push(geometry);
    }

    for (const group of groups.values()) {
      const merged = mergeGeometries(group.parts, false);
      for (const part of group.parts) part.dispose();
      if (!merged) continue;

      merged.computeBoundingSphere();
      this.geometries.push(merged);

      const mesh = new THREE.Mesh(merged, TextureFactory.material(group.surface));
      mesh.castShadow = group.castShadow;
      mesh.receiveShadow = group.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.name = `structures-${group.surface}-${group.castShadow ? 'shadow' : 'flat'}`;
      this.structureGroup.add(mesh);
    }
  }

  // --- Props (Deckung und Deko) ------------------------------------------

  private buildProps(map: ArenaMap): void {
    const rockMaterial = this.material(0x707a86, 0.94, 0.05, true);
    const barkMaterial = this.material(0x4b3627, 0.9, 0.02, true);
    const leafMaterial = this.material(0x2f6b3a, 0.85, 0.02, true);
    const bushMaterial = this.material(0x3a7344, 0.9, 0.02, true);
    const barrelMaterial = this.material(0x93a1ad, 0.38, 0.78, false);

    // Einheitsgeometrien - die Groesse steckt in der Matrix
    const rockGeometry = this.keep(new THREE.DodecahedronGeometry(0.5, 0));
    const trunkGeometry = this.keep(new THREE.CylinderGeometry(0.5, 0.62, 1, 7, 1));
    const canopyGeometry = this.keep(new THREE.IcosahedronGeometry(0.5, 0));
    const bushGeometry = this.keep(new THREE.IcosahedronGeometry(0.5, 0));
    const barrelGeometry = this.keep(new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 1));

    const rockMesh = this.instancedMesh('props-rock', rockGeometry, rockMaterial, map);
    const trunkMesh = this.instancedMesh('props-tree', trunkGeometry, barkMaterial, map);
    const leafMesh = this.instancedMesh('props-leaf', canopyGeometry, leafMaterial, map, 2);
    const bushMesh = this.instancedMesh('props-bush', bushGeometry, bushMaterial, map);
    const barrelMesh = this.instancedMesh('props-barrel', barrelGeometry, barrelMaterial, map);

    // Kisten und Container behalten ihre Welt-UVs - sie sind alle gleich gross
    const crateProps = map.props.filter((prop) => prop.kind === 'crate');
    const containerProps = map.props.filter((prop) => prop.kind === 'container');
    const crateMesh = this.sizedPropsMesh('props-crate', crateProps, TextureFactory.material('wood'));
    const containerMesh = this.sizedPropsMesh(
      'props-container',
      containerProps,
      TextureFactory.material('metal')
    );

    const counts = {
      rock: 0,
      tree: 0,
      leaf: 0,
      bush: 0,
      barrel: 0,
      crate: 0,
      container: 0,
    };

    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();

    const place = (
      mesh: THREE.InstancedMesh | null,
      index: number,
      prop: MapProp,
      sx: number,
      sy: number,
      sz: number,
      y: number
    ): void => {
      if (!mesh) return;
      position.set(prop.x, y, prop.z);
      quaternion.setFromAxisAngle(UP, THREE.MathUtils.degToRad(prop.rotY));
      scale.set(sx, sy, sz);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(index, matrix);
    };

    for (const prop of map.props) {
      // Deckung und Deko stehen auf der Landschaft, nicht auf dem Nullniveau.
      const ground = this.groundAt(prop.x, prop.z);

      switch (prop.kind) {
        case 'rock': {
          place(rockMesh, counts.rock, prop, prop.sx, prop.sy, prop.sz, ground + prop.y);
          counts.rock += 1;
          break;
        }
        case 'tree': {
          place(trunkMesh, counts.tree, prop, prop.sx, prop.sy, prop.sz, ground + prop.sy / 2);
          counts.tree += 1;

          // Zwei Kronen: unten breit, oben schmaler - billiger als ein Modell
          place(leafMesh, counts.leaf, prop, prop.sx * 4.2, prop.sy * 0.34, prop.sz * 4.2, ground + prop.sy * 0.66);
          counts.leaf += 1;
          place(leafMesh, counts.leaf, prop, prop.sx * 3.0, prop.sy * 0.26, prop.sz * 3.0, ground + prop.sy * 0.92);
          counts.leaf += 1;
          break;
        }
        case 'bush': {
          place(bushMesh, counts.bush, prop, prop.sx, prop.sy, prop.sz, ground + prop.y);
          counts.bush += 1;
          break;
        }
        case 'barrel': {
          place(barrelMesh, counts.barrel, prop, prop.sx, prop.sy, prop.sz, ground + prop.y);
          counts.barrel += 1;
          break;
        }
        case 'crate':
        case 'container': {
          const mesh = prop.kind === 'crate' ? crateMesh : containerMesh;
          if (!mesh) break;
          const index = prop.kind === 'crate' ? counts.crate : counts.container;
          position.set(prop.x, ground + prop.y, prop.z);
          quaternion.setFromAxisAngle(UP, THREE.MathUtils.degToRad(prop.rotY));
          scale.set(1, 1, 1);
          matrix.compose(position, quaternion, scale);
          mesh.setMatrixAt(index, matrix);
          if (prop.kind === 'crate') counts.crate += 1;
          else counts.container += 1;
          break;
        }
      }
    }

    for (const mesh of [rockMesh, trunkMesh, leafMesh, bushMesh, barrelMesh]) {
      if (mesh && mesh.count > 0 && mesh.instanceMatrix) mesh.instanceMatrix.needsUpdate = true;
    }
    for (const mesh of [crateMesh, containerMesh]) {
      if (mesh && mesh.count > 0 && mesh.instanceMatrix) mesh.instanceMatrix.needsUpdate = true;
    }

    // Nicht benutzte Instanz-Puffer wieder abhaengen (InstancedMesh mit count 0)
    for (const mesh of [
      rockMesh,
      trunkMesh,
      leafMesh,
      bushMesh,
      barrelMesh,
      crateMesh,
      containerMesh,
    ]) {
      if (!mesh) continue;
      if (mesh.count === 0) {
        this.propGroup.remove(mesh);
        this.instanced.splice(this.instanced.indexOf(mesh), 1);
        continue;
      }
      mesh.computeBoundingSphere();
    }
  }

  /** Ein InstancedMesh fuer eine Prop-Art mit Platz fuer alle Instanzen. */
  private instancedMesh(
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    map: ArenaMap,
    perProp = 1
  ): THREE.InstancedMesh | null {
    const count = map.props.reduce((sum, prop) => sum + (matches(name, prop) ? perProp : 0), 0);
    if (count === 0) return null;

    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.propGroup.add(mesh);
    this.instanced.push(mesh);
    return mesh;
  }

  /** Kisten/Container: gleiche Masse, echte Welt-UVs. */
  private sizedPropsMesh(
    name: string,
    props: readonly MapProp[],
    material: THREE.Material
  ): THREE.InstancedMesh | null {
    const sample = props[0];
    if (!sample) return null;

    const geometry = this.boxGeometry(
      sample.sx,
      sample.sy,
      sample.sz,
      TextureFactory.tile(sample.surface)
    );
    const mesh = new THREE.InstancedMesh(geometry, material, props.length);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.propGroup.add(mesh);
    this.instanced.push(mesh);
    return mesh;
  }

  // --- Geometrie und Material -------------------------------------------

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
  private rawBoxGeometry(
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
  private boxGeometry(width: number, height: number, depth: number, tile: number): THREE.BoxGeometry {
    const geometry = this.rawBoxGeometry(width, height, depth, tile);
    this.geometries.push(geometry);
    return geometry;
  }

  private material(color: number, roughness: number, metalness: number, flatShading: boolean): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading });
    this.materials.push(material);
    return material;
  }

  private keep<T extends THREE.BufferGeometry>(geometry: T): T {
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
}

/** Welche Prop-Art gehoert zu welchem InstancedMesh-Namen? */
function matches(meshName: string, prop: MapProp): boolean {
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
function isBigLandmarkPart(id: string): boolean {
  return (
    id.startsWith('lm-ring-') ||
    id.startsWith('lm-leg-') ||
    id.startsWith('lm-foot-') ||
    id.startsWith('lm-bridge') ||
    id.startsWith('pt-arch-') ||
    id.startsWith('pt-bridge')
  );
}
