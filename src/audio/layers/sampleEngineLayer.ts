import type { SimState } from '../../simulation/types';
import { clamp, smoothstep } from '../../simulation/math';
import { ramp } from '../dsp';
import type { AudioLayer, LayerContext } from '../layer';
import { BAND_NAMES, type BandName } from '../sampleBank';

interface Band {
  name: BandName;
  baseRpm: number;
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Motor basado en muestras reales, por bandas de RPM:
 *
 *   idle · low_rpm · mid_rpm · high_rpm   → loops "on-load" (acelerador abierto)
 *   off_throttle                           → loop de retención / desaceleración
 *
 * Cada loop se reproduce con `playbackRate = rpm / baseRpm` (pitch shifting) y se
 * mezcla con crossfade de potencia constante entre bandas vecinas según las RPM.
 * La carga del acelerador reparte entre las bandas "on" y `off_throttle`. Si falta
 * `off_throttle`, la desaceleración se resuelve oscureciendo las bandas con un
 * paso-bajo. Cualquier banda ausente simplemente no participa del crossfade.
 */
export class SampleEngineLayer implements AudioLayer {
  readonly id = 'sample-engine';
  private out: GainNode;
  private lp: BiquadFilterNode;
  private trim: GainNode;
  private bands: Band[] = [];
  private off: { baseRpm: number; src: AudioBufferSourceNode; gain: GainNode } | null = null;

  constructor(private lc: LayerContext) {
    const { ctx, vehicle, samples } = lc;
    const eng = vehicle.engine;
    const defaults: Record<BandName, number> = {
      idle: eng.idleRpm,
      low_rpm: Math.round(eng.redlineRpm * 0.3),
      mid_rpm: Math.round(eng.redlineRpm * 0.55),
      high_rpm: Math.round(eng.redlineRpm * 0.85),
    };

    this.trim = ctx.createGain();
    this.trim.connect(lc.destination);
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 18000;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(this.lp).connect(this.trim);

    for (const name of BAND_NAMES) {
      const buffer = samples.getLoop(name);
      if (!buffer) continue;
      const src = this.loop(buffer);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(this.out);
      this.bands.push({ name, baseRpm: samples.baseRpm(name, defaults[name]), src, gain });
    }
    this.bands.sort((a, b) => a.baseRpm - b.baseRpm);

    const offBuf = samples.getLoop('off_throttle');
    if (offBuf) {
      const src = this.loop(offBuf);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(this.out);
      this.off = { baseRpm: samples.baseRpm('off_throttle', Math.round(eng.redlineRpm * 0.55)), src, gain };
    }
  }

  private loop(buffer: AudioBuffer): AudioBufferSourceNode {
    const src = this.lc.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.start(0, Math.random() * buffer.duration);
    return src;
  }

  /** Peso en la mezcla híbrida (muestras vs. síntesis). */
  setWeight(w: number, now: number): void {
    ramp(this.trim.gain, w, now, 0.1);
  }

  /** Pesos de potencia constante entre bandas vecinas, interpolando por RPM. */
  private bandWeights(rpm: number): number[] {
    const b = this.bands;
    const w = new Array<number>(b.length).fill(0);
    if (b.length === 0) return w;
    if (b.length === 1 || rpm <= b[0].baseRpm) {
      w[0] = 1;
      return w;
    }
    if (rpm >= b[b.length - 1].baseRpm) {
      w[b.length - 1] = 1;
      return w;
    }
    for (let i = 0; i < b.length - 1; i++) {
      const lo = b[i].baseRpm;
      const hi = b[i + 1].baseRpm;
      if (rpm >= lo && rpm <= hi) {
        const t = (rpm - lo) / (hi - lo);
        w[i] = Math.cos((t * Math.PI) / 2);
        w[i + 1] = Math.sin((t * Math.PI) / 2);
        break;
      }
    }
    return w;
  }

  update(s: SimState, _dt: number, now: number): void {
    const idle = this.lc.vehicle.engine.idleRpm;
    // 0 en ralentí / desaceleración, 1 con el acelerador claramente abierto.
    const onMul = smoothstep(0.05, 0.45, s.load);
    const offMix = this.off ? (1 - onMul) * smoothstep(idle * 1.08, idle * 1.7, s.rpm) : 0;
    const weights = this.bandWeights(s.rpm);
    // Sin loop de retención, la desaceleración suena más baja y apagada.
    const decelTrim = this.off ? 1 : 0.55 + 0.45 * onMul;

    this.bands.forEach((band, i) => {
      ramp(band.src.playbackRate, clamp(s.rpm / band.baseRpm, 0.35, 2.8), now, 0.03);
      ramp(band.gain.gain, weights[i] * (1 - offMix) * decelTrim * this.lc.samples.gain(band.name), now, 0.04);
    });
    if (this.off) {
      ramp(this.off.src.playbackRate, clamp(s.rpm / this.off.baseRpm, 0.35, 2.8), now, 0.03);
      ramp(this.off.gain.gain, offMix * this.lc.samples.gain('off_throttle'), now, 0.05);
    } else {
      ramp(this.lp.frequency, 1500 + 16500 * Math.pow(onMul, 0.7), now, 0.08);
    }
    const cut = s.limiterCut ? 0.15 : 1;
    ramp(this.out.gain, s.running ? cut : 0, now, s.running ? 0.03 : 0.12);
  }

  dispose(): void {
    for (const b of this.bands) b.src.stop();
    this.off?.src.stop();
    this.trim.disconnect();
    this.out.disconnect();
  }
}
