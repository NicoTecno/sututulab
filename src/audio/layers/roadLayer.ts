import type { SimState } from '../../simulation/types';
import { clamp, smoothstep } from '../../simulation/math';
import { loopSource, ramp } from '../dsp';
import type { AudioLayer, LayerContext } from '../layer';

/**
 * Entorno de rodaje: viento y rodadura proporcionales a la velocidad, chillido
 * de neumáticos al patinar y whine de engranajes rectos (dogbox) proporcional a
 * las RPM. Sutil, pero sin él el auto "flota" cuando solo se oye el motor.
 */
export class RoadLayer implements AudioLayer {
  readonly id = 'road';
  private out: GainNode;
  private windSrc: AudioBufferSourceNode;
  private windBp: BiquadFilterNode;
  private windGain: GainNode;
  private rollSrc: AudioBufferSourceNode;
  private rollLp: BiquadFilterNode;
  private rollGain: GainNode;
  private squealSrc: AudioBufferSourceNode;
  private squealBp: BiquadFilterNode;
  private squealGain: GainNode;
  private whine: OscillatorNode;
  private whineGain: GainNode;

  constructor(private lc: LayerContext) {
    const { ctx, noise } = lc;
    this.out = ctx.createGain();
    this.out.gain.value = 1;
    this.out.connect(lc.destination);

    this.windSrc = loopSource(ctx, noise.pink);
    this.windBp = ctx.createBiquadFilter();
    this.windBp.type = 'bandpass';
    this.windBp.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSrc.connect(this.windBp).connect(this.windGain).connect(this.out);

    this.rollSrc = loopSource(ctx, noise.brown);
    this.rollLp = ctx.createBiquadFilter();
    this.rollLp.type = 'lowpass';
    this.rollLp.frequency.value = 380;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    this.rollSrc.connect(this.rollLp).connect(this.rollGain).connect(this.out);

    this.squealSrc = loopSource(ctx, noise.white);
    this.squealBp = ctx.createBiquadFilter();
    this.squealBp.type = 'bandpass';
    this.squealBp.Q.value = 9;
    this.squealBp.frequency.value = 2500;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    this.squealSrc.connect(this.squealBp).connect(this.squealGain).connect(this.out);

    this.whine = ctx.createOscillator();
    this.whine.type = 'sine';
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain).connect(this.out);
    this.whine.start();
  }

  update(s: SimState, _dt: number, now: number): void {
    const v = Math.abs(s.speed);
    ramp(this.windBp.frequency, 500 + v * 28, now, 0.1);
    ramp(this.windGain.gain, Math.pow(clamp(v / 50, 0, 1.4), 2) * 0.16, now, 0.1);
    ramp(this.rollGain.gain, clamp(v / 35, 0, 1.2) * 0.12, now, 0.1);
    ramp(this.rollLp.frequency, 260 + v * 7, now, 0.1);

    ramp(this.squealGain.gain, s.tireSlip * 0.14, now, 0.04);
    ramp(this.squealBp.frequency, 2200 + 700 * Math.sin(now * 23) + Math.random() * 120, now, 0.03);

    const w = this.lc.vehicle.sound.gearWhine;
    if (w > 0) {
      const driven = s.gear !== 0 && s.clutchEngage > 0.3;
      const f = clamp((s.rpm / 60) * 22, 120, 6000);
      ramp(this.whine.frequency, f, now, 0.03);
      const g = driven ? (0.4 + 0.6 * s.load) * smoothstep(1000, 5000, s.rpm) * 0.035 * w * this.lc.tuning.whineLevel : 0;
      ramp(this.whineGain.gain, g, now, 0.06);
    }
  }

  dispose(): void {
    this.windSrc.stop();
    this.rollSrc.stop();
    this.squealSrc.stop();
    this.whine.stop();
    this.out.disconnect();
  }
}
