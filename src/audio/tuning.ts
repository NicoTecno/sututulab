export type Perspective = 'cabin' | 'outside';

/** Mezcla y ajustes de sonido; se leen en vivo, así que el panel de debug puede tocarlos. */
export interface AudioTuning {
  master: number;
  muted: boolean;
  perspective: Perspective;
  /** Ganancias por grupo (bus). */
  engine: number;
  induction: number;
  exhaust: number;
  mechanics: number;
  road: number;
  /** Ajustes finos dentro de cada grupo. */
  turboWhistle: number;
  surgeLevel: number;
  blowOffLevel: number;
  popLevel: number;
  whineLevel: number;
  /** Mezcla híbrida: 0 = solo síntesis procedural, 1 = casi solo muestras (si existen). */
  sampleBlend: number;
}

export const DEFAULT_AUDIO_TUNING: AudioTuning = {
  master: 0.8,
  muted: false,
  perspective: 'cabin',
  engine: 1,
  induction: 1,
  exhaust: 1,
  mechanics: 1,
  road: 1,
  turboWhistle: 1,
  surgeLevel: 1,
  blowOffLevel: 1,
  popLevel: 1,
  whineLevel: 1,
  sampleBlend: 0.85,
};
