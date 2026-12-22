import { NETWORK, PLAYER } from '@arena/shared/config/GameConfig';
import { canSprint } from '@arena/shared/movement/Endurance';
import { MOVEMENT } from '@arena/shared/movement/MovementConfig';
import { skillForPlayer } from '@arena/shared/customization/SkinConfig';

import type { GameApp } from './GameApp.ts';

/**
 * InputActions - was Tastatur und Maus ausloesen.
 *
 * Bauen (Start/Ende/Abbruch, Turbo, Teilewechsel), Hinlegen, Abzug und
 * Sekundaerfeuer, Slot- und Waffenwechsel, Rucksack-Faehigkeit, Spezialangriff
 * samt Zielen - und das Senden des eigenen Eingabezustands pro Frame.
 *
 * Alles hier sind gebundene Pfeil-Eigenschaften: der InputController und das HUD
 * registrieren sie einmal in `GameApp.start`.
 *
 * Aus GameApp ausgelagert: gleiche Logik.
 */
export class InputActions {
  constructor(private readonly app: GameApp) {}

  /**
   * Rechtsklick gedrueckt: **nur** die Vorschau aufziehen.
   *
   * Gebaut wird beim Loslassen (`buildEnd`) - und nur, wenn in der Zwischenzeit
   * nicht am Mausrad gedreht wurde. Turbo-Bauen liegt auf der mittleren
   * Maustaste (`turboStart`).
   */
  public buildStart = (): void => {
    this.app.audio.ensure();
    // Bau-Strich-Sperre: Runterbau-Wunsch und Hauptrichtung einfrieren
    this.app.buildController.beginStroke();
    this.app.buildHeld = true;
    this.app.turboBuildAt = 0;
    this.app.hud.setBuildHint(this.app.buildController.pieceName, true);
    // Sofort die Bau-Slots zeigen - nicht erst im naechsten BuildSync-Frame
    this.app.hud.setBuildSlots(this.app.buildController.pieceType);
  };

  /**
   * Rechtsklick losgelassen: **jetzt** wird gebaut - genau ein Teil.
   *
   * Wurde am Mausrad gedreht, bleibt es bei der Vorwahl: nichts wird gesetzt.
   */
  public buildEnd = (): void => {
    if (this.app.buildHeld && this.app.buildController.shouldBuildOnRelease()) {
      this.app.buildPlacement.placeBuild(true);
    }

    this.app.buildController.endStroke();
    this.app.turboBuildAt = 0;

    // Vorschau bleibt an, solange die Mitteltaste noch turbo-baut
    this.app.buildHeld = this.app.input?.turboHeld === true;
    this.app.hud.setBuildHint(this.app.buildController.pieceName, this.app.buildHeld);
  };

  /** Rechtsklick abgebrochen (Fokus/Pointer Lock weg): Vorschau aus, kein Fehlklick. */
  public buildCancel = (): void => {
    this.app.buildController.endStroke();
    this.app.turboBuildAt = 0;
    this.app.buildHeld = this.app.input?.turboHeld === true;
    this.app.hud.setBuildHint(this.app.buildController.pieceName, this.app.buildHeld);
  };

  /**
   * Mittlere Maustaste (Mausrad-Klick) gedrueckt: Turbo-Bau **sofort**.
   *
   * Der erste Auftrag geht in diesem Frame raus, danach alle 85 ms, solange
   * die Taste haelt (`updateTurboBuild`). Vorschau ist dabei an.
   */
  public turboStart = (): void => {
    this.app.audio.ensure();
    this.app.buildController.beginTurbo();
    this.app.buildHeld = true;
    this.app.hud.setBuildHint(this.app.buildController.pieceName, true);

    // Erster Auftrag ohne Verzoegerung
    if (this.app.buildController.turboWantsBuild()) this.app.buildPlacement.placeBuild(true);
    this.app.turboBuildAt = performance.now();
  };

  /** Mittlere Maustaste losgelassen: Turbo aus, Vorschau nur bei Rechtsklick. */
  public turboEnd = (): void => {
    this.app.buildController.endTurbo();
    this.app.turboBuildAt = 0;
    this.app.buildHeld = this.app.input?.previewHeld === true;
    this.app.hud.setBuildHint(this.app.buildController.pieceName, this.app.buildHeld);
  };

  /** Mittlere Maustaste abgebrochen (Fokus/Pointer Lock weg): nichts bauen. */
  public turboCancel = (): void => {
    this.app.buildController.endTurbo();
    this.app.turboBuildAt = 0;
    this.app.buildHeld = this.app.input?.previewHeld === true;
    this.app.hud.setBuildHint(this.app.buildController.pieceName, this.app.buildHeld);
  };

  /**
   * Mausrad bei gehaltenem Rechtsklick: Wand -> Boden -> Rampe -> Wand.
   *
   * Die Wahl bleibt gespeichert (auch im Browser), der naechste Rechtsklick
   * baut sie sofort. Ohne Rechtsklick wechselt dasselbe Rad die Waffe.
   */
  public buildCycle = (direction: 1 | -1): void => {
    // Mausrad im Zug = reine Auswahl: Teil wechseln, aber nichts bauen, bis die
    // rechte Maustaste neu gedrueckt wird.
    this.app.buildController.cyclePiece(direction);
    this.app.hud.setBuildHint(this.app.buildController.pieceName, this.app.buildHeld);
    this.app.hud.setBuildSlots(this.app.buildHeld ? this.app.buildController.pieceType : null);
    this.app.hud.setStatus(`Bauen: ${this.app.buildController.pieceName}`);
  };

  /** Taste C: Hinlegen/Aufstehen (Bauen hat keine Tasten mehr). */
  public toggleProne = (): void => {
    const network = this.app.network;
    const me = network?.state?.players.get(network?.sessionId ?? '');
    if (!me?.alive) return;

    this.setProne(!this.app.isProne);
  };

  /** Liege-Stellung umschalten: Kapsel, Kamera und Statuszeile ziehen mit. */
  public setProne(value: boolean): void {
    if (value === this.app.isProne) return;
    this.app.isProne = value;
    this.app.localEntity?.setProne(value);
    // Eigene Figur bleibt in der Egoansicht unsichtbar (auch nach dem Umschalten).
    this.app.localEntity?.setBodyVisible(!this.app.firstPerson);

    const character = this.app.body.character;
    const physics = this.app.physics;
    if (character && physics) {
      physics.setCharacterHeight(
        character,
        value ? MOVEMENT.prone.capsuleHeight : 1.8
      );
      physics.setCharacterPosition(
        character,
        this.app.body.position.x,
        this.app.body.position.y,
        this.app.body.position.z
      );
    }

    // Aufstehen sperrt den Sprung kurz - sonst huepft Leertaste sofort los.
    this.app.body.jumpBlockedUntil = value
      ? 0
      : performance.now() + MOVEMENT.prone.standUpCooldownMs;
    this.app.body.jumpLocked = !value;

    this.app.hud.setStatus(
      value ? 'Hinlegen - C oder Leertaste steht auf' : 'Aufgestanden'
    );
  }

  /**
   * Linksklick: schiessen - immer und ohne Ausnahme.
   *
   * Fuer den Bau gibt es nur noch die rechte Taste, damit mitten im Gefecht
   * niemand versehentlich Deckung statt Blei bekommt.
   */
  public primaryAction = (): void => {
    // Erste echte Nutzer-Geste: AudioContext aufwecken
    this.app.audio.ensure();
    this.app.localCombat.shoot();
  };

  /** R: nachladen - Bauen hat keine Tasten mehr. */
  public secondaryAction = (): void => {
    this.app.localCombat.reload();
  };

  public selectSlot = (index: number): void => {
    // Waehrend der Bau-Vorschau waehlen 1-3 das Bauteil - nicht die Waffe
    const building = Boolean(this.app.input?.previewHeld) || Boolean(this.app.input?.turboHeld);
    if (building) {
      const type = this.app.buildController.selectPieceByIndex(index);
      if (type) {
        this.app.hud.setBuildSlots(type);
        this.app.hud.setStatus(`Bauen: ${this.app.buildController.pieceName}`);
        return;
      }
    }

    // Der Slot ist die Identitaet (doppelte Waffen erlaubt) - nicht die Art
    this.app.network?.sendSwitchSlot(index);
  };

  /**
   * Mausrad: zum naechsten belegten Slot.
   *
   * Die Slots kommen aus dem Schema (`player.weapons`), nicht aus einer festen
   * Waffenreihenfolge - leere Slots werden uebersprungen, doppelte Waffen sind
   * eigene Stationen.
   */
  public cycleWeapon = (direction: 1 | -1): void => {
    const network = this.app.network;
    const me = network?.state?.players.get(network.sessionId);
    if (!me || !me.weapons || me.weapons.length === 0) return;

    const count = me.weapons.length;
    const active = Number(me.activeSlot ?? 0);

    for (let step = 1; step <= count; step += 1) {
      const index = (((active + direction * step) % count) + count) % count;
      const slot = me.weapons[index];
      if (!slot || !slot.weaponId) continue;
      if (index === active) return;
      network?.sendSwitchSlot(index);
      return;
    }
  };

  /**
   * F-Taste: aktive Rucksack-Faehigkeit.
   *
   * Der Server entscheidet ueber Cooldown und Wirkung; der Client schickt nur
   * den Wunsch. Bauen liegt auf der rechten Maustaste und kommt F nie in die
   * Quere.
   */
  public useAbility = (): void => {
    const me = this.app.network?.state?.players.get(this.app.network.sessionId ?? '');
    if (!me || !me.alive) return;

    this.app.network?.sendAbility();
  };

  /**
   * Q-Taste: Spezialangriff des Charakters.
   *
   * Der Client schickt nur Ziel und Blickrichtung mit - Schaden, Radius und
   * Abklingzeit rechnet der Server (`server/skills/CharacterSkillSystem.ts`).
   */
  public useCharacterSkill = (): void => {
    const me = this.app.network?.state?.players.get(this.app.network.sessionId ?? '');
    if (!me || !me.alive) return;

    const skill = skillForPlayer(me);
    this.app.network?.sendCharacterSkill(this.characterSkillAim(skill.range));
  };

  /**
   * Zielhinweis fuer den Spezialangriff aus der Kamera.
   *
   * `x/y/z` ist der Punkt in Blickrichtung auf Reichweite (Ranger markiert
   * dort den Boden), `dx/dy/dz` die normierte Blickrichtung (Scout-Laser).
   */
  public characterSkillAim(range: number): {
    x: number;
    y: number;
    z: number;
    dx: number;
    dy: number;
    dz: number;
  } {
    const yaw = this.app.input?.yaw ?? 0;
    const pitch = this.app.input?.pitch ?? 0;
    const cos = Math.cos(pitch);
    const dx = -Math.sin(yaw) * cos;
    const dy = -Math.sin(pitch);
    const dz = -Math.cos(yaw) * cos;
    const originY = this.app.body.position.y + PLAYER.eyeHeight;

    return {
      x: this.app.body.position.x + dx * range,
      y: originY + dy * range,
      z: this.app.body.position.z + dz * range,
      dx,
      dy,
      dz,
    };
  }

  public sendState(delta: number): void {
    const network = this.app.network;
    const input = this.app.input;
    if (!network || !input) return;

    this.app.sendAccumulator += delta;
    const interval = 1 / NETWORK.clientStateHz;
    if (this.app.sendAccumulator < interval) return;
    this.app.sendAccumulator = 0;

    network.sendState(this.app.body.position.x, this.app.body.position.y, this.app.body.position.z, input.yaw, {
      gliding: this.app.body.gliding,
      pad: performance.now() < this.app.body.padFlightUntil,
      prone: this.app.isProne,
      sprint:
        input.sprinting &&
        !this.app.isProne &&
        canSprint(this.app.network?.state?.players.get(this.app.network.sessionId)?.endurance ?? 100),
      zoom: this.app.weaponViewSync.scoped,
    });
  }
}
