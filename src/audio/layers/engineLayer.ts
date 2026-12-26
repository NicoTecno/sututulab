import type { SimState } from '../../simulation/types';
import { clamp, lerp, smoothstep } from '../../simulation/math';
import { evenFiring } from '../../vehicles/firing';
import { asymCurve, firingWave, loopSource, ramp } from '../dsp';
import type { AudioLayer, LayerContext } from '../layer';

/**
 * Motor sintético: pulsos de combustión a la frecuencia de encendido
 * (rpm/60 · cilindros/2) con timbre rico en armónicos, más un subgrave de
 * medio orden, ruido de admisión, saturación asimétrica, filtro paso-bajo que
 * "abre" con la carga, resonadores de escape (peaking) y un delay con feedback
 * que emula los rebotes de aire dentro del tubo.
 *
 * Cadena:  osc A/B + sub + ruido → drive → waveshaper → lowpass → resonancias → comb → out
 */
export class EngineLayer implements AudioLayer {
  readonly id = 'engine-synth';

  private out: GainNode;
  private oscA: OscillatorNode;
  private oscB: OscillatorNode;
  private oscSub: OscillatorNode;
  private lump: OscillatorNode;
  private lumpDepth: GainNode;
  private toneGain: GainNode;
  private noiseSrc: AudioBufferSourceNode;
  private noiseBp: BiquadFilterNode;
  private noiseGain: GainNode;
  private subGain: GainNode;
  private drive: GainNode;
  private lowpass: BiquadFilterNode;
  private wet: GainNode;
  private walk = 0;
  private trim: GainNode;

  constructor(private lc: LayerContext) {
    const { ctx, vehicle, noise } = lc;
    const snd = vehicle.sound;
    const rough = snd.roughness;

    this.trim = ctx.createGain();
    this.trim.connect(lc.destination);
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(this.trim);

    // Orden de encendido → espectro. La fundamental es el ciclo completo (rpm/120).
    const wave = firingWave(ctx, snd.firing ?? evenFiring(vehicle.engine.cylinders), vehicle.engine.cylinders, {
      tilt: snd.harmonicTilt,
      phaseSpread: 0.3 + rough * 0.4,
    });
    this.oscA = ctx.createOscillator();
    this.oscA.setPeriodicWave(wave);
    this.oscB = ctx.createOscillator();
    this.oscB.setPeriodicWave(wave);
    this.oscSub = ctx.createOscillator();
    this.oscSub.type = 'triangle';
    this.lump = ctx.createOscillator();
    this.lump.type = 'sine';
    this.lumpDepth = ctx.createGain();
    this.lumpDepth.gain.value = 0;

    this.toneGain = ctx.createGain();
    this.toneGain.gain.value = 0.5;
    const gainB = ctx.createGain();
    gainB.gain.value = 0.35 + rough * 0.4;
    this.oscA.connect(this.toneGain);
    this.oscB.connect(gainB).connect(this.toneGain);
    // "Lope": el volumen del tono late al ritmo del ciclo de 4 tiempos.
    this.lump.connect(this.lumpDepth).connect(this.toneGain.gain);

    this.noiseSrc = loopSource(ctx, noise.pink);
    this.noiseBp = ctx.createBiquadFilter();
    this.noiseBp.type = 'bandpass';
    this.noiseBp.Q.value = 0.7;
    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0;
    this.noiseSrc.connect(this.noiseBp).connect(this.noiseGain);

    this.drive = ctx.createGain();
    this.drive.gain.value = 1;
    this.toneGain.connect(this.drive);
    this.noiseGain.connect(this.drive);

    const shaper = ctx.createWaveShaper();
    shaper.curve = asymCurve(2.2, 0.18);
    shaper.oversample = '2x';
    this.drive.connect(shaper);

    this.lowpass = ctx.createBiquadFilter();
    this.lowpass.type = 'lowpass';
    this.lowpass.Q.value = 0.9;
    this.lowpass.frequency.value = 800;
    shaper.connect(this.lowpass);

    // Resonancias del escape: son fijas (no siguen a las RPM), eso da el "carácter".
    const res1 = ctx.createBiquadFilter();
    res1.type = 'peaking';
    res1.frequency.value = snd.exhaustResonanceHz;
    res1.Q.value = 2.4;
    res1.gain.value = 9;
    const res2 = ctx.createBiquadFilter();
    res2.type = 'peaking';
    res2.frequency.value = snd.exhaustResonanceHz * 2.35;
    res2.Q.value = 3;
    res2.gain.value = 5;
    this.lowpass.connect(res1).connect(res2);

    // Rebotes de aire: delay corto realimentado (peine) mezclado en paralelo.
    const delay = ctx.createDelay(0.05);
    delay.delayTime.value = 1 / (snd.exhaustResonanceHz * 2);
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.35;
    res2.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(this.wet).connect(this.out);
    res2.connect(this.out);

    // Subgrave limpio, sin saturar.
    this.subGain = ctx.createGain();
    this.subGain.gain.value = 0;
    this.oscSub.connect(this.subGain).connect(this.out);

    for (const o of [this.oscA, this.oscB, this.oscSub, this.lump]) o.start();
  }

  /** Peso del motor sintético en la mezcla híbrida (1 = solo síntesis). */
  setWeight(w: number, now: number): void {
    ramp(this.trim.gain, w, now, 0.1);
  }

  update(s: SimState, _dt: number, now: number): void {
    const { vehicle } = this.lc;
    const eng = vehicle.engine;
    const snd = vehicle.sound;
    const x = clamp(s.rpm / eng.redlineRpm, 0, 1.3);
    const load = s.load;
    const cycleHz = Math.max(s.rpm, 1) / 120; // fundamental del ciclo de 4 tiempos
    const fire = cycleHz * eng.cylinders;      // frecuencia de encendido

    ramp(this.oscA.frequency, cycleHz, now, 0.012);
    ramp(this.oscB.frequency, cycleHz, now, 0.012);
    ramp(this.oscSub.frequency, fire / 2, now, 0.02);
    ramp(this.lump.frequency, Math.max(s.rpm, 1) / 120, now, 0.02);

    // Irregularidad entre cilindros: caminata aleatoria lenta en el detune de B.
    this.walk = clamp(this.walk * 0.92 + (Math.random() - 0.5) * 16 * snd.roughness, -60, 60);
    ramp(this.oscB.detune, this.walk * (1.2 - x * 0.6), now, 0.05);

    const lumpAmt = snd.lump * 0.6 * (1 - smoothstep(0.1, 0.5, x)) * (1 - load * 0.5);
    ramp(this.lumpDepth.gain, lumpAmt, now, 0.1);

    // Apertura del filtro: con carga y RPM el sonido se vuelve brillante.
    const cutClosed = 420 + 2400 * x;
    const cutOpen = 1400 + 7800 * x;
    ramp(this.lowpass.frequency, lerp(cutClosed, cutOpen, Math.pow(load, 0.8)), now, 0.04);
    ramp(this.drive.gain, 0.8 + 2.4 * load, now, 0.04);
    ramp(this.wet.gain, 0.25 + 0.2 * load, now, 0.1);

    ramp(this.noiseBp.frequency, 250 + 2300 * x, now, 0.05);
    ramp(this.noiseGain.gain, (0.025 + 0.2 * load) * (0.3 + x) * snd.intakeLevel, now, 0.05);
    ramp(this.subGain.gain, snd.subLevel * 0.2 * (0.4 + 0.6 * load) * (1 - 0.5 * clamp(x, 0, 1)), now, 0.08);

    const cut = s.limiterCut ? 0.12 : 1;
    const level =
      (0.16 + 0.84 * Math.pow(load, 0.75)) * (0.55 + 0.45 * clamp(x * 1.3, 0, 1)) * snd.baseLevel * 0.62;
    ramp(this.out.gain, s.running ? level * cut : 0, now, s.limiterCut ? 0.006 : s.running ? 0.03 : 0.12);
  }

  dispose(): void {
    for (const o of [this.oscA, this.oscB, this.oscSub, this.lump]) o.stop();
    this.noiseSrc.stop();
    this.out.disconnect();
    this.trim.disconnect();
  }
}
