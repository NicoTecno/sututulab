export const G = 9.81;
export const RPM_TO_RAD = Math.PI / 30;
export const RAD_TO_RPM = 30 / Math.PI;
export const MS_TO_KMH = 3.6;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Mueve `cur` hacia `target` con velocidades máximas distintas para subir y bajar. */
export function approach(cur: number, target: number, up: number, down: number, dt: number): number {
  return target > cur ? Math.min(cur + up * dt, target) : Math.max(cur - down * dt, target);
}

/** Suavizado exponencial independiente del paso de tiempo. */
export function expSmooth(cur: number, target: number, tau: number, dt: number): number {
  return cur + (target - cur) * (1 - Math.exp(-dt / Math.max(tau, 1e-6)));
}

/** Interpolación lineal sobre una curva ordenada de puntos [x, y]. */
export function sampleCurve(curve: ReadonlyArray<readonly [number, number]>, x: number): number {
  const first = curve[0];
  const last = curve[curve.length - 1];
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < curve.length; i++) {
    const b = curve[i];
    if (x <= b[0]) {
      const a = curve[i - 1];
      return lerp(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
    }
  }
  return last[1];
}

/** PRNG determinista (mulberry32) para que la simulación sea reproducible en tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
