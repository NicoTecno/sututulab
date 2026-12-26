import type { SimEvent, SimState } from '../../simulation/types';
import { clamp, lerp, smoothstep } from '../../simulation/math';
import { loopSource, noiseBurst, pulseEnvelopeCurve, ramp, toneSweep } from '../dsp';
import type { AudioLayer, LayerContext } from '../layer';

/**
 * Sobrealimentación. Según `vehicle.induction.type`:
 *  - turbo: silbido de turbina (pitch ∝ spool), "rush" de aire, blow-off o
 *    surge/flutter ("sututu") al soltar con presión.
 *  - supercharger: whine proporcional a las RPM y chirp de bypass.
 *  - na: capa vacía.
 *
 * El flutter se construye con un diente de sierra a la tasa de surge que pasa por
 * un WaveShaper (→ pulso con ataque instantáneo y caída) y modula a la vez el
 * volumen y el pitch (cada "tu" cae en frecuencia), sobre tono + ruido de banda.
 */
export class InductionLayer implements AudioLayer {
  readonly id = 'induction';

  private out: GainNode;
  private sources: AudioScheduledSourceNode[] = [];

  // Turbo
  private whistleA?: OscillatorNode;
  private whistleB?: OscillatorNode;
  private whistleGain?: GainNode;
  private rushBp?: BiquadFilterNode;
  private rushGain?: GainNode;
  private surgeLfo?: OscillatorNode;
  private surgeTone?: OscillatorNode;
  private surgeNoiseBp?: BiquadFilterNode;
  private surgeAmp?: GainNode;
  private surgeToneLp?: BiquadFilterNode;
  private surgeModNoise?: GainNode;
  private surgeModTone?: GainNode;

  // Supercargador
  private whineA?: OscillatorNode;
  private whineB?: OscillatorNode;
  private whineBp?: BiquadFilterNode;
  private whineGain?: GainNode;

  constructor(private lc: LayerContext) {
    const { ctx, vehicle } = lc;
    this.out = ctx.createGain();
    this.out.gain.value = 1;
    this.out.connect(lc.destination);

    if (vehicle.induction.type === 'turbo') this.buildTurbo();
    if (vehicle.induction.type === 'supercharger') this.buildBlower();
  }

  private buildTurbo(): void {
    const { ctx, noise } = this.lc;

    this.whistleA = ctx.createOscillator();
    this.whistleA.type = 'sine';
    this.whistleB = ctx.createOscillator();
    this.whistleB.type = 'triangle';
    this.whistleGain = ctx.createGain();
    this.whistleGain.gain.value = 0;
    const gB = ctx.createGain();
    gB.gain.value = 0.35;
    this.whistleA.connect(this.whistleGain);
    this.whistleB.connect(gB).connect(this.whistleGain);
    this.whistleGain.connect(this.out);

    const rush = loopSource(ctx, noise.pink);
    this.rushBp = ctx.createBiquadFilter();
    this.rushBp.type = 'bandpass';
    this.rushBp.Q.value = 0.9;
    this.rushGain = ctx.createGain();
    this.rushGain.gain.value = 0;
    rush.connect(this.rushBp).connect(this.rushGain).connect(this.out);

    // --- Flutter / surge ---
    this.surgeLfo = ctx.createOscillator();
    this.surgeLfo.type = 'sawtooth';
    this.surgeLfo.frequency.value = 10;
    const env = ctx.createWaveShaper();
    env.curve = pulseEnvelopeCurve(3);
    const ampScale = ctx.createGain();
    ampScale.gain.value = 1;
    this.surgeAmp = ctx.createGain();
    this.surgeAmp.gain.value = 0;
    const vca = ctx.createGain();
    vca.gain.value = 0;
    this.surgeLfo.connect(env).connect(ampScale);
    ampScale.connect(vca.gain);
    // Cada pulso cae ~1200 cents: el "tu" baja de tono.
    const detuneMod = ctx.createGain();
    detuneMod.gain.value = -650;

    this.surgeTone = ctx.createOscillator();
    this.surgeTone.type = 'sawtooth';
    this.surgeTone.frequency.value = 2200;
    this.surgeLfo.connect(detuneMod).connect(this.surgeTone.detune);
    const toneLp = ctx.createBiquadFilter();
    toneLp.type = 'lowpass';
    toneLp.frequency.value = 1800;
    this.surgeToneLp = toneLp;
    const toneG = ctx.createGain();
    toneG.gain.value = 0.55;
    this.surgeTone.connect(toneLp).connect(toneG).connect(vca);

    const sn = loopSource(ctx, noise.white);
    this.surgeNoiseBp = ctx.createBiquadFilter();
    this.surgeNoiseBp.type = 'bandpass';
    this.surgeNoiseBp.frequency.value = 2600;
    this.surgeNoiseBp.Q.value = 1.4;
    const noiseG = ctx.createGain();
    noiseG.gain.value = 0.7;
    sn.connect(this.surgeNoiseBp).connect(noiseG).connect(vca);

    // Cada pulso del flutter "abre" los filtros y se cierra: el barrido depende de la presión.
    this.surgeModNoise = ctx.createGain();
    this.surgeModNoise.gain.value = 0;
    this.surgeModTone = ctx.createGain();
    this.surgeModTone.gain.value = 0;
    ampScale.connect(this.surgeModNoise).connect(this.surgeNoiseBp.frequency);
    ampScale.connect(this.surgeModTone).connect(toneLp.frequency);
    vca.connect(this.surgeAmp).connect(this.out);

    this.sources.push(this.whistleA, this.whistleB, rush, this.surgeLfo, this.surgeTone, sn);
    for (const s of [this.whistleA, this.whistleB, this.surgeLfo, this.surgeTone]) s.start();
  }

  private buildBlower(): void {
    const { ctx } = this.lc;
    this.whineA = ctx.createOscillator();
    this.whineA.type = 'sawtooth';
    this.whineB = ctx.createOscillator();
    this.whineB.type = 'triangle';
    this.whineBp = ctx.createBiquadFilter();
    this.whineBp.type = 'bandpass';
    this.whineBp.Q.value = 1.6;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    const gB = ctx.createGain();
    gB.gain.value = 0.5;
    this.whineA.connect(this.whineBp);
    this.whineB.connect(gB).connect(this.whineBp);
    this.whineBp.connect(this.whineGain).connect(this.out);
    this.sources.push(this.whineA, this.whineB);
    this.whineA.start();
    this.whineB.start();
  }

  update(s: SimState, _dt: number, now: number): void {
    const { vehicle, tuning } = this.lc;
    const ind = vehicle.induction;
    const x = clamp(s.rpm / vehicle.engine.redlineRpm, 0, 1.3);

    if (ind.type === 'turbo' && this.whistleA && this.whistleB) {
      const ts = clamp(s.turboSpeed, 0, 1);
      const bn = clamp(s.boost / Math.max(ind.maxBoostBar, 0.01), 0, 1.2);
      const f = lerp(ind.whistleHz[0], ind.whistleHz[1], Math.pow(ts, 0.9));
      ramp(this.whistleA.frequency, f, now, 0.04);
      ramp(this.whistleB.frequency, f * 1.51, now, 0.04);
      // El silbido sube con el giro de la turbina y con la presión positiva.
      ramp(this.whistleGain!.gain, Math.pow(ts, 2) * (0.3 + 0.7 * Math.min(bn, 1)) * 0.06 * tuning.turboWhistle, now, 0.05);

      ramp(this.rushBp!.frequency, 1800 + 3800 * bn, now, 0.06);
      ramp(this.rushGain!.gain, Math.pow(bn, 1.4) * 0.1, now, 0.06);

      // Con muestra `turbo_surge_sututu` disponible, el flutter sintético calla.
      const synthSurge = !this.lc.samples.has('turbo_surge_sututu');
      const norm = s.surgeActive ? clamp(s.surgeAmount, 0, 1) : 0;
      ramp(this.surgeAmp!.gain, synthSurge ? norm * 0.85 * tuning.surgeLevel : 0, now, 0.03);
      if (s.surgeActive) {
        ramp(this.surgeLfo!.frequency, Math.max(s.surgeRate, 3), now, 0.05);
        ramp(this.surgeTone!.frequency, 1500 + 2300 * ts, now, 0.05);
        ramp(this.surgeNoiseBp!.frequency, 1500 + 1500 * ts, now, 0.05);
        ramp(this.surgeToneLp!.frequency, 1400 + 1200 * ts, now, 0.05);
        // Más presión acumulada → barrido de filtro más amplio en cada pulso.
        ramp(this.surgeModNoise!.gain, 700 + 3800 * norm, now, 0.05);
        ramp(this.surgeModTone!.gain, 500 + 2600 * norm, now, 0.05);
      }
    }

    if (ind.type === 'supercharger' && this.whineA && this.whineB) {
      const f = clamp((s.rpm / 60) * ind.whineOrder, 180, 5600);
      ramp(this.whineA.frequency, f, now, 0.03);
      ramp(this.whineB.frequency, f * 2.003, now, 0.03);
      ramp(this.whineBp!.frequency, Math.min(f * 1.6, 7000), now, 0.04);
      const g = s.running ? (0.3 + 0.7 * s.load) * smoothstep(0.05, 0.5, x) * 0.07 * tuning.whineLevel : 0;
      ramp(this.whineGain!.gain, g, now, 0.05);
    }
  }

  onEvent(e: SimEvent, now: number): void {
    const { ctx, noise, tuning, samples } = this.lc;
    if (e.type === 'surgeStart') {
      const i = clamp(e.intensity, 0.1, 1);
      samples.play('turbo_surge_sututu', this.out, { gain: (0.5 + 0.5 * i) * tuning.surgeLevel, rate: 0.92 + 0.16 * i, when: now });
    } else if (e.type === 'blowOff') {
      const i = clamp(e.intensity, 0.08, 1);
      const level = tuning.blowOffLevel;
      if (samples.play('bov_pssh', this.out, { gain: i * level, when: now })) return;
      if (e.valve === 'atmospheric') {
        // "Psshh": ruido de banda ancha con barrido hacia graves y cola larga.
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.2 + 0.55 * i,
          gain: (0.18 + 0.45 * i) * level,
          attack: 0.006,
          filter: 'bandpass',
          f0: 7800,
          f1: 3000,
          q: 0.7,
          filter2: 'highpass',
          f2: 1800,
        });
        toneSweep(ctx, this.out, { when: now, duration: 0.07, gain: 0.22 * i * level, f0: 170, f1: 60 });
      } else {
        // Recirculación: bufido corto y apagado + chirp de la rueda del compresor.
        noiseBurst(ctx, noise.white, this.out, {
          when: now,
          duration: 0.14 + 0.12 * i,
          gain: 0.12 * i * level,
          filter: 'bandpass',
          f0: 3600,
          f1: 1700,
          q: 0.8,
        });
        toneSweep(ctx, this.out, { when: now, duration: 0.18, gain: 0.04 * i * level, f0: 3000, f1: 1200 });
      }
    } else if (e.type === 'bypass') {
      const i = clamp(e.intensity, 0.1, 1);
      noiseBurst(ctx, noise.white, this.out, {
        when: now,
        duration: 0.2,
        gain: 0.1 * i * tuning.blowOffLevel,
        filter: 'bandpass',
        f0: 2600,
        f1: 1200,
        q: 1,
      });
      toneSweep(ctx, this.out, { when: now, duration: 0.2, gain: 0.03 * i, f0: 2400, f1: 700, type: 'triangle' });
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
