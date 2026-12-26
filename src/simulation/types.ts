/** Entrada del conductor ya "digitalizada": 0..1 por pedal. */
export interface Pedals {
  throttle: number;
  brake: number;
  /** 1 = pedal de embrague pisado a fondo (desacoplado). */
  clutch: number;
  /** Mantener Shift: el pedal de embrague se suelta lentamente (modulación). */
  softClutch: boolean;
}

export const NO_PEDALS: Pedals = { throttle: 0, brake: 0, clutch: 0, softClutch: false };

/** Parámetros ajustables en vivo desde el panel de debug. */
export interface SimTuning {
  clutchPressTimeS: number;
  clutchReleaseTimeS: number;
  softReleaseTimeS: number;
  boostScale: number;
  popScale: number;
  inertiaScale: number;
  surgeScale: number;
  antiStall: boolean;
}

export const DEFAULT_SIM_TUNING: SimTuning = {
  clutchPressTimeS: 0.12,
  clutchReleaseTimeS: 0.45,
  softReleaseTimeS: 1.6,
  boostScale: 1,
  popScale: 1,
  inertiaScale: 1,
  surgeScale: 1,
  antiStall: false,
};

export type IgnitionPosition = 'off' | 'on' | 'start';

export interface SimState {
  /** Posición de la llave: OFF, ON (contacto) o START (burro). */
  ignition: IgnitionPosition;
  /** Segundos restantes del zumbido de la bomba de combustible tras el contacto. */
  fuelPumpT: number;
  /** Segundos desde que el motor encendió (0 si está apagado). */
  runningTime: number;
  /** Motor girando por sí mismo. */
  running: boolean;
  /** Motor de arranque girando el motor (cranking). */
  starting: boolean;
  rpm: number;
  /** Pedal de acelerador suavizado, 0..1. */
  throttle: number;
  /** Combustible efectivo (incluye el control de ralentí). */
  fuel: number;
  /** Carga del motor para el audio, 0..1. */
  load: number;
  brake: number;
  /** Posición del pedal de embrague, 0 suelto .. 1 pisado. */
  clutchPedal: number;
  /** Capacidad de transmisión del embrague, 0 abierto .. 1 acoplado. */
  clutchEngage: number;
  /** Deslizamiento del embrague (rad/s, valor absoluto) cuando patina. */
  clutchSlip: number;
  /** Intensidad 0..1 de patinaje audible del embrague. */
  clutchSlipAmount: number;
  clutchLocked: boolean;
  /** -1 marcha atrás, 0 punto muerto, 1..n. */
  gear: number;
  /** m/s, con signo. */
  speed: number;
  speedKmh: number;
  /** Aceleración longitudinal suavizada (m/s²). */
  accel: number;
  /** Sacudón de embrague/tirón, 0..1 (decae solo). */
  jolt: number;
  boost: number;
  /** 0..1: velocidad relativa de la turbina (o del rotor). */
  turboSpeed: number;
  surgeActive: boolean;
  surgeAmount: number;
  /** Frecuencia del flutter (Hz). */
  surgeRate: number;
  limiterCut: boolean;
  /** Patinaje de neumáticos 0..1. */
  tireSlip: number;
  torqueNm: number;
  /** Corte de encendido breve en cambios sin embrague (s restantes). */
  shiftCut: number;
}

export type SimEvent =
  | { type: 'ignitionOn' }
  | { type: 'ignitionOff' }
  | { type: 'fuelPump'; seconds: number }
  | { type: 'starterStart' }
  | { type: 'starterStop' }
  | { type: 'engineStart' }
  | { type: 'engineStall' }
  | { type: 'startBlocked' }
  | { type: 'gearEngaged'; gear: number }
  | { type: 'gearNeutral' }
  | { type: 'gearGrind'; gear: number; reason: 'clutch' | 'speed' }
  | { type: 'clutchDump'; severity: number }
  | { type: 'blowOff'; intensity: number; valve: 'atmospheric' | 'recirculating' }
  | { type: 'surgeStart'; intensity: number }
  | { type: 'bypass'; intensity: number }
  | { type: 'pop'; intensity: number; burst: number }
  | { type: 'limiter' }
  | { type: 'overrev' };

export type ShiftResult = 'ok' | 'same' | 'blocked' | 'invalid';
