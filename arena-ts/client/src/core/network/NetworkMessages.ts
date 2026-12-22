import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

/**
 * Nachrichten-Vertraege der Server-Ereignisse, die im NetworkManager nur als
 * Inline-Typen stehen.
 *
 * Die Handler in `core/network/` brauchen benannte Typen; die Signatur im
 * NetworkManager bleibt unveraendert (strukturell identisch, der Typecheck
 * prueft die Zuordnung beim Verdrahten in GameNetworkBridge).
 */

export type {
  EliminatedMessage,
  ExplosionMessage,
  HitMessage,
  MatchEndedMessage,
  ProjectileImpactMessage,
  RespawnedMessage,
  WeaponFiredMessage,
} from '../NetworkManager.ts';

/** Bauteil abgelehnt (Grund als Kurzschlussel, siehe BUILD_REJECTION_LABELS). */
export interface BuildRejectedMessage {
  reason: string;
}

export interface BotsChangedMessage {
  count: number;
}

export interface RoundModeChangedMessage {
  endless: boolean;
  roundEndsAt: number;
}

export interface FriendlyFireChangedMessage {
  friendlyFire: boolean;
}

export interface DryFireMessage {
  weaponId: WeaponId;
}

export interface WeaponAutoSwitchedMessage {
  weaponId: WeaponId;
  reason: string;
}

export interface WeaponDroppedMessage {
  weaponId: WeaponId;
  ammo: number;
  reserve: number;
  slot: number;
}

export interface WeaponDropDeniedMessage {
  reason: string;
}

export interface WeaponSwappedMessage {
  weaponId: WeaponId;
  droppedCount: number;
}

export interface WeaponLockedMessage {
  weaponId: WeaponId;
}

export interface LootPickedMessage {
  playerId: string;
  playerName: string;
  kind: string;
  label: string;
  rarity: string;
  color: number;
}

export interface ChestOpenedMessage {
  id: string;
  x: number;
  y: number;
  z: number;
}

export interface DifficultyChangedMessage {
  id: string;
  name: string;
  byId: string;
}

export interface MatchStartedMessage {
  round: number;
  seed: number;
  roundEndsAt: number;
}

export interface RoundStartedMessage {
  seed: number;
  round: number;
}

export interface HealMessage {
  id: string;
  hp: number;
  amount: number;
  byId: string;
  byName: string;
  passive?: boolean;
}

export interface FallDamageMessage {
  id: string;
  damage: number;
  fallDistance: number;
  safeHeight: number;
}

export interface FallLandedMessage {
  id: string;
  fallDistance: number;
  exempt: string;
}

export interface TeamPackPickedMessage {
  packId: string;
  kind: string;
  playerId: string;
  playerName: string;
  label: string;
}

export interface MedicHealMessage {
  fromId: string;
  toId: string;
  x: number;
  y: number;
  z: number;
  amount: number;
}

export interface AbilityUsedMessage {
  id: string;
  name: string;
  kind: string;
  label: string;
  cooldownMs: number;
  x: number;
  y: number;
  z: number;
}

export interface AbilityDeniedMessage {
  reason: 'cooldown' | 'passiv';
  remainingMs?: number;
  label?: string;
}

export interface CharacterSkillDeniedMessage {
  reason: 'cooldown' | 'ended' | 'dead';
  remainingMs?: number;
  label?: string;
}
