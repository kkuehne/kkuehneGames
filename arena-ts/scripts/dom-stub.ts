/**
 * Minimaler DOM-Ersatz fuer die Modelltests ohne Browser.
 *
 * Die Waffen- und Truhen-Modelle zeichnen ihre Texturen auf ein Canvas.
 * `installDomStub()` beantwortet genau die Aufrufe, die dafuer noetig sind -
 * mehr nicht. Muss **vor** dem Import der Client-Module laufen.
 */
const noop = (): undefined => undefined;

const contextStub = new Proxy(
  {
    canvas: { width: 256, height: 256 },
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    measureText: () => ({ width: 10 }),
    putImageData: noop,
  },
  { get: (target, key) => (key in target ? (target as Record<string | symbol, unknown>)[key] : noop) }
);

const canvasStub = (): unknown => ({
  width: 0,
  height: 0,
  getContext: () => contextStub,
  style: {},
  addEventListener: noop,
  removeEventListener: noop,
});

export function installDomStub(): void {
  (globalThis as unknown as { document: unknown }).document = {
    createElement: canvasStub,
    createElementNS: canvasStub,
    body: { appendChild: noop, removeChild: noop },
  };
  (globalThis as unknown as { window: unknown }).window = {
    devicePixelRatio: 1,
    innerWidth: 1600,
    innerHeight: 900,
    addEventListener: noop,
    removeEventListener: noop,
  };
}
