import {
  WEAPON_SHORT_NAMES,
  getWeaponStats,
} from '@arena/shared/weapons/WeaponTypes';
import {
  BUILD_ORDER,
  getPieceConfig,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { requireElement } from './dom.ts';
import type { WeaponSlotInfo } from './HudTypes.ts';

/**
 * InventoryBarWidget - Teil des HUD (aus Hud.ts ausgelagert, gleiche Logik).
 */
export class InventoryBarWidget {
  private readonly weaponPanel: HTMLElement;
  private readonly weaponName: HTMLElement;
  private readonly ammoCurrent: HTMLElement;
  private readonly ammoMax: HTMLElement;
  private readonly ammoReserve: HTMLElement;
  private readonly ammoWarning: HTMLElement;
  private readonly reloadFill: HTMLElement;
  private noAmmoTimer = 0;
  private lastWeaponSignature = '';
  private readonly weaponSlots: HTMLElement;
  /** Bau-Slots: erscheinen waehrend der Bau-Vorschau statt der Waffen */
  private readonly buildSlots: HTMLElement;
  /** Welche Leiste unten rechts steht gerade? */
  private slotsMode: 'weapons' | 'build' = 'weapons';
  private lastBuildSlot: BuildPieceType | null = null;
  private lastSlotsSignature = '';
  private readonly backpackPanel: HTMLElement;
  private readonly backpackName: HTMLElement;
  private readonly backpackCooldown: HTMLElement;
  private readonly backpackCooldownLabel: HTMLElement;
  private readonly backpackFill: HTMLElement;
  private readonly backpackKey: HTMLElement;
  private lastBackpackSignature = '';
  private readonly skillPanel: HTMLElement;
  private readonly skillIcon: HTMLElement;
  private readonly skillName: HTMLElement;
  private readonly skillCooldownLabel: HTMLElement;
  private readonly skillFill: HTMLElement;
  private lastSkillSignature = '';
  /** true = [Q] war beim letzten Frame schon bereit (Aufleuchten nur einmal) */
  private lastSkillReady = true;
  private readonly heatBar: HTMLElement;
  private readonly heatFill: HTMLElement;
  private readonly scopeOverlay: HTMLElement;
  private scopeActive = false;

  constructor() {
    this.weaponPanel = requireElement('weaponPanel');
    this.weaponName = requireElement('weaponName');
    this.ammoCurrent = requireElement('ammoCurrent');
    this.ammoMax = requireElement('ammoMax');
    this.ammoReserve = requireElement('ammoReserve');
    this.ammoWarning = requireElement('ammoWarning');
    this.reloadFill = requireElement('reloadFill');
    this.weaponSlots = requireElement('weaponSlots');
    this.buildSlots = requireElement('buildSlots');
    this.backpackPanel = requireElement('backpackPanel');
    this.backpackName = requireElement('backpackName');
    this.backpackCooldown = requireElement('backpackCooldown');
    this.backpackCooldownLabel = requireElement('backpackCooldownLabel');
    this.backpackFill = requireElement('backpackFill');
    this.backpackKey = requireElement('backpackKey');
    this.skillPanel = requireElement('skillPanel');
    this.skillIcon = requireElement('skillIcon');
    this.skillName = requireElement('skillName');
    this.skillCooldownLabel = requireElement('skillCooldownLabel');
    this.skillFill = requireElement('skillFill');
    this.heatBar = requireElement('heatBar');
    this.heatFill = requireElement('heatFill');
    this.scopeOverlay = requireElement('scope');

    // Bau-Slots einmal aufbauen - sie werden beim Rechtsklick nur eingeblendet
    this.renderBuildSlots();
  }

  /** Waffenname, Munition und Nachladefortschritt anzeigen. */
  public setWeapon(info: {
    name: string;
    ammo: number;
    reserveAmmo: number;
    magazineSize: number;
    infiniteAmmo: boolean;
    isReloading: boolean;
    reloadEndsAt: number;
    reloadDurationMs: number;
  }): void {
    const signature = `${info.name}|${info.ammo}|${info.reserveAmmo}|${info.magazineSize}|${info.infiniteAmmo ? 1 : 0}|${info.isReloading}`;

    if (signature !== this.lastWeaponSignature) {
      this.lastWeaponSignature = signature;
      this.weaponName.textContent = info.name;
      this.ammoCurrent.textContent = info.infiniteAmmo ? '∞' : String(info.ammo);
      this.ammoMax.textContent = info.infiniteAmmo ? '' : ` / ${info.magazineSize}`;
      this.ammoReserve.textContent =
        info.infiniteAmmo || info.reserveAmmo <= 0 ? '' : `+${info.reserveAmmo}`;
      this.weaponPanel.classList.toggle('reloading', info.isReloading);
      const empty = !info.infiniteAmmo && info.ammo === 0 && info.reserveAmmo === 0;
      this.weaponPanel.classList.toggle('empty', empty && !info.isReloading);

      // Nach dem Wechsel auf eine geladene Waffe verschwindet die Warnung.
      if (info.infiniteAmmo || info.ammo > 0 || info.reserveAmmo > 0) {
        this.clearNoAmmo();
      }
    }

    if (info.isReloading && info.reloadEndsAt > 0 && info.reloadDurationMs > 0) {
      const remaining = Math.max(0, info.reloadEndsAt - Date.now());
      const progress = 1 - remaining / info.reloadDurationMs;
      this.reloadFill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
    } else {
      this.reloadFill.style.width = '0%';
    }
  }

  /** Rote Warnung "KEINE MUNITION!" einblenden. */
  public showNoAmmo(): void {
    this.weaponPanel.classList.add('no-ammo');
    this.ammoWarning.classList.remove('hidden');

    window.clearTimeout(this.noAmmoTimer);
    this.noAmmoTimer = window.setTimeout(() => this.clearNoAmmo(), 1300);
  }

  private clearNoAmmo(): void {
    window.clearTimeout(this.noAmmoTimer);
    this.noAmmoTimer = 0;
    this.weaponPanel.classList.remove('no-ammo');
    this.ammoWarning.classList.add('hidden');
  }

/**
   * Waffen-Slots 1-5 unter der aktuellen Waffe.
   *
   * Jeder Slot zeigt seine Waffe (auch doppelt - zwei Schrotflinten sind zwei
   * Slots); leere Slots stehen als "-". Nur der aktive Slot zeigt Munition,
   * denn der Server haelt Munition fuer die Waffe in der Hand.
   */
  public setWeaponSlots(info: WeaponSlotInfo): void {
    const signature = `${info.slots.join(',')}|${info.activeSlot}|${info.ammo}|${info.reserveAmmo}|${info.magazineSize}`;
    if (signature === this.lastSlotsSignature) return;
    this.lastSlotsSignature = signature;

    // Waehrend der Bau-Vorschau stehen unten rechts die Bau-Slots - Inhalt
    // trotzdem aktualisieren, damit nach dem Loslassen alles sofort stimmt.
    if (this.slotsMode === 'build') return;

    this.weaponSlots.replaceChildren(
      ...info.slots.map((id, index) => {
        const active = index === info.activeSlot;
        const stats = id ? getWeaponStats(id) : null;
        const slot = document.createElement('div');
        slot.className = 'weapon-slot';
        slot.setAttribute('role', 'listitem');
        slot.title = stats ? `${stats.name} (Taste ${index + 1})` : `Leer (Taste ${index + 1})`;
        if (active) slot.classList.add('active');
        if (!id) slot.classList.add('locked');

        const key = document.createElement('span');
        key.className = 'slot-key';
        key.textContent = String(index + 1);

        const name = document.createElement('span');
        name.className = 'slot-name';
        name.textContent = id ? WEAPON_SHORT_NAMES[id] : '-';

        slot.append(key, name);

        if (active && stats) {
          const ammo = document.createElement('span');
          ammo.className = 'slot-ammo';
          ammo.textContent = stats.infiniteAmmo ? '\u221e' : `${info.ammo}/${info.magazineSize}`;
          slot.append(ammo);

          if (!stats.infiniteAmmo && info.reserveAmmo > 0) {
            const reserve = document.createElement('span');
            reserve.className = 'slot-reserve';
            reserve.textContent = `+${info.reserveAmmo}`;
            slot.append(reserve);
          }
        }

        return slot;
      })
    );
  }

  /**
   * Kontextsensitive Leiste unten rechts.
   *
   * `null` = Waffen-Slots. Mit einem Bauteil = die drei **Bau-Slots** mit
   * isometrischem Icon; der aktive bekommt den gruenen Rahmen.
   */
  public setBuildSlots(active: BuildPieceType | null): void {
    const mode = active === null ? 'weapons' : 'build';

    if (mode !== this.slotsMode) {
      this.slotsMode = mode;
      this.weaponSlots.classList.toggle('hidden', mode === 'build');
      this.buildSlots.classList.toggle('hidden', mode !== 'build');
    }

    if (active === null || active === this.lastBuildSlot) return;
    this.lastBuildSlot = active;

    for (const slot of [...this.buildSlots.children]) {
      slot.classList.toggle('active', slot.getAttribute('data-piece') === active);
    }
  }

  /** Die drei Bau-Slots einmal aufbauen (Icon + Name + Taste). */
  private renderBuildSlots(): void {
    this.buildSlots.replaceChildren(
      ...BUILD_ORDER.map((type, index) => {
        const config = getPieceConfig(type);
        const slot = document.createElement('div');
        slot.className = 'build-slot';
        slot.setAttribute('role', 'listitem');
        slot.setAttribute('data-piece', type);
        slot.title = `${config.name} (Taste ${index + 1})`;

        const key = document.createElement('span');
        key.className = 'slot-key';
        key.textContent = String(index + 1);

        const icon = document.createElement('span');
        icon.innerHTML = InventoryBarWidget.buildPieceIcon(type);

        const name = document.createElement('span');
        name.className = 'slot-name';
        name.textContent = config.name;

        slot.append(key, icon, name);
        return slot;
      })
    );
  }

  /**
   * Isometrisches Miniatur-Icon eines Bauteils (SVG, drei Flächen).
   *
   * Reines Markup ohne Three.js: Wand als hohe Platte, Boden als flache
   * Scheibe, Rampe als Keil - jeweils mit heller Deckflaeche und zwei
   * dunkleren Seiten, damit es plastisch aussieht.
   */
  private static buildPieceIcon(type: BuildPieceType): string {
    if (type === 'wall') {
      return (
        '<svg viewBox="0 0 32 32" aria-hidden="true">' +
        '<polygon points="8,11 20,6 20,26 8,31" fill="#94a3b8"/>' +
        '<polygon points="8,11 20,6 26,9 14,14" fill="#e2e8f0"/>' +
        '<polygon points="20,6 26,9 26,29 20,26" fill="#64748b"/>' +
        '</svg>'
      );
    }

    if (type === 'floor') {
      return (
        '<svg viewBox="0 0 32 32" aria-hidden="true">' +
        '<polygon points="16,7 29,14 16,21 3,14" fill="#e2e8f0"/>' +
        '<polygon points="3,14 16,21 16,25 3,18" fill="#64748b"/>' +
        '<polygon points="16,21 29,14 29,18 16,25" fill="#94a3b8"/>' +
        '</svg>'
      );
    }

    return (
      '<svg viewBox="0 0 32 32" aria-hidden="true">' +
      '<polygon points="4,27 28,27 28,19" fill="#64748b"/>' +
      '<polygon points="4,27 28,19 22,8 2,18" fill="#e2e8f0"/>' +
      '<polygon points="2,18 22,8 22,11 2,21" fill="#94a3b8"/>' +
      '</svg>'
    );
  }

  /**
   * Rucksack-Panel: gewaehlter Rucksack und [F]-Countdown.
   *
   * Der Balken zeigt den Fortschritt **zur Bereitschaft** - leer direkt nach
   * dem Einsatz, voll wenn [F] wieder wirkt. So ist die Anzeige ein Ladebalken
   * und kein schrumpfender Rest. Der Passiv-Bonus steht nicht mehr als
   * abgeschnittene Zeile im Panel, sondern im Tooltip.
   */
  public setBackpack(info: {
    name: string;
    color: string;
    passive: string;
    hasAbility: boolean;
    cooldownRemainingMs: number;
    cooldownMs: number;
    teamGliderBuff: boolean;
  }): void {
    const remaining = Math.max(0, Math.round(info.cooldownRemainingMs / 100) / 10);
    const ready = remaining <= 0;
    const signature = `${info.name}|${info.passive}|${info.hasAbility}|${ready ? 0 : Math.ceil(remaining)}|${info.teamGliderBuff}`;
    if (signature === this.lastBackpackSignature) return;
    this.lastBackpackSignature = signature;

    this.backpackPanel.style.setProperty('--pack-color', info.color);
    this.backpackName.textContent = info.name;
    this.backpackName.style.color = info.color;
    this.backpackPanel.title = info.teamGliderBuff
      ? `${info.passive} · Team-Gleiter aktiv`
      : info.passive;

    this.backpackPanel.classList.toggle('ready', ready && info.hasAbility);
    this.backpackPanel.classList.toggle('cooldown', !ready);
    this.backpackPanel.classList.toggle('passive', !info.hasAbility);

    this.backpackKey.textContent = 'F';
    if (!info.hasAbility) {
      this.backpackCooldownLabel.textContent = 'passiv';
      this.backpackFill.style.width = '100%';
      return;
    }

    if (ready) {
      this.backpackCooldownLabel.textContent = 'bereit';
      this.backpackFill.style.width = '100%';
      return;
    }

    const total = Math.max(1, info.cooldownMs);
    const progress = 1 - Math.max(0, info.cooldownRemainingMs) / total;
    this.backpackCooldownLabel.textContent = `${remaining.toFixed(1)} s`;
    this.backpackFill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
  }

  /**
   * [Q]-Widget: Icon, Name und Live-Countdown des Spezialangriffs.
   *
   * Rueckgabe `true` genau in dem Frame, in dem der Angriff wieder bereit
   * wird - der Aufrufer spielt dann den Klick-Sound. Das Aufleuchten selbst
   * macht die CSS-Klasse `ready` (Puls-Animation). Die Wirkung des Angriffs
   * beschreibt der Tooltip - im Panel bleiben nur Name und Taste.
   */
  public setSkill(info: {
    name: string;
    icon: string;
    description: string;
    cooldownRemainingMs: number;
    cooldownMs: number;
  }): boolean {
    const remaining = Math.max(0, info.cooldownRemainingMs);
    const ready = remaining <= 50;
    const becameReady = ready && !this.lastSkillReady;
    this.lastSkillReady = ready;

    const signature = `${info.name}|${info.icon}|${info.description}`;
    if (signature !== this.lastSkillSignature) {
      this.lastSkillSignature = signature;
      this.skillIcon.textContent = info.icon;
      this.skillName.textContent = info.name;
      this.skillPanel.title = `${info.name} (Q) - ${info.description}`;
    }

    const total = Math.max(1, info.cooldownMs);
    const progress = ready ? 1 : 1 - remaining / total;
    this.skillFill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
    this.skillCooldownLabel.textContent = ready
      ? 'bereit'
      : `${(remaining / 1000).toFixed(1)} s`;
    this.skillPanel.classList.toggle('ready', ready);
    this.skillPanel.classList.toggle('cooldown', !ready);

    return becameReady;
  }

  /** Minigun-Hitze unter dem Fadenkreuz (0..1, Ueberhitzung hebt hervor). */
  public setHeat(heat: number, overheated: boolean): void {
    const value = Math.max(0, Math.min(1, heat));
    const visible = overheated || value > 0.01;

    this.heatBar.classList.toggle('hidden', !visible);
    this.heatBar.classList.toggle('overheated', overheated);
    this.heatFill.style.width = `${Math.round((overheated ? 1 : value) * 100)}%`;
  }

  /** Zielfernrohr-Overlay (Scharfschuetze, Shift). */
  public setScope(active: boolean): void {
    if (active === this.scopeActive) return;
    this.scopeActive = active;
    this.scopeOverlay.classList.toggle('hidden', !active);
  }
}
