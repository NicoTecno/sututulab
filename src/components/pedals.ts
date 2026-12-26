import type { InputController } from '../simulation/input';
import type { SimState } from '../simulation/types';
import { el } from './dom';

type PedalKey = 'clutch' | 'brake' | 'throttle';

interface PedalView {
  root: HTMLElement;
  fill: HTMLElement;
  value: HTMLElement;
}

/** Tres pedales con barra de nivel; también se pueden mantener presionados con el mouse. */
export class Pedals {
  readonly root: HTMLElement;
  private views = {} as Record<PedalKey, PedalView>;
  private auto: HTMLElement;

  constructor(input: InputController) {
    this.root = el('div', { class: 'pedals' });
    const defs: Array<[PedalKey, string, string]> = [
      ['clutch', 'Embrague', 'Espacio'],
      ['brake', 'Freno', 'S'],
      ['throttle', 'Acelerador', 'W'],
    ];
    for (const [key, label, hint] of defs) {
      const fill = el('div', { class: 'pedal-fill' });
      const value = el('span', { class: 'pedal-value' }, '0%');
      const bar = el('div', { class: 'pedal-bar' }, fill);
      const root = el(
        'div',
        { class: `pedal pedal-${key}`, title: `${label} (${hint}) — también se puede mantener con el mouse` },
        bar,
        el('div', { class: 'pedal-label' }, label),
        el('kbd', {}, hint),
        value,
      );
      const press = (v: boolean) => (e: PointerEvent) => {
        e.preventDefault();
        input.setVirtual(key, v);
        root.classList.toggle('held', v);
      };
      root.addEventListener('pointerdown', (e) => {
        root.setPointerCapture(e.pointerId);
        press(true)(e);
      });
      root.addEventListener('pointerup', press(false));
      root.addEventListener('pointercancel', press(false));
      this.views[key] = { root, fill, value };
      this.root.append(root);
    }
    this.auto = el('div', { class: 'pedal-auto' }, 'Embrague automático');
    this.auto.hidden = true;
    this.root.append(this.auto);
  }

  setClutchless(on: boolean): void {
    this.auto.hidden = !on;
    this.views.clutch.root.classList.toggle('disabled', on);
  }

  update(s: SimState): void {
    this.set('clutch', s.clutchPedal);
    this.set('brake', s.brake);
    this.set('throttle', s.throttle);
  }

  private set(key: PedalKey, v: number): void {
    const view = this.views[key];
    view.fill.style.transform = `scaleY(${v.toFixed(3)})`;
    view.value.textContent = `${Math.round(v * 100)}%`;
  }
}
