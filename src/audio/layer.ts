import type { SimEvent, SimState } from '../simulation/types';
import type { VehicleConfig } from '../vehicles/types';
import type { SampleBank } from './sampleBank';
import type { AudioTuning } from './tuning';

/** Recursos compartidos que reciben todas las capas al construirse. */
export interface LayerContext {
  ctx: BaseAudioContext;
  /** Nodo al que la capa conecta su salida (bus del grupo). */
  destination: AudioNode;
  vehicle: VehicleConfig;
  tuning: AudioTuning;
  samples: SampleBank;
  noise: { white: AudioBuffer; pink: AudioBuffer; brown: AudioBuffer };
}

/**
 * Una capa de sonido. Cada capa es independiente y puede reemplazarse (o convivir)
 * con una implementación basada en samples reales sin tocar el resto del sistema.
 *
 * `update` se llama una vez por frame con el tiempo de audio `now`; `onEvent` recibe
 * los eventos discretos de la simulación (cambios, pops, blow-off...).
 */
export interface AudioLayer {
  readonly id: string;
  update(state: SimState, dt: number, now: number): void;
  onEvent?(event: SimEvent, now: number): void;
  dispose(): void;
}
