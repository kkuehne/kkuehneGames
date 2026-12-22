import { GameApp } from './core/GameApp.ts';
import './style.css';
import './styles/hud.css';
import './styles/lobby.css';
import './styles/lobby-chips.css';

/**
 * Einstiegspunkt des Clients.
 *
 * Bewusst minimal: alles Weitere passiert in GameApp und den Klassen, die sie
 * zusammensetzt.
 */
const app = new GameApp();

void app.start().catch((error: unknown) => {
  console.error('Start fehlgeschlagen:', error);
});
