import type { AudioTuning, Perspective } from '../audio/tuning';
import { el } from './dom';

/** Volumen maestro, mute y perspectiva de escucha (cabina / exterior). */
export class AudioControls {
  readonly root: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private volume: HTMLInputElement;

  constructor(private tuning: AudioTuning) {
    this.volume = el('input', {
      type: 'range',
      min: '0',
      max: '1',
      step: '0.01',
      value: String(tuning.master),
      ariaLabel: 'Volumen',
    });
    this.volume.addEventListener('input', () => {
      tuning.master = Number(this.volume.value);
      if (tuning.muted && tuning.master > 0) this.setMuted(false);
    });
    this.volume.addEventListener('change', () => this.volume.blur());

    this.muteBtn = el('button', { type: 'button', class: 'btn', title: 'Silenciar (M)' }, 'Sonido');
    this.muteBtn.addEventListener('click', () => {
      this.muteBtn.blur();
      this.setMuted(!tuning.muted);
    });

    const persp = el(
      'select',
      { class: 'select', ariaLabel: 'Perspectiva de audio', title: 'Perspectiva de escucha' },
      el('option', { value: 'cabin' }, 'Cabina'),
      el('option', { value: 'outside' }, 'Exterior'),
    );
    persp.value = tuning.perspective;
    persp.addEventListener('change', () => {
      tuning.perspective = persp.value as Perspective;
      persp.blur();
    });

    this.root = el('div', { class: 'audio-controls' }, this.muteBtn, this.volume, persp);
    this.render();
  }

  setMuted(m: boolean): void {
    this.tuning.muted = m;
    this.render();
  }

  toggleMute(): void {
    this.setMuted(!this.tuning.muted);
  }

  private render(): void {
    this.muteBtn.textContent = this.tuning.muted ? 'Silenciado' : 'Sonido';
    this.muteBtn.classList.toggle('off', this.tuning.muted);
  }
}
