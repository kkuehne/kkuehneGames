/**
 * Kleine DOM-Helfer fuer das HUD.
 *
 * `requireElement` holt ein Element ueber seine id und wirft, wenn es fehlt:
 * ein Tippfehler im Markup soll sofort auffallen statt still nichts anzuzeigen.
 */
export function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`HUD-Element #${id} fehlt im Markup`);
  return element;
}
