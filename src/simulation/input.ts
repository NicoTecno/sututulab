import type { Pedals } from './types';

export type InputAction =
  /** Contacto: alterna OFF ↔ ON. */
  | { type: 'ignitionToggle' }
  /** Llave en START mientras se mantiene (E / Enter). */
  | { type: 'startKey'; down: boolean }
  | { type: 'mute' }
  | { type: 'debug' }
  | { type: 'gear'; gear: number };

/**
 * Entrada del conductor: teclado (W acelerador, S freno, Espacio embrague,
 * Shift = soltado progresivo) más pedales "virtuales" que la UI puede accionar
 * con el mouse. Se lee con `read()` una vez por frame.
 */
export class InputController {
  private down = new Set<string>();
  private virtual = { throttle: false, brake: false, clutch: false };
  private listeners: Array<(a: InputAction) => void> = [];
  private disposers: Array<() => void> = [];

  constructor(target: Window = window) {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTextEntry(e.target)) return;
      if (e.code === 'Space') e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      const action = this.actionFor(e);
      if (action) this.emit(action);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') e.preventDefault();
      this.down.delete(e.code);
      if (e.code === 'KeyE' || e.code === 'Enter') this.emit({ type: 'startKey', down: false });
    };
    const onBlur = () => {
      if (this.down.has('KeyE') || this.down.has('Enter')) this.emit({ type: 'startKey', down: false });
      this.down.clear();
      this.virtual = { throttle: false, brake: false, clutch: false };
    };
    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    target.addEventListener('blur', onBlur);
    this.disposers.push(
      () => target.removeEventListener('keydown', onKeyDown),
      () => target.removeEventListener('keyup', onKeyUp),
      () => target.removeEventListener('blur', onBlur),
    );
  }

  private actionFor(e: KeyboardEvent): InputAction | null {
    switch (e.code) {
      case 'KeyE':
      case 'Enter':
        return { type: 'startKey', down: true };
      case 'KeyI':
        return { type: 'ignitionToggle' };
      case 'KeyM':
        return { type: 'mute' };
      case 'F2':
      case 'Backquote':
        e.preventDefault();
        return { type: 'debug' };
      case 'KeyN':
      case 'Digit0':
      case 'Numpad0':
        return { type: 'gear', gear: 0 };
      case 'KeyR':
        return { type: 'gear', gear: -1 };
      default: {
        const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
        return m ? { type: 'gear', gear: Number(m[1]) } : null;
      }
    }
  }

  onAction(cb: (a: InputAction) => void): void {
    this.listeners.push(cb);
  }

  private emit(a: InputAction): void {
    for (const l of this.listeners) l(a);
  }

  /** Pedales virtuales (clic sostenido en la UI). */
  setVirtual(pedal: 'throttle' | 'brake' | 'clutch', pressed: boolean): void {
    this.virtual[pedal] = pressed;
  }

  read(): Pedals {
    const d = this.down;
    return {
      throttle: d.has('KeyW') || d.has('ArrowUp') || this.virtual.throttle ? 1 : 0,
      brake: d.has('KeyS') || d.has('ArrowDown') || this.virtual.brake ? 1 : 0,
      clutch: d.has('Space') || this.virtual.clutch ? 1 : 0,
      softClutch: d.has('ShiftLeft') || d.has('ShiftRight'),
    };
  }

  dispose(): void {
    for (const d of this.disposers) d();
  }
}

function isTextEntry(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  if (t instanceof HTMLTextAreaElement) return true;
  if (t instanceof HTMLInputElement) return !['range', 'checkbox', 'button', 'radio'].includes(t.type);
  return false;
}
