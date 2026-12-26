/**
 * Descripción declarativa de un vehículo. Todo lo que cambia el comportamiento
 * mecánico o acústico de un auto vive acá: la simulación y el audio solo leen
 * esta configuración, nunca tienen casos especiales por nombre de auto.
 */

export type InductionType = 'na' | 'turbo' | 'supercharger';

/**
 * Qué pasa con la presión acumulada al soltar el acelerador:
 * - `none`: sin válvula → el compresor entra en surge/flutter ("sututu").
 * - `atmospheric`: blow-off a la atmósfera ("psshh").
 * - `recirculating`: bypass/recirculación (descarga suave, casi silenciosa).
 */
export type DumpValve = 'none' | 'atmospheric' | 'recirculating';

export interface EngineSpec {
  /** Texto de UI, ej. "I4 2.0T". */
  layout: string;
  cylinders: number;
  idleRpm: number;
  redlineRpm: number;
  /** RPM a las que actúa el corte de inyección. */
  limiterRpm: number;
  /** Por debajo de esto (sostenido) el motor se cala. */
  stallRpm: number;
  /** Inercia rotacional del cigüeñal + volante (kg·m²). */
  inertiaKgM2: number;
  /** Torque pico atmosférico (sin boost) en Nm. */
  peakTorqueNm: number;
  /** Curva de torque normalizada: [rpm / redline, fracción del pico]. */
  torqueCurve: ReadonlyArray<readonly [number, number]>;
  frictionNm: number;
  frictionNmPerKrpm: number;
  /** Torque de freno motor (Nm) a redline con el pie fuera del acelerador. */
  engineBrakingNm: number;
  /** Segundos de burro hasta que el motor enciende (0.6–1.2 según temperatura). */
  crankTimeS?: number;
}

export interface InductionSpec {
  type: InductionType;
  maxBoostBar: number;
  /** Fracción de torque extra por bar de boost. */
  boostTorqueGain: number;
  spoolStartRpm: number;
  spoolFullRpm: number;
  spoolTimeS: number;
  decayTimeS: number;
  dumpValve: DumpValve;
  /** Presión mínima (bar) para que haya surge/flutter o descarga audible. */
  surgeThresholdBar: number;
  /** Supercargador: orden del whine respecto a las RPM del motor. */
  whineOrder: number;
  /** Turbo: rango (Hz) del silbido de la turbina entre 0 y 100 % de spool. */
  whistleHz: readonly [number, number];
}

export interface TransmissionSpec {
  /** `pedal`: embrague manual con pedal. `none`: caja secuencial/dogbox sin pedal. */
  clutch: 'pedal' | 'none';
  gears: readonly number[];
  reverse: number;
  finalDrive: number;
  /** Capacidad del embrague como múltiplo del torque máximo del motor. */
  clutchCapacityFactor: number;
  /** Texto de UI, ej. "6M". */
  label: string;
}

export interface ChassisSpec {
  massKg: number;
  wheelRadiusM: number;
  wheelInertiaKgM2: number;
  /** Cd·A (m²). */
  cdA: number;
  rollingResistance: number;
  /** Tracción máxima disponible en el eje motriz, en múltiplos de g. */
  tractionG: number;
}

export interface ExhaustSpec {
  /** 0..1: cuánto "pop & bang" hace en desaceleración. */
  popIntensity: number;
  popMinRpm: number;
  /** 0..1: probabilidad de que un pop sea una ráfaga de crackles. */
  crackle: number;
}

/**
 * Patrón de encendido dentro del ciclo de 720° del cigüeñal. Cada pulso es una
 * combustión (ya "mezclada" en el escape): ángulo y peso relativo. Las
 * irregularidades (V8 cross-plane, boxer con colectores desiguales) generan
 * órdenes bajos que dan el carácter del motor.
 */
export interface FiringPattern {
  anglesDeg: readonly number[];
  weights: readonly number[];
}

export interface SoundProfile {
  /** Inclinación espectral del pulso de combustión (más alto = más redondo/grave). */
  harmonicTilt: number;
  /** 0..1: irregularidad entre cilindros (V8 cross-plane, boxer...). */
  roughness: number;
  /** 0..1: "lope" del ralentí (golpeteo a nivel de ciclo). */
  lump: number;
  subLevel: number;
  intakeLevel: number;
  baseLevel: number;
  /** Frecuencia de resonancia principal del escape (Hz). */
  exhaustResonanceHz: number;
  /** 0..1: whine de engranajes rectos (dogbox). */
  gearWhine: number;
  /** Patrón de encendido; por defecto, parejo según la cantidad de cilindros. */
  firing?: FiringPattern;
}

export interface VehicleConfig {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  tags: string[];
  engine: EngineSpec;
  induction: InductionSpec;
  transmission: TransmissionSpec;
  chassis: ChassisSpec;
  exhaust: ExhaustSpec;
  sound: SoundProfile;
}
