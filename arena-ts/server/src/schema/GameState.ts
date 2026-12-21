/**
 * Die Schema-Klassen des Servers.
 *
 * Sie sind in `shared/` definiert, weil der Client dieselben Typen liest.
 * Dieser Re-Export haelt den Server-Code kurz und macht klar, was der Raum
 * nach aussen schickt.
 */

export {
  GameState,
  Player,
  WeaponSlot,
  Projectile,
  Barrel,
  BuildingPieceSchema,
  LootItemSchema,
  LootChestSchema,
  TeamPack,
} from '@arena/shared/schema/GameState';
