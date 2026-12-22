import { CombatEvents } from './network/CombatEvents.ts';
import { LootEvents } from './network/LootEvents.ts';
import { MatchEvents } from './network/MatchEvents.ts';
import { SkillEvents } from './network/SkillEvents.ts';
import { WorldEvents } from './network/WorldEvents.ts';

import type { GameApp } from './GameApp.ts';
import type { Room } from 'colyseus.js';
import type { GameState } from '@arena/shared/schema/GameState';

/**
 * GameNetworkBridge - verdrahtet die Server-Nachrichten mit den Handlern.
 *
 * Die Handler selbst liegen nach Domaene getrennt in `core/network/`
 * (CombatEvents, MatchEvents, LootEvents, SkillEvents). Hier steht nur die
 * Zuordnung Ereignis -> Methode, nach Domaene gruppiert.
 */
export class GameNetworkBridge {
  private readonly combat = new CombatEvents(this.app);
  private readonly match = new MatchEvents(this.app);
  private readonly loot = new LootEvents(this.app);
  private readonly skills = new SkillEvents(this.app);
  private readonly world = new WorldEvents(this.app);

  constructor(private readonly app: GameApp) {}

  /**
   * Alle Server-Nachrichten anhaengen.
   *
   * Laeuft nach jedem Beitritt erneut: die Handler haengen am Raum-Objekt im
   * `NetworkManager`, und nach "Raum verlassen" ist das ein neues.
   */
  public hookRoom(room?: Room<GameState>): void {
    const network = this.app.network;
    if (!network) return;

    // Karten-Ereignisse ohne eigene NetworkManager-Methode (Brueckenplanken)
    this.world.hook(room);

    // Treffer, Tod, Explosionen, Schuesse
    network.onHit((message) => this.combat.onHit(message));
    network.onEliminated((message) => this.combat.onEliminated(message));
    network.onRespawned((message) => this.combat.onRespawned(message));
    network.onExplosion((message) => this.combat.onExplosion(message));
    network.onProjectileImpact((message) => this.combat.onProjectileImpact(message));
    network.onWeaponFired((message) => this.combat.onWeaponFired(message));
    network.onHeal((message) => this.combat.onHeal(message));
    network.onFallDamage((message) => this.combat.onFallDamage(message));
    network.onFallLanded((message) => this.combat.onFallLanded(message));
    network.onMedicHeal((message) => this.combat.onMedicHeal(message));

    // Runde, Raum, Servereinstellungen
    network.onMatchEnded((message) => this.match.onMatchEnded(message));
    network.onMatchStarted((message) => this.match.onMatchStarted(message));
    network.onLeave(() => this.match.onLeave());
    network.onRoundStarted((message) => this.match.onRoundStarted(message));
    network.onRoundModeChanged((message) => this.match.onRoundModeChanged(message));
    network.onDifficultyChanged((message) => this.match.onDifficultyChanged(message));
    network.onBotsChanged((message) => this.match.onBotsChanged(message));
    network.onFriendlyFireChanged((message) => this.match.onFriendlyFireChanged(message));
    network.onBuildRejected((message) => this.match.onBuildRejected(message));
    network.onDryFire((message) => this.match.onDryFire(message));
    network.onWeaponAutoSwitched((message) => this.match.onWeaponAutoSwitched(message));

    // Loot, Truhen, Waffen und Rucksack-Faehigkeiten
    network.onLootPicked((message) => this.loot.onLootPicked(message));
    network.onChestOpened(() => this.loot.onChestOpened());
    network.onWeaponLocked((message) => this.loot.onWeaponLocked(message));
    network.onWeaponDropped((message) => this.loot.onWeaponDropped(message));
    network.onWeaponDropDenied((message) => this.loot.onWeaponDropDenied(message));
    network.onWeaponSwapped((message) => this.loot.onWeaponSwapped(message));
    network.onTeamPackPicked((message) => this.loot.onTeamPackPicked(message));
    network.onAbilityUsed((message) => this.loot.onAbilityUsed(message));
    network.onAbilityDenied((message) => this.loot.onAbilityDenied(message));

    // Spezialangriff (Q)
    network.onCharacterSkill((message) => this.skills.onCharacterSkill(message));
    network.onCharacterSkillDenied((message) => this.skills.onCharacterSkillDenied(message));
  }
}
