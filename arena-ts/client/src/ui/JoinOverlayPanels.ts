import {
  ACCENT_COLORS,
  ACCENT_COLOR_IDS,
  BACKPACKS,
  BACKPACK_IDS,
  DEFAULT_SKIN_CONFIG,
  SKILLS,
  SKINS,
  SKIN_IDS,
  normalizeSkinConfig,
  type AccentColorId,
  type BackpackId,
  type SkinConfig,
  type SkinId,
} from '@arena/shared/customization/SkinConfig';
import {
  GAME_MODES,
  GAME_MODE_IDS,
  TEAMS,
  normalizeGameMode,
  normalizeTeamChoice,
  type GameModeId,
  type TeamChoice,
} from '@arena/shared/teams/TeamConfig';
import {
  ROOM_NAME_MAX_LENGTH,
  ROOM_PASSWORD_MAX_LENGTH,
  roomModeLabel,
  type RoomListing,
} from '@arena/shared/lobby/RoomLobby';

import { BACKPACK_ABILITY_HINTS } from './JoinOverlay.ts';
import type { JoinOverlay } from './JoinOverlay.ts';


/**
 * JoinOverlayPanels - Teil von JoinOverlay (ausgelagert, gleiche Logik).
 */
export class JoinOverlayPanels {
  constructor(private readonly overlay: JoinOverlay) {}

  public buildSkinButtons(): void {
    this.overlay.skinRow.replaceChildren();

    for (const id of SKIN_IDS) {
      const skin = SKINS[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip';
      button.title = skin.tagline;
      button.dataset.skin = id;

      const name = document.createElement('strong');
      name.textContent = skin.name;
      const role = document.createElement('span');
      role.textContent = skin.role;

      // Kompakt: nur Name und Rolle. Der Spezialangriff steht ungekuerzt in
      // der Info-Box darunter - eine Quelle, kein abgeschnittener Fliesstext.
      const skill = SKILLS[skin.skill];
      button.title = `${skin.tagline}\n${skill.label} (${skill.key})`;

      button.append(name, role);
      button.addEventListener('click', () => {
        this.overlay.skinId = id;
        this.overlay.joinOverlayFlow.refresh();
      });

      this.overlay.skinButtons.set(id, button);
      this.overlay.skinRow.append(button);
    }
  }

  public buildAccentButtons(): void {
    this.overlay.accentRow.replaceChildren();

    for (const id of ACCENT_COLOR_IDS) {
      const accent = ACCENT_COLORS[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'accent-swatch';
      button.title = accent.name;
      button.setAttribute('aria-label', `Akzentfarbe ${accent.name}`);
      button.dataset.accent = id;
      button.style.setProperty('--accent', accent.css);

      button.addEventListener('click', () => {
        this.overlay.accentColor = id;
        this.overlay.joinOverlayFlow.refresh();
      });

      this.overlay.accentButtons.set(id, button);
      this.overlay.accentRow.append(button);
    }
  }

  public buildBackpackButtons(): void {
    this.overlay.backpackRow.replaceChildren();

    for (const id of BACKPACK_IDS) {
      const backpack = BACKPACKS[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip compact';
      button.title = `${backpack.name} - ${backpack.hint}`;
      button.dataset.backpack = id;

      const name = document.createElement('strong');
      name.textContent = backpack.short;
      const role = document.createElement('span');
      role.textContent = BACKPACK_ABILITY_HINTS[backpack.ability.kind];

      button.append(name, role);
      button.addEventListener('click', () => {
        this.overlay.backpackId = id;
        this.overlay.joinOverlayFlow.refresh();
      });

      this.overlay.backpackButtons.set(id, button);
      this.overlay.backpackRow.append(button);
    }
  }

  /**
   * Die eine Info-Box links: Rolle, Spezialangriff und seine Wirkung.
   *
   * Alles in einem Kasten und **ohne** Kuerzung - frueher stand die Wirkung
   * zwei-zeilig abgeschnitten auf jeder Skin-Karte. Nebenbei geht der Look an
   * die 3D-Buehne, die daraufhin ihre Figur neu baut.
   */
  public updateCharacterInfo(): void {
    const skin = SKINS[this.overlay.skinId];
    const skill = SKILLS[skin.skill];
    const backpack = BACKPACKS[this.overlay.backpackId];
    const seconds = Math.round(skill.cooldownMs / 1000);

    const meta = document.getElementById('charMeta');
    const head = document.getElementById('charInfoHead');
    const text = document.getElementById('charInfoText');
    const caption = document.getElementById('stageCaption');

    if (meta) {
      meta.textContent = `${skin.name} · ${skin.tagline} · ${backpack.name}: ${backpack.hint}`;
    }
    if (head) {
      head.textContent = `${skill.key} · ${skill.label} · ${seconds} s Abklingzeit`;
    }
    if (text) {
      text.textContent = skill.description;
    }
    if (caption) {
      caption.textContent = `${skin.name} · ${skin.role}`;
    }

    this.overlay.joinOverlayView.setLook({
      skinId: this.overlay.skinId,
      accentColor: this.overlay.accentColor,
      backpackId: this.overlay.backpackId,
    });
  }

  /**
   * Spielmodus: "Jeder gegen jeden" oder "Team Blau / Team Rot".
   *
   * Die Wahl steht im Spielmodus-Block oben (wie im gewohnten Startmenue) und
   * entscheidet, ob der Server Teams verteilt. Sie gilt beim Oeffnen eines
   * eigenen Raums; laufende Raeume behalten ihren Modus.
   */
  public buildModeButtons(): void {
    this.overlay.modeRow.replaceChildren();

    for (const id of GAME_MODE_IDS) {
      const mode = GAME_MODES[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip';
      button.title = mode.hint;
      button.dataset.mode = id;

      const name = document.createElement('strong');
      name.textContent = mode.name;
      const detail = document.createElement('span');
      detail.textContent = id === 'team' ? 'Blau gegen Rot' : 'Ohne Teams';

      button.append(name, detail);
      button.addEventListener('click', () => {
        this.overlay.gameMode = id;
        this.overlay.joinOverlayFlow.refresh();
      });

      this.overlay.modeButtons.set(id, button);
      this.overlay.modeRow.append(button);
    }
  }

  /**
   * Team-Wahl im Teammodus: automatisch (Ausgleich), fest Blau oder fest Rot.
   *
   * Sie steht im gewohnten Spielmodus-Block oben und ist nur im Teammodus
   * bedienbar. Der Modus selbst gilt beim Oeffnen eines eigenen Raums -
   * laufende Raeume behalten ihren eigenen.
   */
  public buildTeamButtons(): void {
    this.overlay.teamRow.replaceChildren();

    const choices: Array<{ id: TeamChoice; label: string; accent: string }> = [
      { id: 'auto', label: 'Auto', accent: '#94a3b8' },
      { id: 'blue', label: TEAMS.blue.name, accent: TEAMS.blue.css },
      { id: 'red', label: TEAMS.red.name, accent: TEAMS.red.css },
    ];

    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip compact';
      button.title =
        choice.id === 'auto'
          ? 'Der Server verteilt dich auf das kleinere Team'
          : `Fest in ${choice.label} spielen`;
      button.dataset.team = choice.id;
      button.style.setProperty('--accent', choice.accent);

      const name = document.createElement('strong');
      name.textContent = choice.label;
      button.append(name);

      button.addEventListener('click', () => {
        this.overlay.team = choice.id;
        this.overlay.joinOverlayFlow.refresh();
      });

      this.overlay.teamButtons.set(choice.id, button);
      this.overlay.teamRow.append(button);
    }
  }

  /** Formular des eigenen Raums: nur die Rundenart - Modus und Team stehen oben. */
  public buildRoundButtons(): void {
    this.overlay.createRoundRow.replaceChildren();

    const rounds: Array<{ id: 'limit' | 'endless'; label: string; detail: string; hint: string }> = [
      {
        id: 'limit',
        label: 'Kill-Limit',
        detail: 'bis 15 / 25 Kills',
        hint: 'Runde endet bei 15 bzw. 25 Kills',
      },
      {
        id: 'endless',
        label: 'Endlos',
        detail: 'kein Zeitlimit',
        hint: 'Kein Zeitlimit, die Karte bleibt stehen',
      },
    ];

    for (const round of rounds) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'look-chip';
      button.title = round.hint;
      button.dataset.round = round.id;

      const name = document.createElement('strong');
      name.textContent = round.label;
      const detail = document.createElement('span');
      detail.textContent = round.detail;

      button.append(name, detail);
      button.addEventListener('click', () => {
        this.overlay.createEndless = round.id === 'endless';
        this.overlay.joinOverlayFlow.refresh();
      });

      this.overlay.createRoundButtons.set(round.id, button);
      this.overlay.createRoundRow.append(button);
    }
  }
}
