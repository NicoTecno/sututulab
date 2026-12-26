import type { FiringPattern } from '../vehicles/types';

/**
 * Utilidades de síntesis compartidas por todas las capas: buffers de ruido,
 * curvas de saturación, ondas periódicas y "one-shots" (ráfagas / barridos).
 */

export type NoiseColor = 'white' | 'pink' | 'brown';

export function createNoiseBuffer(ctx: BaseAudioContext, seconds = 2, color: NoiseColor = 'white'): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const d = buffer.getChannelData(0);
  if (color === 'white') {
    for (let i = 0; i < length; i++) d[i] = Math.random() * 2 - 1;
  } else if (color === 'pink') {
    // Paul Kellet, aproximación económica de ruido rosa.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else {
    let last = 0;
    for (let i = 0; i < length; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
  }
  return buffer;
}

/** Saturación suave tipo tanh (armónicos impares). */
export function tanhCurve(drive: number, n = 2048): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    c[i] = Math.tanh(drive * x) / norm;
  }
  return c;
}

/** Saturación asimétrica (agrega armónicos pares, más "motor", menos "fuzz"). */
export function asymCurve(drive: number, bias: number, n = 2048): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  const off = Math.tanh(drive * bias);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    c[i] = Math.tanh(drive * (x + bias)) - off;
    peak = Math.max(peak, Math.abs(c[i]));
  }
  for (let i = 0; i < n; i++) c[i] /= peak || 1;
  return c;
}

/**
 * Convierte un diente de sierra (-1..1) en un pulso con ataque instantáneo y
 * caída exponencial. Es la envolvente de cada "tu" del flutter del compresor.
 */
export function pulseEnvelopeCurve(power: number, n = 1024): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    c[i] = Math.pow((1 - x) / 2, power);
  }
  return c;
}

/**
 * Onda periódica con espectro de pulso de combustión: serie de armónicos con
 * caída 1/n^tilt, énfasis opcional en pares y desfases pseudo-aleatorios fijos
 * (para que el timbre no sea un diente de sierra "de manual").
 */
export function combustionWave(
  ctx: BaseAudioContext,
  { harmonics = 64, tilt = 1, evenBoost = 0.25, phaseSpread = 0.6 } = {},
): PeriodicWave {
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  for (let n = 1; n <= harmonics; n++) {
    const a = (1 / Math.pow(n, tilt)) * (n % 2 === 0 ? 1 + evenBoost : 1);
    const phi = phaseSpread * Math.sin(n * 1.713 + 0.4) * Math.PI;
    imag[n] = a * Math.cos(phi);
    real[n] = a * Math.sin(phi);
  }
  return ctx.createPeriodicWave(real, imag);
}

/**
 * Onda periódica construida desde el orden de encendido. La frecuencia
 * fundamental es la del ciclo completo de 4 tiempos (rpm / 120): cada pulso de
 * combustión se coloca en su ángulo del ciclo de 720° y la suma de pulsos
 * define qué órdenes del motor suenan. Un 4L parejo solo tiene armónicos
 * múltiplos de 4 (zumbido limpio); un V8 cross-plane o un boxer con colectores
 * desiguales sí tienen órdenes bajos (burbujeo, "rumble").
 *
 * El espectro de cada pulso cae como 1/k^tilt a partir de una esquina que
 * depende de la cantidad de cilindros.
 */
export function firingWave(
  ctx: BaseAudioContext,
  pattern: FiringPattern,
  cylinders: number,
  { harmonics = 160, tilt = 1, phaseSpread = 0.35 } = {},
): PeriodicWave {
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  const corner = Math.max(3, cylinders * 1.25);
  for (let k = 1; k <= harmonics; k++) {
    let re = 0;
    let im = 0;
    pattern.anglesDeg.forEach((deg, i) => {
      const phi = (2 * Math.PI * deg) / 720;
      const w = pattern.weights[i] ?? 1;
      re += w * Math.cos(k * phi);
      im += w * Math.sin(k * phi);
    });
    const env = 1 / Math.sqrt(1 + Math.pow(k / corner, 2 * tilt));
    // Fase fija por armónico: evita el timbre de diente de sierra "de manual".
    const psi = phaseSpread * Math.sin(k * 1.713 + 0.4) * Math.PI;
    const c = Math.cos(psi);
    const sn = Math.sin(psi);
    real[k] = env * (re * c - im * sn);
    imag[k] = env * (re * sn + im * c);
  }
  return ctx.createPeriodicWave(real, imag);
}

/** `setTargetAtTime` con protección contra NaN/Infinity (que lanzarían excepción). */
export function ramp(param: AudioParam, value: number, now: number, timeConstant = 0.03): void {
  if (!Number.isFinite(value)) return;
  param.setTargetAtTime(value, now, timeConstant);
}

export function loopSource(ctx: BaseAudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.start(0, Math.random() * buffer.duration);
  return src;
}

export interface BurstOptions {
  when: number;
  duration: number;
  gain: number;
  attack?: number;
  filter?: BiquadFilterType;
  f0: number;
  f1?: number;
  q?: number;
  /** Segundo filtro en serie (ej. paso-alto para quitar graves de un "psshh"). */
  filter2?: BiquadFilterType;
  f2?: number;
}

/** Ráfaga de ruido filtrado con envolvente exponencial y barrido de frecuencia. */
export function noiseBurst(ctx: BaseAudioContext, noise: AudioBuffer, dest: AudioNode, o: BurstOptions): void {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = o.filter ?? 'bandpass';
  f.Q.value = o.q ?? 0.8;
  f.frequency.setValueAtTime(o.f0, o.when);
  if (o.f1 !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(o.f1, 20), o.when + o.duration);
  const g = ctx.createGain();
  const attack = o.attack ?? 0.004;
  g.gain.setValueAtTime(0.0001, o.when);
  g.gain.exponentialRampToValueAtTime(Math.max(o.gain, 0.0002), o.when + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, o.when + o.duration);
  src.connect(f);
  let tail: AudioNode = f;
  if (o.filter2) {
    const f2 = ctx.createBiquadFilter();
    f2.type = o.filter2;
    f2.frequency.value = o.f2 ?? 1000;
    f.connect(f2);
    tail = f2;
  }
  tail.connect(g).connect(dest);
  const offset = Math.random() * Math.max(0.01, noise.duration - o.duration - 0.05);
  src.start(o.when, offset, o.duration + 0.05);
  src.stop(o.when + o.duration + 0.06);
  src.onended = () => {
    src.disconnect();
    f.disconnect();
    g.disconnect();
  };
}

export interface SweepOptions {
  when: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
  f0: number;
  f1: number;
  attack?: number;
}

/** Tono con barrido exponencial de frecuencia (golpes graves, chirps, "thumps"). */
export function toneSweep(ctx: BaseAudioContext, dest: AudioNode, o: SweepOptions): void {
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.f0, o.when);
  osc.frequency.exponentialRampToValueAtTime(Math.max(o.f1, 10), o.when + o.duration);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, o.when);
  g.gain.exponentialRampToValueAtTime(Math.max(o.gain, 0.0002), o.when + (o.attack ?? 0.003));
  g.gain.exponentialRampToValueAtTime(0.0001, o.when + o.duration);
  osc.connect(g).connect(dest);
  osc.start(o.when);
  osc.stop(o.when + o.duration + 0.02);
  osc.onended = () => {
    osc.disconnect();
    g.disconnect();
  };
}
