import type { SimEvent, SimState } from '../../simulation/types';
import { clamp } from '../../simulation/math';
import { noiseBurst, toneSweep } from '../dsp';
import type { AudioLayer, LayerContext } from '../layer';

/**
 * Pops & crackles del escape. Cada `pop` es: golpe seco de banda media (la
 * "explosión"), un thump grave del tubo y un chasquido agudo; las ráfagas
 * (`burst`) encadenan varios pops cada vez más suaves.
 */
export class ExhaustLayer implements AudioLayer {
  readonly id = 'exhaust';
  private out: GainNode;

  constructor(private lc: LayerContext) {
    this.out = lc.ctx.createGain();
    this.out.gain.value = 1;
    this.out.connect(lc.destination);
  }

  update(_s: SimState, _dt: number, _now: number): void {
    /* capa puramente reactiva a eventos */
  }

  onEvent(e: SimEvent, now: number): void {
    if (e.type === 'pop') {
      let when = now;
      let intensity = e.intensity;
      for (let k = 0; k < e.burst; k++) {
        this.pop(clamp(intensity, 0.05, 1), when, e.burst > 1);
        when += 0.018 + Math.random() * 0.06;
        intensity *= 0.78;
      }
    } else if (e.type === 'limiter') {
      // Pequeño "trac" de corte de encendido.
      noiseBurst(this.lc.ctx, this.lc.noise.white, this.out, {
        when: now,
        duration: 0.025,
        gain: 0.05 * this.lc.tuning.popLevel,
        attack: 0.001,
        filter: 'bandpass',
        f0: 1600,
        f1: 800,
        q: 1.2,
      });
    }
  }

  private pop(intensity: number, when: number, crackle: boolean): void {
    const { ctx, noise, tuning, samples } = this.lc;
    const level = intensity * tuning.popLevel;
    if (samples.play('exhaust_pop', this.out, { gain: level, when, rate: 0.9 + Math.random() * 0.2 })) return;
    const sharp = crackle ? 1.6 : 1;
    noiseBurst(ctx, noise.white, this.out, {
      when,
      duration: (crackle ? 0.03 : 0.06) + 0.04 * intensity,
      gain: 0.5 * level,
      attack: 0.001,
      filter: 'bandpass',
      f0: (1200 + Math.random() * 1200) * sharp,
      f1: 450,
      q: 0.9,
    });
    toneSweep(ctx, this.out, {
      when,
      duration: 0.09,
      gain: (crackle ? 0.16 : 0.4) * level,
      f0: 120 + Math.random() * 50,
      f1: 42,
    });
    noiseBurst(ctx, noise.white, this.out, {
      when,
      duration: 0.018,
      gain: 0.16 * level,
      attack: 0.0006,
      filter: 'highpass',
      f0: 2800,
    });
  }

  dispose(): void {
    this.out.disconnect();
  }
}
