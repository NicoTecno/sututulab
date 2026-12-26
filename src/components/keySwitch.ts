import type { IgnitionPosition, SimState } from '../simulation/types';
import { el } from './dom';

const ANGLE: Record<IgnitionPosition, number> = { off: -48, on: 0, start: 44 };

/**
 * Tambor de llave de encendido: OFF · ON (contacto) · START (momentáneo).
 * - Clic en OFF / ON: gira la llave a esa posición.
 * - Mantener START (mouse o tecla E/Enter): acciona el burro; al soltar vuelve a ON
 *   por resorte, como una llave real.
 */
export class KeySwitch {
  readonly root: HTMLElement;
  private key: HTMLElement;
  private buttons = {} as Record<IgnitionPosition, HTMLButtonElement>;
  private holding = false;
  private current: IgnitionPosition = 'off';

  constructor(private onSet: (pos: IgnitionPosition) => void) {
    this.key = el('div', { class: 'ks-key' }, el('span', { class: 'ks-blade' }), el('span', { class: 'ks-bow' }));
    const dial = el('div', { class: 'ks-dial' }, this.key);

    const mk = (pos: IgnitionPosition, label: string, hint: string) => {
      const b = el('button', { type: 'button', class: `ks-btn ks-${pos}`, title: hint }, label);
      this.buttons[pos] = b;
      return b;
    };
    const off = mk('off', 'OFF', 'Apagar (I)');
    const on = mk('on', 'ON', 'Contacto (I)');
    const start = mk('start', 'START', 'Mantener para arrancar (E / Enter)');

    off.addEventListener('click', () => {
      off.blur();
      this.onSet('off');
    });
    on.addEventListener('click', () => {
      on.blur();
      if (this.current === 'off') this.onSet('on');
    });
    start.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      start.setPointerCapture(e.pointerId);
      this.holding = true;
      // Desde OFF, la llave primero pasa por contacto; hay que volver a mantener START.
      this.onSet(this.current === 'off' ? 'on' : 'start');
    });
    const release = () => {
      if (!this.holding) return;
      this.holding = false;
      start.blur();
      if (this.current === 'start') this.onSet('on');
    };
    start.addEventListener('pointerup', release);
    start.addEventListener('pointercancel', release);
    start.addEventListener('lostpointercapture', release);

    this.root = el(
      'div',
      { class: 'keyswitch', role: 'group', ariaLabel: 'Llave de encendido' },
      dial,
      el('div', { class: 'ks-buttons' }, off, on, start),
    );
    this.render('off');
  }

  update(s: SimState): void {
    if (s.ignition !== this.current) this.render(s.ignition);
  }

  private render(pos: IgnitionPosition): void {
    this.current = pos;
    this.key.style.transform = `rotate(${ANGLE[pos]}deg)`;
    this.root.dataset.pos = pos;
    for (const [p, b] of Object.entries(this.buttons)) b.classList.toggle('active', p === pos);
  }
}
