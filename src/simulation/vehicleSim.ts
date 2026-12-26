import type { VehicleConfig } from '../vehicles/types';
import {
  G,
  MS_TO_KMH,
  RAD_TO_RPM,
  RPM_TO_RAD,
  approach,
  clamp,
  expSmooth,
  lerp,
  mulberry32,
  sampleCurve,
  smoothstep,
} from './math';
import {
  DEFAULT_SIM_TUNING,
  type IgnitionPosition,
  type Pedals,
  type ShiftResult,
  type SimEvent,
  type SimState,
  type SimTuning,
} from './types';

const FIXED_DT = 1 / 240;
const AIR_DENSITY = 1.2;

function freshState(): SimState {
  return {
    ignition: 'off',
    fuelPumpT: 0,
    runningTime: 0,
    running: false,
    starting: false,
    rpm: 0,
    throttle: 0,
    fuel: 0,
    load: 0,
    brake: 0,
    clutchPedal: 0,
    clutchEngage: 1,
    clutchSlip: 0,
    clutchSlipAmount: 0,
    clutchLocked: false,
    gear: 0,
    speed: 0,
    speedKmh: 0,
    accel: 0,
    jolt: 0,
    boost: 0,
    turboSpeed: 0,
    surgeActive: false,
    surgeAmount: 0,
    surgeRate: 0,
    limiterCut: false,
    tireSlip: 0,
    torqueNm: 0,
    shiftCut: 0,
  };
}

/**
 * Simulación longitudinal de un vehículo con caja manual.
 *
 * Modelo físico (integrado a paso fijo de 1/240 s):
 *  - Motor: torque = curva(rpm) · combustible · (1 + k·boost) − fricción − freno motor.
 *  - Embrague: capacidad de torque variable. Se resuelve el caso "acoplado" (motor y
 *    rueda comparten velocidad) y, si el torque necesario supera la capacidad, el caso
 *    "patinando" con torque = capacidad. Al cerrar el patinaje se conserva el momento
 *    angular (de ahí sale el tirón de un embrague soltado de golpe).
 *  - Tracción limitada: si el eje motriz no agarra, el exceso se disipa como patinaje.
 *  - Sobrealimentación: turbo con lag/spool, blow-off o surge según la válvula;
 *    supercargador accionado por correa.
 */
export class VehicleSimulation {
  state: SimState = freshState();
  tuning: SimTuning = { ...DEFAULT_SIM_TUNING };

  private events: SimEvent[] = [];
  private rng: () => number;
  private acc = 0;
  /** Velocidad angular del motor (rad/s). */
  private we = 0;
  private idleI = 0;
  private dumped = false;
  private recentLoad = 0;
  private prevThrottle = 0;
  private pendingDump = 0;
  private starterT = 0;
  private chugPhase = 0;
  private flareT = 0;
  private startBlockedNoted = false;
  private stallT = 0;
  private limiterT = 0;
  private overrevCool = 0;
  private vPrev = 0;
  private popAcc = 0;

  constructor(
    public vehicle: VehicleConfig,
    private seed = 1234,
  ) {
    this.rng = mulberry32(seed);
    this.reset();
  }

  setVehicle(vehicle: VehicleConfig): void {
    this.vehicle = vehicle;
    this.reset();
  }

  /** Vuelve al estado inicial: motor apagado, punto muerto, auto detenido. */
  reset(): void {
    this.state = freshState();
    this.events = [];
    this.rng = mulberry32(this.seed);
    this.we = 0;
    this.idleI = 0;
    this.dumped = false;
    this.recentLoad = 0;
    this.prevThrottle = 0;
    this.pendingDump = 0;
    this.starterT = 0;
    this.chugPhase = 0;
    this.flareT = 0;
    this.startBlockedNoted = false;
    this.stallT = 0;
    this.limiterT = 0;
    this.overrevCool = 0;
    this.vPrev = 0;
    this.popAcc = 0;
    this.acc = 0;
  }

  drainEvents(): SimEvent[] {
    if (this.events.length === 0) return this.events;
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Capacidad nominal del embrague en Nm. */
  get clutchCapacityNm(): number {
    const { engine, induction, transmission } = this.vehicle;
    const maxTorque = engine.peakTorqueNm * (1 + induction.boostTorqueGain * induction.maxBoostBar);
    return transmission.clutchCapacityFactor * maxTorque;
  }

  /** Relación total (caja × diferencial) con signo; 0 en punto muerto. */
  gearRatio(gear: number): number {
    const tx = this.vehicle.transmission;
    if (gear === 0) return 0;
    if (gear < 0) return -tx.reverse * tx.finalDrive;
    return (tx.gears[gear - 1] ?? 0) * tx.finalDrive;
  }

  /**
   * Gira la llave. `start` es momentáneo: la UI debe volver a `on` al soltar.
   * - off → on: contacto, testigos y bomba de combustible (1.5 s).
   * - on → start: acciona el burro; si el motor ya corre no hace nada.
   * - cualquier → off: corta el motor.
   */
  setIgnition(pos: IgnitionPosition): void {
    const s = this.state;
    if (pos === s.ignition) return;
    const prev = s.ignition;
    if (pos === 'start' && prev === 'off') return; // hay que pasar por contacto
    s.ignition = pos;
    if (pos === 'off') {
      s.running = false;
      s.starting = false;
      s.fuelPumpT = 0;
      s.runningTime = 0;
      this.starterT = 0;
      this.emit({ type: 'ignitionOff' });
    } else if (pos === 'on' && prev === 'off') {
      s.fuelPumpT = 1.5;
      this.emit({ type: 'ignitionOn' });
      this.emit({ type: 'fuelPump', seconds: 1.5 });
    } else if (pos === 'start') {
      this.starterT = 0;
      this.startBlockedNoted = false;
    }
    if (pos !== 'start' && s.starting) {
      s.starting = false;
      this.starterT = 0;
      this.emit({ type: 'starterStop' });
    }
  }

  get crankTimeS(): number {
    return this.vehicle.engine.crankTimeS ?? 0.9;
  }

  /** Intenta meter un cambio. El grid/teclado llaman acá; el resultado sirve de feedback. */
  shiftTo(target: number): ShiftResult {
    const s = this.state;
    const tx = this.vehicle.transmission;
    if (target < -1 || target > tx.gears.length) return 'invalid';
    if (target === s.gear) return 'same';
    if (target === 0) {
      s.gear = 0;
      this.emit({ type: 'gearNeutral' });
      return 'ok';
    }
    if (tx.clutch === 'pedal' && s.clutchPedal < 0.72) {
      this.emit({ type: 'gearGrind', gear: target, reason: 'clutch' });
      return 'blocked';
    }
    if (target < 0 && Math.abs(s.speed) > 1.5) {
      this.emit({ type: 'gearGrind', gear: target, reason: 'speed' });
      return 'blocked';
    }
    s.gear = target;
    if (tx.clutch === 'none') s.shiftCut = 0.11;
    this.emit({ type: 'gearEngaged', gear: target });
    return 'ok';
  }

  /** Avanza `seconds` de tiempo simulado con pedales constantes (útil en tests). */
  step(seconds: number, pedals: Pedals): void {
    this.update(seconds, pedals, Infinity);
  }

  update(frameDt: number, pedals: Pedals, maxFrameDt = 0.05): void {
    this.acc += Math.min(frameDt, maxFrameDt);
    while (this.acc >= FIXED_DT) {
      this.substep(FIXED_DT, pedals);
      this.acc -= FIXED_DT;
    }
  }

  private emit(e: SimEvent): void {
    this.events.push(e);
  }

  // ---------------------------------------------------------------------------

  private substep(dt: number, ped: Pedals): void {
    const s = this.state;
    const { engine: eng, induction: ind, transmission: tx, chassis: ch, exhaust: exh } = this.vehicle;
    const tun = this.tuning;
    const ratio = this.gearRatio(s.gear);

    // 0) Llave: el burro gira solo con la llave en START y el motor apagado.
    const wantCrank = s.ignition === 'start' && !s.running;
    if (wantCrank && !s.starting) {
      s.starting = true;
      this.emit({ type: 'starterStart' });
    } else if (!wantCrank && s.starting) {
      s.starting = false;
      this.starterT = 0;
      this.emit({ type: 'starterStop' });
    }
    s.fuelPumpT = Math.max(0, s.fuelPumpT - dt);
    s.runningTime = s.running ? s.runningTime + dt : 0;
    if (this.flareT > 0) this.flareT -= dt;

    // 1) Pedales ---------------------------------------------------------------
    s.throttle = approach(s.throttle, ped.throttle, 7, 12, dt);
    s.brake = approach(s.brake, ped.brake, 9, 14, dt);
    s.shiftCut = Math.max(0, s.shiftCut - dt);
    s.jolt = Math.max(0, s.jolt - dt * 3.5);

    if (tx.clutch === 'pedal') {
      const rel = ped.softClutch ? tun.softReleaseTimeS : tun.clutchReleaseTimeS;
      s.clutchPedal = approach(s.clutchPedal, ped.clutch, 1 / tun.clutchPressTimeS, 1 / rel, dt);
      s.clutchEngage = 1 - smoothstep(0.12, 0.82, s.clutchPedal);
    } else {
      // Embrague automático: engancha con las rpm de salida o con la velocidad.
      let target = 0;
      if (s.gear !== 0 && s.shiftCut <= 0) {
        const launch = smoothstep(eng.idleRpm + 350, eng.idleRpm + 1700, s.rpm);
        const rolling = smoothstep(1.2, 4, Math.abs(s.speed));
        target = Math.max(launch, rolling);
      }
      s.clutchEngage = approach(s.clutchEngage, target, 6, 30, dt);
      s.clutchPedal = 1 - s.clutchEngage;
    }

    // 2) Combustible, ralentí, limitador -----------------------------------------
    const governorGain = tun.antiStall ? 2 : 1;
    const rpmErr = eng.idleRpm - s.rpm;
    if (s.running) {
      this.idleI = clamp(this.idleI + rpmErr * 0.0012 * governorGain * dt, 0, 0.34);
    } else {
      this.idleI = 0;
    }
    const idleCtl = s.running ? clamp(this.idleI + rpmErr * 0.0012 * governorGain, 0, 0.5) : 0;
    s.fuel = s.running ? Math.max(idleCtl, s.throttle, this.flareT > 0 ? clamp((Math.max(1400, eng.idleRpm * 1.3) - s.rpm) / 250, 0, 1) : 0) : 0;

    if (this.limiterT > 0) this.limiterT -= dt;
    if (s.running && s.rpm >= eng.limiterRpm && this.limiterT <= 0) {
      this.limiterT = 0.06;
      this.emit({ type: 'limiter' });
      if (this.rng() < exh.popIntensity * 0.5 * tun.popScale) {
        this.emit({ type: 'pop', intensity: 0.5 + this.rng() * 0.4, burst: 1 });
      }
    }
    s.limiterCut = this.limiterT > 0;

    // 3) Torque del motor ------------------------------------------------------------
    const x = s.rpm / eng.redlineRpm;
    const fuelEff = s.running && !s.limiterCut ? s.fuel : 0;
    const base = eng.peakTorqueNm * sampleCurve(eng.torqueCurve, x);
    const boostMul = 1 + ind.boostTorqueGain * s.boost;
    const cut = s.shiftCut > 0 ? 0 : 1;
    const tProd = base * fuelEff * boostMul * cut;
    const tLoss =
      eng.frictionNm +
      eng.frictionNmPerKrpm * (s.rpm / 1000) +
      eng.engineBrakingNm * (1 - fuelEff) * Math.pow(Math.max(x, 0), 1.1);
    let te = tProd - tLoss;
    if (s.starting) {
      // Burro de arranque: torque que cae con las rpm (equilibra en ~300 rpm) más
      // el pulso de cada compresión, que hace "chuguear" al motor y al auto en marcha.
      const starter = 95 * (1 - clamp(s.rpm / 380, 0, 1));
      const chugHz = (Math.max(s.rpm, 60) / 60) * (eng.cylinders / 2);
      this.chugPhase += 2 * Math.PI * chugHz * dt;
      te = starter * (1 + 0.45 * Math.sin(this.chugPhase)) - tLoss * 0.7;
    }
    if (this.we <= 0 && te < 0) te = 0;
    s.torqueNm = tProd;
    s.load = s.running ? clamp(s.limiterCut ? 0.25 : s.fuel * (0.65 + 0.35 * smoothstep(0.2, 0.9, x)), 0, 1) : 0;

    // 4) Resistencias del vehículo -----------------------------------------------------
    const m = ch.massKg;
    const r = ch.wheelRadiusM;
    const meff = m + ch.wheelInertiaKgM2 / (r * r);
    const sgn = clamp(s.speed / 0.15, -1, 1);
    const brakeF = s.brake * m * G * 1.05;
    const fStatic = ch.rollingResistance * m * G + brakeF;
    const fRes = sgn * fStatic + 0.5 * AIR_DENSITY * ch.cdA * s.speed * Math.abs(s.speed);
    const ie = eng.inertiaKgM2 * tun.inertiaScale;

    // 5) Acople motor <-> ruedas ---------------------------------------------------------
    const clutchNm = s.clutchEngage * this.clutchCapacityNm;
    // Anti-stall: abre el embrague a medida que las rpm se acercan al calado.
    const antiStallCut = tun.antiStall ? lerp(0.02, 1, smoothstep(eng.stallRpm * 1.15, eng.idleRpm * 0.9, s.rpm)) : 1;
    let tCap = ratio !== 0 ? clutchNm * antiStallCut : 0;
    let tractionLimited = false;
    if (ratio !== 0) {
      const capTrac = (ch.tractionG * m * G * r) / Math.abs(ratio);
      if (capTrac < tCap) {
        tCap = capTrac;
        tractionLimited = true;
      }
    }

    let newSpeed = s.speed;
    let locked = false;
    let slip = 0;
    let clutchTorque = 0;

    if (ratio === 0 || tCap < 1e-3) {
      // Desacoplado: el motor gira libre y el auto se frena solo con resistencias.
      this.we = Math.max(0, this.we + (te / ie) * dt);
      newSpeed = s.speed + (-fRes / meff) * dt;
      if (s.speed * newSpeed < 0) newSpeed = 0;
    } else {
      const iv = (meff * r * r) / (ratio * ratio);
      const tv = (-fRes * r) / ratio;
      const win = (s.speed / r) * ratio;
      const slip0 = this.we - win;
      const tLock = (iv * te - ie * tv) / (ie + iv);

      if ((s.clutchLocked || Math.abs(slip0) < 0.5) && Math.abs(tLock) <= tCap) {
        let w = win + ((te + tv) / (ie + iv)) * dt;
        let v = (w * r) / ratio;
        clutchTorque = tLock;
        locked = true;
        // Sostener el auto quieto si la fuerza motriz no vence rodadura + freno.
        if (Math.abs(v) < 0.05 && Math.abs((tLock * ratio) / r) < fStatic) {
          v = 0;
          w = 0;
        }
        this.we = Math.max(0, w);
        newSpeed = v;
      } else {
        const dir = Math.abs(slip0) > 0.5 ? Math.sign(slip0) : Math.sign(tLock) || 1;
        clutchTorque = dir * tCap;
        let weN = this.we + ((te - clutchTorque) / ie) * dt;
        let winN = win + ((clutchTorque + tv) / iv) * dt;
        if (Math.abs(slip0) > 0.5 && (weN - winN) * slip0 < 0) {
          // El patinaje se cierra en este paso: conserva el momento angular (tirón).
          const w = (ie * weN + iv * winN) / (ie + iv);
          weN = w;
          winN = w;
          locked = true;
        }
        this.we = Math.max(0, weN);
        newSpeed = (winN * r) / ratio;
        slip = Math.abs(weN - winN);
      }
    }

    // 6) Eventos de embrague y neumáticos -------------------------------------------------
    if (ratio !== 0 && s.clutchEngage > 0.35 && this.pendingDump === 0 && !s.clutchLocked) {
      const win = (s.speed / r) * ratio;
      const sev = clamp((Math.abs(this.we - win) - 25) / 220, 0, 1);
      this.pendingDump = sev > 0.1 ? sev : -1;
    }
    if (s.clutchEngage < 0.15) this.pendingDump = 0;
    if (locked && !s.clutchLocked && this.pendingDump > 0) {
      this.emit({ type: 'clutchDump', severity: this.pendingDump });
      s.jolt = Math.max(s.jolt, this.pendingDump);
      this.pendingDump = -1;
    }
    s.clutchLocked = locked;
    s.clutchSlip = slip;
    const slipping = !locked && ratio !== 0 && tCap > 1e-3 && !s.starting;
    s.clutchSlipAmount = slipping && !tractionLimited ? clamp(slip / 90, 0, 1) * clamp(s.clutchEngage * 1.6, 0, 1) : 0;
    s.tireSlip = expSmooth(
      s.tireSlip,
      slipping && tractionLimited ? clamp(slip / 70, 0, 1) : 0,
      0.06,
      dt,
    );

    this.we = Math.min(this.we, 1.6 * eng.limiterRpm * RPM_TO_RAD);
    s.rpm = this.we * RAD_TO_RPM;
    s.speed = newSpeed;
    s.speedKmh = s.speed * MS_TO_KMH;
    s.accel = expSmooth(s.accel, (s.speed - this.vPrev) / dt, 0.08, dt);
    this.vPrev = s.speed;

    if (locked && s.running && s.rpm > eng.redlineRpm * 1.07) {
      this.overrevCool -= dt;
      if (this.overrevCool <= 0) {
        this.overrevCool = 0.8;
        this.emit({ type: 'overrev' });
      }
    }

    // 7) Arranque: el motor solo enciende si el burro lo gira libre (neutro / embrague pisado).
    if (s.starting) {
      if (ratio !== 0 && s.clutchEngage > 0.3) {
        this.starterT = 0;
        if (!this.startBlockedNoted) {
          this.startBlockedNoted = true;
          this.emit({ type: 'startBlocked' });
        }
      } else {
        this.starterT += dt;
        if (this.starterT >= this.crankTimeS) {
          s.starting = false;
          s.running = true;
          this.starterT = 0;
          this.flareT = 0.55;
          this.idleI = 0.25;
          this.we = Math.max(this.we, 330 * RPM_TO_RAD);
          this.emit({ type: 'starterStop' });
          this.emit({ type: 'engineStart' });
        }
      }
    }

    // 7b) Calado: la llave vuelve a ON y hay que volver a girarla a START.
    if (s.running) {
      if (s.rpm < eng.stallRpm) {
        this.stallT += dt;
        if (this.stallT > 0.22) {
          s.running = false;
          s.ignition = 'on';
          this.stallT = 0;
          this.emit({ type: 'engineStall' });
        }
      } else {
        this.stallT = 0;
      }
    }

    // 8) Sobrealimentación --------------------------------------------------------------------
    this.updateInduction(dt);

    // 9) Pops & bangs --------------------------------------------------------------------------
    this.updatePops(dt);
    this.prevThrottle = s.throttle;
  }

  private updateInduction(dt: number): void {
    const s = this.state;
    const { engine: eng, induction: ind } = this.vehicle;
    const tun = this.tuning;
    if (ind.type === 'na') {
      s.boost = 0;
      s.turboSpeed = 0;
      return;
    }
    const maxB = ind.maxBoostBar * tun.boostScale;
    const open = s.throttle > 0.2;
    const burning = s.running && !s.limiterCut;

    if (ind.type === 'supercharger') {
      const x = clamp(s.rpm / eng.redlineRpm, 0, 1.2);
      const target = burning && open ? maxB * Math.pow(x, 1.25) * clamp(s.throttle, 0, 1) : 0;
      const before = s.boost;
      s.boost = expSmooth(s.boost, target, open ? 0.12 : 0.1, dt);
      s.turboSpeed = x;
      if (open) this.dumped = false;
      if (!open && !this.dumped && before > 0.25 * maxB) {
        this.dumped = true;
        this.emit({ type: 'bypass', intensity: clamp(before / maxB, 0.15, 1) });
      }
      return;
    }

    // Turbo.
    const coupled = s.gear !== 0 && s.clutchEngage > 0.5;
    const loadFactor = coupled ? (Math.abs(s.gear) === 1 ? 0.8 : 1) : 0.55;
    const rpmF = smoothstep(ind.spoolStartRpm, ind.spoolFullRpm, s.rpm);
    const drive = burning ? Math.pow(clamp(s.throttle, 0, 1), 0.9) * rpmF * loadFactor : 0;
    const tauUp = ind.spoolTimeS * lerp(1.3, 0.6, rpmF);
    s.turboSpeed = expSmooth(s.turboSpeed, drive, drive > s.turboSpeed ? tauUp : ind.decayTimeS, dt);

    if (open) {
      this.dumped = false;
      if (s.surgeActive) this.endSurge();
      s.boost = expSmooth(s.boost, maxB * Math.pow(s.turboSpeed, 1.15), 0.1, dt);
      return;
    }

    // Acelerador cerrado con presión atrapada aguas arriba de la mariposa.
    if (s.boost <= 0.06) {
      s.boost = expSmooth(s.boost, 0, 0.2, dt);
      if (s.surgeActive) this.endSurge();
      return;
    }
    if (ind.dumpValve === 'none') {
      if (!s.surgeActive && s.boost > ind.surgeThresholdBar * tun.surgeScale) {
        s.surgeActive = true;
        this.emit({ type: 'surgeStart', intensity: clamp(s.boost / maxB, 0.1, 1) });
      }
      s.boost *= Math.exp(-dt / 1.15);
      const p = clamp(s.boost / maxB, 0, 1);
      s.surgeAmount = s.surgeActive ? p * clamp(0.4 + s.turboSpeed, 0, 1) : 0;
      s.surgeRate = 7 + 15 * p;
    } else {
      if (!this.dumped && s.boost > Math.min(ind.surgeThresholdBar, 0.12)) {
        this.dumped = true;
        this.emit({
          type: 'blowOff',
          intensity: clamp(s.boost / maxB, 0.08, 1),
          valve: ind.dumpValve,
        });
      }
      s.boost *= Math.exp(-dt / (ind.dumpValve === 'atmospheric' ? 0.14 : 0.22));
    }
  }

  private endSurge(): void {
    const s = this.state;
    s.surgeActive = false;
    s.surgeAmount = 0;
    s.surgeRate = 0;
  }

  private updatePops(dt: number): void {
    const s = this.state;
    const { engine: eng, exhaust: exh } = this.vehicle;
    const tun = this.tuning;
    if (exh.popIntensity <= 0 || !s.running) {
      this.recentLoad = Math.max(0, this.recentLoad - dt);
      return;
    }
    // "Calor" en el escape: se acumula acelerando fuerte y se disipa en ~1 s.
    if (s.throttle > 0.5 && s.rpm > 2500) {
      this.recentLoad = approach(this.recentLoad, s.throttle, 4, 0, dt);
    } else {
      this.recentLoad = Math.max(0, this.recentLoad - dt / 1.2);
    }
    const x = clamp(s.rpm / eng.redlineRpm, 0, 1.2);

    // Primer estampido al levantar el pie con las rpm altas.
    if (this.prevThrottle > 0.6 && s.throttle < 0.5 && s.rpm > exh.popMinRpm && !s.limiterCut) {
      if (this.rng() < exh.popIntensity * 0.7 * tun.popScale) {
        this.emit({ type: 'pop', intensity: clamp(0.5 + 0.5 * this.recentLoad, 0, 1), burst: 1 });
      }
    }

    if (s.throttle < 0.12 && s.rpm > exh.popMinRpm && this.recentLoad > 0.2) {
      const rate = exh.popIntensity * tun.popScale * (2 + 9 * x) * this.recentLoad;
      this.popAcc += rate * dt;
      if (this.popAcc >= 1 + this.rng() * 0.5) {
        this.popAcc = 0;
        const crackle = this.rng() < exh.crackle;
        this.emit({
          type: 'pop',
          intensity: clamp((0.25 + 0.75 * this.rng()) * (0.4 + 0.6 * this.recentLoad), 0, 1),
          burst: crackle ? 2 + Math.floor(this.rng() * 4) : 1,
        });
      }
    }
  }
}
