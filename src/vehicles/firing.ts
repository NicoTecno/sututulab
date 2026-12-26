import type { FiringPattern } from './types';

/** Encendido parejo: un pulso cada 720°/n (4L, 6L, V12...). */
export function evenFiring(cylinders: number): FiringPattern {
  const step = 720 / cylinders;
  return {
    anglesDeg: Array.from({ length: cylinders }, (_, i) => i * step),
    weights: Array.from({ length: cylinders }, () => 1),
  };
}

/** Parejo + desvíos de tiempo y de peso por pulso (colectores de largo desigual, bancos). */
export function unevenFiring(cylinders: number, offsetsDeg: readonly number[], weights: readonly number[]): FiringPattern {
  const base = evenFiring(cylinders);
  return {
    anglesDeg: base.anglesDeg.map((a, i) => a + (offsetsDeg[i % offsetsDeg.length] ?? 0)),
    weights: base.weights.map((_, i) => weights[i % weights.length] ?? 1),
  };
}

/** Boxer de 4 con colectores desiguales: el "rumble" característico. */
export const BOXER4_UNEQUAL = unevenFiring(4, [0, 30, 0, 30], [1, 0.7, 1, 0.7]);

/** V8 cross-plane: pulsos alternados por banco, el burbujeo grave. */
export const V8_CROSSPLANE = unevenFiring(8, [0, 15, -10, 13, -15, 10, -12, 0], [1, 0.8, 1, 0.85, 1, 0.8, 1, 0.85]);
