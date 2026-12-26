import type { VehicleConfig } from '../vehicles/types';
import { el } from './dom';

/** Lista de autos como tarjetas seleccionables, con sus rasgos mecánicos/acústicos. */
export class VehicleSelector {
  readonly root: HTMLElement;
  private cards = new Map<string, HTMLButtonElement>();

  constructor(vehicles: VehicleConfig[], onSelect: (v: VehicleConfig) => void) {
    this.root = el('div', { class: 'vehicle-list', role: 'listbox', ariaLabel: 'Seleccionar auto' });
    vehicles.forEach((v, i) => {
      const card = el(
        'button',
        { class: 'vehicle-card', type: 'button', role: 'option', title: `${v.subtitle} — ${v.description}` },
        el('div', { class: 'vehicle-head' }, el('span', { class: 'vehicle-idx' }, String(i + 1).padStart(2, '0')), el('strong', {}, v.name)),
        el('div', { class: 'vehicle-sub' }, v.subtitle),
        el('div', { class: 'vehicle-tags' }, ...v.tags.map((t) => el('span', { class: 'tag' }, t))),
        el('p', { class: 'vehicle-desc' }, v.description),
        el(
          'div',
          { class: 'vehicle-specs' },
          el('span', {}, `${v.engine.layout}`),
          el('span', {}, `${v.engine.redlineRpm} rpm`),
          el('span', {}, v.transmission.label),
        ),
      );
      card.addEventListener('click', () => {
        card.blur();
        onSelect(v);
      });
      this.cards.set(v.id, card);
      this.root.append(card);
    });
  }

  setActive(id: string): void {
    for (const [cid, card] of this.cards) {
      const on = cid === id;
      card.classList.toggle('active', on);
      card.setAttribute('aria-selected', String(on));
    }
  }
}
