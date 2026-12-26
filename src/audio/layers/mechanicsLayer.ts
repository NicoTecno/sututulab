import type { SimEvent, SimState } from '../../simulation/types';
import { clamp } from '../../simulation/math';
import { loopSource, noiseBurst, pulseEnvelopeCurve, ramp, toneSweep } from '../dsp';
import type { AudioLayer, LayerContext } from '../layer';

/**
 * Mecánica y llave: relé de contacto, bomba de combustible, burro de arranque
 * (motor eléctrico + "chuguido" de las compresiones, o el loop `starter_crank`),
 * golpe de encendido (`ignition_catch` o síntesis), clack de cambios, raspado,
 * golpe de embrague, calado y siseo del embrague patinando.
 */
export class MechanicsLayer implements AudioLayer {
  readonly id = 'mechanics';
  private out: GainNode;
  private sources: AudioScheduledSourceNode[] = [];

  // Burro sintético
  private starterOsc: OscillatorNode;
  private starterLp: BiquadFilterNode;
  private starterGain: GainNode;
  private chugLfo: OscillatorNode;
  private chugScale: GainNode;
  // Burro con muestra
  private crankSrc: AudioBufferSourceNode | null = null;
  private crankGain: GainNode | null = null;
  // Embrague
  private slipBp: BiquadFilterNode;
  private slipGain: GainNode;

  constructor(private lc: LayerContext) {
    const { ctx, noise, samples } = lc;
    this.out = ctx.createGain();
    this.out.gain.value = 1;
    this.out.connect(lc.destination);

    // Motor eléctrico del burro: diente de sierra grave + piñón (tremolo con las rpm).
    this.starterOsc = ctx.createOscillator();
    this.starterOsc.type = 'sawtooth';
    this.starterOsc.frequency.value = 70;
    this.starterLp = ctx.createBiquadFilter();
    this.starterLp.type = 'lowpass';
    this.starterLp.frequency.value = 1100;
    this.starterGain = ctx.createGain();
    this.starterGain.gain.value = 0;
    this.starterOsc.connect(this.starterLp).connect(this.starterGain).connect(this.out);

    // Chuguido: cada compresión es un pulso de ruido grave (frecuencia = cil/2 · rpm/60).
    this.chugLfo = ctx.createOscillator();
    this.chugLfo.type = 'sawtooth';
    this.chugLfo.frequency.value = 8;
    const env = ctx.createWaveShaper();
    env.curve = pulseEnvelopeCurve(2.2);
    this.chugScale = ctx.createGain();
    this.chugScale.gain.value = 0;
    const chugVca = ctx.createGain();
    chugVca.gain.value = 0;
    this.chugLfo.connect(env).connect(this.chugScale).connect(chugVca.gain);
    const chugSrc = loopSource(ctx, noise.brown);
    const chugLp = ctx.createBiquadFilter();
    chugLp.type = 'lowpass';
    chugLp.frequency.value = 420;
    chugSrc.connect(chugLp).connect(chugVca).connect(this.out);

    if (samples.has('starter_crank')) {
      this.crankSrc = loopSource(ctx, samples.getLoop('starter_crank')!);
      this.crankGain = ctx.createGain();
      this.crankGain.gain.value = 0;
      this.crankSrc.connect(this.crankGain).connect(this.out);
      this.sources.push(this.crankSrc);
    }

    const slipSrc = loopSource(ctx, noise.white);
    this.slipBp = ctx.createBiquadFilter();
    this.slipBp.type = 'bandpass';
    this.slipBp.frequency.value = 1100;
    this.slipBp.Q.value = 1.1;
    this.slipGain = ctx.createGain();
    this.slipGain.gain.value = 0;
    slipSrc.connect(this.slipBp).connect(this.slipGain).connect(this.out);

    this.starterOsc.start();
    this.chugLfo.start();
    this.sources.push(this.starterOsc, this.chugLfo, chugSrc, slipSrc);
  }

  update(s: SimState, _dt: number, now: number): void {
    const cyl = this.lc.vehicle.engine.cylinders;
    const cranking = s.starting;
    const hasSample = this.crankGain !== null;

    if (this.crankSrc && this.crankGain) {
      ramp(this.crankSrc.playbackRate, clamp(s.rpm / 300, 0.6, 1.5), now, 0.05);
      ramp(this.crankGain.gain, cranking ? 0.9 * this.lc.samples.gain('starter_crank') : 0, now, 0.04);
    }
    ramp(this.starterGain.gain, cranking && !hasSample ? 0.06 : 0, now, 0.04);
    ramp(this.starterOsc.frequency, 55 + s.rpm * 0.2, now, 0.05);
    ramp(this.chugLfo.frequency, (Math.max(s.rpm, 60) / 60) * (cyl / 2), now, 0.03);
    ramp(this.chugScale.gain, cranking && !hasSample ? 0.3 : 0, now, 0.04);

    ramp(this.slipGain.gain, s.clutchSlipAmount * 0.09, now, 0.04);
    ramp(this.slipBp.frequency, 700 + s.clutchSlip * 9, now, 0.05);
  }

  onEvent(e: SimEvent, now: number): void {
    const { ctx, noise, samples } = this.lc;
    switch (e.type) {
      case 'ignitionOn':
      case 'ignitionOff': {
        // Relé / cilindro de la llave: clic seco + golpecito grave.
        const on = e.type === 'ignitionOn';
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.025,
          gain: on ? 0.16 : 0.12,
          attack: 0.001,
          filter: 'bandpass',
          f0: on ? 1900 : 1300,
          q: 3,
        });
        toneSweep(ctx, this.out, { when: now + 0.01, duration: 0.05, gain: 0.12, f0: on ? 220 : 150, f1: 70 });
        break;
      }
      case 'fuelPump': {
        // Zumbido eléctrico de la bomba durante el cebado, con arranque y cierre suaves.
        const dur = e.seconds;
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(95, now);
        osc.frequency.linearRampToValueAtTime(135, now + 0.35);
        osc.frequency.linearRampToValueAtTime(128, now + dur);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 650;
        const wobble = ctx.createOscillator();
        wobble.frequency.value = 31;
        const wobbleG = ctx.createGain();
        wobbleG.gain.value = 0.012;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.045, now + 0.12);
        g.gain.setValueAtTime(0.045, now + dur - 0.2);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        wobble.connect(wobbleG).connect(g.gain);
        osc.connect(lp).connect(g).connect(this.out);
        osc.start(now);
        wobble.start(now);
        osc.stop(now + dur + 0.05);
        wobble.stop(now + dur + 0.05);
        osc.onended = () => {
          osc.disconnect();
          wobble.disconnect();
          g.disconnect();
        };
        break;
      }
      case 'starterStart':
        // Acople del piñón del burro.
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.04,
          gain: 0.18,
          attack: 0.001,
          filter: 'bandpass',
          f0: 1100,
          q: 2,
        });
        toneSweep(ctx, this.out, { when: now, duration: 0.09, gain: 0.2, f0: 160, f1: 70 });
        break;
      case 'starterStop':
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.05,
          gain: 0.1,
          filter: 'bandpass',
          f0: 800,
          q: 1.5,
        });
        break;
      case 'engineStart': {
        // Encendido: golpe de la primera combustión; el flare de rpm lo hace el motor.
        if (samples.play('ignition_catch', this.out, { when: now })) return;
        toneSweep(ctx, this.out, { when: now, duration: 0.3, gain: 0.45, f0: 110, f1: 38 });
        noiseBurst(ctx, noise.brown, this.out, {
          when: now,
          duration: 0.28,
          gain: 0.55,
          attack: 0.004,
          filter: 'lowpass',
          f0: 1100,
          f1: 220,
        });
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.05,
          gain: 0.2,
          attack: 0.001,
          filter: 'bandpass',
          f0: 1500,
          f1: 600,
          q: 0.9,
        });
        break;
      }
      case 'gearEngaged': {
        if (samples.play('gear_clack', this.out, { when: now })) return;
        const sharp = this.lc.vehicle.transmission.clutch === 'none';
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.03,
          gain: sharp ? 0.34 : 0.2,
          attack: 0.001,
          filter: 'bandpass',
          f0: sharp ? 3200 : 2300,
          f1: 1200,
          q: 3,
        });
        noiseBurst(ctx, noise.white, this.out, {
          when: now + 0.045,
          duration: 0.06,
          gain: 0.24,
          attack: 0.002,
          filter: 'bandpass',
          f0: 800,
          f1: 400,
          q: 1.4,
        });
        toneSweep(ctx, this.out, { when: now + 0.04, duration: 0.08, gain: 0.3, f0: 115, f1: 55 });
        break;
      }
      case 'gearNeutral':
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.03,
          gain: 0.08,
          attack: 0.001,
          filter: 'bandpass',
          f0: 1800,
          q: 2,
        });
        break;
      case 'gearGrind': {
        if (samples.play('gear_grind', this.out, { when: now })) return;
        // Dientes de sincronizador rozando: ruido áspero modulado en amplitud.
        const dur = e.reason === 'speed' ? 0.34 : 0.26;
        const src = ctx.createBufferSource();
        src.buffer = noise.white;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 1.6;
        bp.frequency.setValueAtTime(1100, now);
        bp.frequency.linearRampToValueAtTime(2300, now + dur);
        const am = ctx.createGain();
        am.gain.value = 0.5;
        const lfo = ctx.createOscillator();
        lfo.type = 'square';
        lfo.frequency.value = 46;
        const lfoG = ctx.createGain();
        lfoG.gain.value = 0.5;
        lfo.connect(lfoG).connect(am.gain);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.exponentialRampToValueAtTime(0.38, now + 0.012);
        env.gain.setValueAtTime(0.38, now + dur * 0.7);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        src.connect(bp).connect(am).connect(env).connect(this.out);
        src.start(now, Math.random() * 0.8, dur + 0.05);
        src.stop(now + dur + 0.06);
        lfo.start(now);
        lfo.stop(now + dur + 0.06);
        src.onended = () => {
          src.disconnect();
          lfo.disconnect();
          env.disconnect();
        };
        toneSweep(ctx, this.out, { when: now, duration: dur, gain: 0.07, f0: 90, f1: 140, type: 'sawtooth' });
        break;
      }
      case 'clutchDump': {
        if (samples.play('clutch_dump', this.out, { when: now, gain: e.severity })) return;
        const sev = clamp(e.severity, 0.1, 1);
        toneSweep(ctx, this.out, { when: now, duration: 0.2, gain: 0.55 * sev, f0: 85, f1: 32 });
        noiseBurst(ctx, noise.brown, this.out, {
          when: now,
          duration: 0.16,
          gain: 0.5 * sev,
          attack: 0.003,
          filter: 'lowpass',
          f0: 600,
          f1: 150,
          q: 0.7,
        });
        break;
      }
      case 'engineStall':
        toneSweep(ctx, this.out, { when: now, duration: 0.3, gain: 0.35, f0: 70, f1: 28 });
        noiseBurst(ctx, noise.brown, this.out, {
          when: now,
          duration: 0.2,
          gain: 0.28,
          filter: 'lowpass',
          f0: 500,
          f1: 120,
        });
        break;
      case 'startBlocked':
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.03,
          gain: 0.16,
          attack: 0.001,
          filter: 'bandpass',
          f0: 1400,
          q: 3,
        });
        break;
      default:
        break;
    }
  }

  dispose(): void {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* ya detenido */
      }
    }
    this.out.disconnect();
  }
}
