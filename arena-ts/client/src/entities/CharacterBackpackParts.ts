import * as THREE from 'three';

import type { BackpackId } from '@arena/shared/customization/SkinConfig';
import { backpackDefinition } from '@arena/shared/customization/BackpackConfig';

import type { CharacterRig } from './CharacterRig.ts';
import type { CharacterRigParts } from './CharacterRigParts.ts';

/**
 * Masse des Gleitschirmsegels (Meter). Der Fluegelmittelpunkt liegt
 * `offset` von der Mitte entfernt, jeder Fluegel ist `span` breit - offen
 * ergibt das eine Spannweite von `2 * offset + span` (2,54 m). Im Rucksack
 * liegt das Segel mit `foldedScale` gefaltet.
 */
export const GLIDER_SAIL = { span: 1.25, chord: 0.95, offset: 0.645, foldedScale: 0.22 } as const;

/**
 * CharacterBackpackParts - die vier Rucksaecke und das Gleitschirmsegel.
 *
 * Aus `CharacterRigParts` ausgelagert (Dateigroesse, Regel 2): der Rucksack
 * ist der groesste Einzelposten der Figur und haengt nur am Torso. Die
 * Leuchtteile laufen ueber die Materialklasse `glow`; ihre Farbe kommt je
 * Rucksack (Grundfarbe mal 1.5) - sichtbar auf einen Blick unterscheidbar.
 */
export class CharacterBackpackParts {
  constructor(
    private readonly rig: CharacterRig,
    private readonly parts: CharacterRigParts
  ) {}

  public build(backpackId: BackpackId): void {
    const depth = this.rig.skin.build.torsoDepth;
    const z = depth * 0.5 + 0.08;
    const torso = this.rig.torso;
    const definition = backpackDefinition(backpackId);
    // Eigene Leuchtfarbe je Rucksack - auf einen Blick unterscheidbar
    const glow = new THREE.Color(definition.color).multiplyScalar(1.5);

    // Traegeriemen gehoeren zu jedem Rucksack
    const straps = (): void => {
      this.box(0.04, 0.28, 0.02, 'secondary', 0.12, 0.3, -depth * 0.5 - 0.02, torso);
      this.box(0.04, 0.28, 0.02, 'secondary', -0.12, 0.3, -depth * 0.5 - 0.02, torso);
    };

    switch (backpackId) {
      case 'builder_pack': {
        // Werkzeugkasten: Deckel, zwei gerollte Bauplaene, Wasserwaage
        this.box(0.32, 0.24, 0.16, 'primary', 0, 0.26, z, torso);
        this.box(0.34, 0.045, 0.18, 'trim', 0, 0.39, z, torso);
        for (const side of [1, -1]) {
          this.cylinder(0.045, 0.045, 0.3, 'secondary', side * 0.13, 0.3, z + 0.09, torso, 10);
          this.light(0.05, 0.02, 0.02, glow, side * 0.13, 0.45, z + 0.09, torso);
        }
        // Wasserwaage mit leuchtender Libelle
        this.box(0.18, 0.03, 0.03, 'metal', 0, 0.2, z + 0.1, torso);
        this.light(0.05, 0.022, 0.012, glow, 0, 0.2, z + 0.117, torso);
        straps();
        break;
      }

      case 'medic_pack': {
        // Helle Sanitasche mit rotem Kreuz (Kreuz in der Rucksackfarbe)
        this.box(0.3, 0.26, 0.15, 'trim', 0, 0.27, z, torso);
        this.box(0.31, 0.04, 0.16, 'metal', 0, 0.405, z, torso);
        this.light(0.16, 0.05, 0.02, glow, 0, 0.28, z + 0.08, torso);
        this.light(0.05, 0.16, 0.02, glow, 0, 0.28, z + 0.08, torso);
        for (const side of [1, -1]) {
          this.cylinder(0.035, 0.035, 0.12, 'boots', side * 0.11, 0.16, z + 0.06, torso, 8);
        }
        straps();
        break;
      }

      case 'glider_pack': {
        // Schmaler Rahmen mit gefalteten Tragflaechen und Gestell
        this.box(0.26, 0.24, 0.12, 'secondary', 0, 0.26, z, torso);
        this.box(0.28, 0.04, 0.14, 'metal', 0, 0.39, z, torso);
        this.light(0.16, 0.02, 0.02, glow, 0, 0.22, z + 0.07, torso);
        for (const side of [1, -1]) {
          // Zwei Gestellstreben bis ueber die Schultern
          this.cylinder(0.014, 0.014, 0.42, 'metal', side * 0.1, 0.55, z, torso, 6, [0, 0, side * -0.12]);
        }
        this.buildGliderSail(glow);
        straps();
        break;
      }

      case 'ammo_pack':
      default: {
        // Munitionskiste mit Deckel, Gurten und Magazinen
        this.box(0.32, 0.26, 0.16, 'primary', 0, 0.27, z, torso);
        this.box(0.34, 0.04, 0.18, 'trim', 0, 0.41, z, torso);
        this.box(0.05, 0.26, 0.02, 'boots', 0.09, 0.27, z + 0.085, torso);
        this.box(0.05, 0.26, 0.02, 'boots', -0.09, 0.27, z + 0.085, torso);
        this.box(0.2, 0.1, 0.05, 'secondary', 0, 0.2, z + 0.1, torso);
        this.light(0.06, 0.03, 0.03, glow, 0, 0.41, z - 0.02, torso);
        // Zwei Magazine als Griffbereitschaft
        this.box(0.05, 0.12, 0.04, 'metal', 0.13, 0.2, z + 0.11, torso);
        this.box(0.05, 0.12, 0.04, 'metal', -0.13, 0.2, z + 0.11, torso);
        straps();
        break;
      }
    }
  }

  /**
   * 3D-Segel des Paragleiters.
   *
   * Im Rucksack liegt es gefaltet (zwei schmale Fluegel uebereinander); im
   * Flug klappt `setGliderOpen(true)` es auf. Das Segel haengt am Torso und
   * bewegt sich damit mit dem Oberkoerper - es ist reine Optik, die Physik
   * bleibt die Rapier-Kapsel.
   */
  private buildGliderSail(color: THREE.Color): void {
    const sail = new THREE.Group();
    sail.position.set(0, 0.56, this.rig.skin.build.torsoDepth * 0.5 + 0.12);
    this.rig.torso.add(sail);

    const left = new THREE.Group();
    const right = new THREE.Group();
    sail.add(left, right);

    const { span, chord } = GLIDER_SAIL;

    // Zwei Segelfluegel, an der Mitte aufgehaengt
    this.light(span, 0.02, chord, color, -GLIDER_SAIL.offset, 0, 0, left);
    this.light(span, 0.02, chord, color, GLIDER_SAIL.offset, 0, 0, right);
    // Streben zum Gestell
    this.box(0.02, 0.02, chord, 'metal', -0.06, -0.02, 0, left);
    this.box(0.02, 0.02, chord, 'metal', 0.06, -0.02, 0, right);

    left.rotation.z = -1.4;
    right.rotation.z = 1.4;
    sail.scale.setScalar(GLIDER_SAIL.foldedScale);
    sail.visible = false;

    this.rig.gliderSail = sail;
    this.rig.gliderWingLeft = left;
    this.rig.gliderWingRight = right;
  }

  // --- Weiterleitungen an den Teile-Bauer (eine Quelle fuer die Signaturen) --

  private box(...args: Parameters<CharacterRigParts['box']>): void {
    this.parts.box(...args);
  }

  private cylinder(...args: Parameters<CharacterRigParts['cylinder']>): void {
    this.parts.cylinder(...args);
  }

  private light(...args: Parameters<CharacterRigParts['light']>): void {
    this.parts.light(...args);
  }
}
