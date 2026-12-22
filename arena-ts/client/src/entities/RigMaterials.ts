import * as THREE from 'three';

/**
 * Materialien der gebatchten Figuren.
 *
 * Eine Figur hat heute acht `MeshStandardMaterial` (primary, secondary, trim,
 * boots, metal, visor, accent, Ring) - mal elf Figuren sind das ueber 80
 * Materialwechsel pro Frame. Hier bleiben drei Klassen uebrig, und jede Klasse
 * ist **eine** Materialinstanz fuer alle Figuren:
 *
 * | Klasse | Inhalt | Werte |
 * | --- | --- | --- |
 * | `cloth` | primary, secondary, boots | roughness 0.7, metalness 0.1 |
 * | `trim` | trim (Guertel, Helmrand, Schulterleisten) | roughness 0.42, metalness 0.7 |
 * | `metal` | metal, Visierrahmen | roughness 0.32, metalness 0.9 |
 * | `glow` | visor, accent, Rucksack-Leuchten | Emissive aus der Vertex-Farbe |
 * | `ring` | Bodenmarkierung | transparent, Farbe je Instanz (Spieler/Team) |
 *
 * `trim` ist eine eigene Klasse, weil die Teamfarbe diese Teile **ersetzt**
 * statt sie zu toenen: die Geometrie bringt Weiss mit, die Instanzfarbe sagt
 * Skin-Trim oder Teamfarbe. Mit einer gemeinsamen `cloth`-Klasse wuerde
 * `setColorAt` die Teamfarbe mit der Skin-Farbe multiplizieren (zu dunkel).
 *
 * Die Farben kommen als Vertex-Farben in die Geometrie (Werte duerfen ueber
 * 1.0 liegen - das Composer-Ziel ist HalfFloat, Bloom greift wie bisher).
 * Deshalb steht bei allen drei Materialien `vertexColors: true`.
 *
 * `glow` ist der einzige Trick: die Grundfarbe ist dunkel, und das Emissive
 * wird im Fragment-Shader mit `vColor` multipliziert. Damit kann jeder Teil
 * seine eigene Leuchtfarbe und -staerke mitbringen, obwohl alle dasselbe
 * Material teilen. Ein Treffer-Gluehen (`setHitGlow`) schreibt spaeter nur die
 * Vertex-/Instanzfarben des getroffenen Spielers neu.
 */

/** Materialklassen einer Figur - je Klasse ein Batch (ein Draw-Call). */
export type RigMaterialClass = 'cloth' | 'trim' | 'metal' | 'glow' | 'ring';

export const RIG_MATERIAL_CLASSES: readonly RigMaterialClass[] = [
  'cloth',
  'trim',
  'metal',
  'glow',
  'ring',
];

export function createRigMaterials(): Record<RigMaterialClass, THREE.MeshStandardMaterial> {
  const cloth = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.7,
    metalness: 0.1,
    vertexColors: true,
  });

  const metal = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.32,
    metalness: 0.9,
    vertexColors: true,
  });

  // Vertex-Farbe ist immer Weiss; die Farbe kommt je Instanz (Skin oder Team).
  const trim = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.7,
    vertexColors: true,
  });

  // Dunkle Grundfarbe: Farbe und Helligkeit bringt die Vertex-Farbe.
  const glow = new THREE.MeshStandardMaterial({
    color: 0x0a1220,
    roughness: 0.35,
    metalness: 0.55,
    vertexColors: true,
    emissive: 0xffffff,
    emissiveIntensity: 1,
  });
  glow.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 totalEmissiveRadiance = emissive;',
      'vec3 totalEmissiveRadiance = emissive * vColor;'
    );
  };
  // Sonst teilen sich gepatchtes und ungepatchtes Standardmaterial ein Programm.
  glow.customProgramCacheKey = () => 'rig-glow';

  // Bodenmarkierung: weisse Vertex-Farbe, Farbe je Instanz, halbtransparent.
  // Sie glueht heute leicht (Emissive je Spieler) - im Batch bleibt die Farbe
  // als Diffus, das Glimmen entfaellt dafuer samt eigenem Draw-Call.
  const ring = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.6,
    metalness: 0.1,
    vertexColors: true,
    transparent: true,
    opacity: 0.5,
  });

  return { cloth, trim, metal, glow, ring };
}
