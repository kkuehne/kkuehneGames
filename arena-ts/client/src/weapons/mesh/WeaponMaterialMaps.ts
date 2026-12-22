import * as THREE from 'three';

/**
 * WeaponMaterialMaps - prozedurale Karten der Waffenmaterialien.
 *
 * Aus WeaponMaterials.ts ausgelagert (AGENTS.md §2): Umgebungskarte und
 * Lochmuster sind reine Canvas-Zeichnungen ohne Kenntnis der Materialien.
 */

// --- Prozedurale Karten --------------------------------------------------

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
