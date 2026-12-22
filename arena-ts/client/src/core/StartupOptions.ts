import { NETWORK } from '@arena/shared/config/GameConfig';
import {
  DEFAULT_DIFFICULTY,
  isBotDifficultyId,
  type BotDifficultyId,
} from '@arena/shared/ai/BotDifficulty';
import { normalizeSkinConfig, type SkinConfig } from '@arena/shared/customization/SkinConfig';
import {
  normalizeGameMode,
  normalizeTeamChoice,
  type GameModeId,
  type TeamChoice,
} from '@arena/shared/teams/TeamConfig';

/**
 * Start-Optionen aus der URL.
 *
 * `?name=`, `?difficulty=`, `?bots=`, `?seed=`, `?mode=`, `?team=`, `?skin=`,
 * `?accent=`, `?pack=`, `?endless=1`, `?unlock=1`, `?server=ws://...`.
 * Ohne Angabe gewinnt die gespeicherte Wahl oder der Standard.
 *
 * Reine Funktionen ohne Spielzustand - vorher statische Methoden auf GameApp,
 * die beim Auslagern der Raum-Logik einen Import-Zyklus erzeugt haetten.
 */

function param(key: string): string | null {
  return new URLSearchParams(window.location.search).get(key);
}

export function resolveDifficulty(): BotDifficultyId {
  const configured = param('difficulty');
  return isBotDifficultyId(configured) ? configured : DEFAULT_DIFFICULTY;
}

/** Botzahl aus der URL (?bots=0 fuer Tests ohne KI). */
export function resolveBotCount(): number | undefined {
  const configured = param('bots');
  if (configured === null) return undefined;

  const parsed = Number(configured);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : undefined;
}

/** Nur fuer automatisierte Pruefungen: ?unlock=1 gibt alle Waffen frei. */
export function resolveUnlockAll(): boolean | undefined {
  const configured = param('unlock');
  if (configured === null) return undefined;
  return configured === '1' || configured === 'true';
}

/** Feste Karte: ?seed=12345 (sonst wuerfelt der Server). */
export function resolveSeed(): number | undefined {
  const configured = param('seed');
  if (configured === null) return undefined;

  const parsed = Number(configured);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}

/**
 * Endlosmodus aus der URL: `?endless=1` (auch `?round=endless`).
 *
 * Ohne Angabe bleibt der normale Rundentimer von vier Minuten.
 */
export function resolveEndless(): boolean {
  if (param('round') === 'endless') return true;

  const configured = param('endless');
  return configured === '1' || configured === 'true';
}

/**
 * Look aus der URL: ?skin=cyber&accent=yellow&pack=none.
 * Ohne Angabe bleibt der gespeicherte Look (localStorage) stehen.
 */
export function resolveLook(saved: SkinConfig): SkinConfig {
  return normalizeSkinConfig({
    skinId: param('skin') ?? saved.skinId,
    accentColor: param('accent') ?? saved.accentColor,
    backpackId: param('pack') ?? saved.backpackId,
  });
}

/**
 * Spielmodus aus der URL: ?mode=team (auch ?mode=ffa).
 * Ohne Angabe bleibt die Wahl aus dem Startmenue (localStorage).
 */
export function resolveGameMode(): GameModeId | undefined {
  const configured = param('mode');
  if (configured === null) return undefined;
  return normalizeGameMode(configured);
}

/** Team-Wahl aus der URL: ?team=blue|red|auto. */
export function resolveTeam(): TeamChoice | undefined {
  const configured = param('team');
  if (configured === null) return undefined;
  return normalizeTeamChoice(configured);
}

/** Server-Adresse: VITE_SERVER_URL, ?server=ws://..., sonst der lokale Port. */
export function resolveServerUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (configured) return configured;

  // Test- und Sonderbetrieb: ?server=ws://127.0.0.1:2568
  const fromQuery = param('server');
  if (fromQuery && /^wss?:\/\//.test(fromQuery)) return fromQuery;

  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${protocol}://${window.location.hostname}:${NETWORK.port}`;
}
