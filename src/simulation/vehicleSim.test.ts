import { describe, expect, it } from 'vitest';
import { VEHICLES, getVehicle } from '../vehicles/catalog';
import { VehicleSimulation } from './vehicleSim';
import { NO_PEDALS, type Pedals, type SimEvent } from './types';

const P = (o: Partial<Pedals>): Pedals => ({ ...NO_PEDALS, ...o });

/** Contacto + burro hasta que enciende, y suelta la llave a ON. */
function boot(id: string): VehicleSimulation {
  const sim = new VehicleSimulation(getVehicle(id));
  sim.setIgnition('on');
  sim.step(0.3, NO_PEDALS);
  sim.setIgnition('start');
  sim.step(sim.crankTimeS + 0.3, NO_PEDALS);
  expect(sim.state.running).toBe(true);
  sim.setIgnition('on');
  sim.step(1.5, NO_PEDALS);
  expect(sim.state.running).toBe(true);
  return sim;
}

/** Corre con pedales fijos y devuelve los eventos emitidos. */
function run(sim: VehicleSimulation, seconds: number, pedals: Pedals): SimEvent[] {
  const out: SimEvent[] = [];
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    sim.update(dt, pedals);
    out.push(...sim.drainEvents());
  }
  return out;
}

describe('llave de encendido', () => {
  it('el auto nace con llave en OFF y motor apagado', () => {
    const sim = new VehicleSimulation(getVehicle('compacto-16'));
    expect(sim.state.ignition).toBe('off');
    expect(sim.state.running).toBe(false);
    sim.step(1, NO_PEDALS);
    expect(sim.state.rpm).toBe(0);
  });

  it('no se puede pasar de OFF directo a START', () => {
    const sim = new VehicleSimulation(getVehicle('compacto-16'));
    sim.setIgnition('start');
    expect(sim.state.ignition).toBe('off');
  });

  it('ON: bomba de combustible 1.5 s, motor detenido en 0 rpm', () => {
    const sim = new VehicleSimulation(getVehicle('compacto-16'));
    sim.setIgnition('on');
    const ev = sim.drainEvents();
    expect(ev.some((e) => e.type === 'fuelPump')).toBe(true);
    expect(sim.state.fuelPumpT).toBeCloseTo(1.5, 1);
    sim.step(2, NO_PEDALS);
    expect(sim.state.fuelPumpT).toBe(0);
    expect(sim.state.running).toBe(false);
    expect(sim.state.rpm).toBe(0);
  });

  it.each(VEHICLES.map((v) => v.id))('%s: el burro gira ~250-350 rpm y enciende con flare', (id) => {
    const sim = new VehicleSimulation(getVehicle(id));
    sim.setIgnition('on');
    sim.setIgnition('start');
    const dt = 1 / 60;
    let crankRpm = 0;
    let peak = 0;
    let started = false;
    const idle = sim.vehicle.engine.idleRpm;
    for (let t = 0; t < 3 && !started; t += dt) {
      sim.update(dt, NO_PEDALS);
      if (sim.state.starting && t > 0.3) crankRpm = sim.state.rpm;
      started = sim.state.running;
    }
    expect(started).toBe(true);
    expect(crankRpm).toBeGreaterThan(200);
    expect(crankRpm).toBeLessThan(380);
    for (let t = 0; t < 1.5; t += dt) {
      sim.update(dt, NO_PEDALS);
      peak = Math.max(peak, sim.state.rpm);
    }
    expect(peak).toBeGreaterThan(Math.max(idle * 1.25, 1250)); // flare inicial (~1400)
    expect(peak).toBeLessThan(2200);
    sim.setIgnition('on');
    sim.step(3, NO_PEDALS);
    expect(sim.state.rpm).toBeGreaterThan(idle * 0.93);
    expect(sim.state.rpm).toBeLessThan(idle * 1.08);
  });

  it('suelta la llave antes de que encienda: no arranca', () => {
    const sim = new VehicleSimulation(getVehicle('v8-blower'));
    sim.setIgnition('on');
    sim.setIgnition('start');
    sim.step(0.4, NO_PEDALS);
    sim.setIgnition('on');
    sim.step(2, NO_PEDALS);
    expect(sim.state.running).toBe(false);
    expect(sim.state.rpm).toBeLessThan(5);
  });

  it('con marcha puesta y sin embrague, START tironea y no enciende', () => {
    const sim = new VehicleSimulation(getVehicle('compacto-16'));
    sim.setIgnition('on');
    sim.step(0.2, P({ clutch: 1 }));
    sim.shiftTo(1);
    sim.drainEvents();
    sim.setIgnition('start');
    const ev = run(sim, 3, NO_PEDALS);
    expect(sim.state.running).toBe(false);
    expect(ev.some((e) => e.type === 'startBlocked')).toBe(true);
    expect(sim.state.speedKmh).toBeGreaterThan(0.3); // tirón hacia adelante
  });

  it('con marcha puesta y embrague pisado, enciende normalmente', () => {
    const sim = new VehicleSimulation(getVehicle('compacto-16'));
    sim.setIgnition('on');
    sim.step(0.2, P({ clutch: 1 }));
    sim.shiftTo(1);
    sim.setIgnition('start');
    run(sim, 2, P({ clutch: 1 }));
    expect(sim.state.running).toBe(true);
  });

  it('al calarse la llave vuelve a ON, rpm a 0, y hay que volver a arrancar', () => {
    const sim = boot('compacto-16');
    run(sim, 0.5, P({ clutch: 1 }));
    sim.shiftTo(1);
    run(sim, 1, P({ clutch: 1, throttle: 0.8 }));
    run(sim, 2.5, P({ throttle: 0.8 }));
    const ev = run(sim, 5, P({ brake: 1 }));
    expect(ev.some((e) => e.type === 'engineStall')).toBe(true);
    expect(sim.state.running).toBe(false);
    expect(sim.state.ignition).toBe('on');
    run(sim, 3, P({ brake: 1, clutch: 1 }));
    expect(sim.state.rpm).toBeLessThan(5);
    sim.shiftTo(0);
    sim.setIgnition('start');
    run(sim, 2, P({ brake: 1 }));
    expect(sim.state.running).toBe(true);
  });

  it('OFF corta el motor en marcha', () => {
    const sim = boot('compacto-16');
    sim.setIgnition('off');
    run(sim, 3, NO_PEDALS);
    expect(sim.state.running).toBe(false);
    expect(sim.state.rpm).toBeLessThan(5);
  });
});

describe('arranque y ralentí', () => {
  it.each(VEHICLES.map((v) => v.id))('%s se estabiliza en ralentí', (id) => {
    const sim = boot(id);
    run(sim, 3, NO_PEDALS);
    const idle = sim.vehicle.engine.idleRpm;
    expect(sim.state.rpm).toBeGreaterThan(idle * 0.93);
    expect(sim.state.rpm).toBeLessThan(idle * 1.08);
  });
});

describe('acelerador y limitador', () => {
  it('sube las rpm en vacío y corta en el limitador', () => {
    const sim = boot('compacto-16');
    const ev = run(sim, 4, P({ throttle: 1 }));
    expect(sim.state.rpm).toBeGreaterThan(sim.vehicle.engine.redlineRpm * 0.9);
    expect(sim.state.rpm).toBeLessThan(sim.vehicle.engine.limiterRpm + 200);
    expect(ev.filter((e) => e.type === 'limiter').length).toBeGreaterThan(5);
  });
});

describe('embrague y caja', () => {
  it('bloquea el cambio sin embrague y lo permite con embrague', () => {
    const sim = boot('compacto-16');
    expect(sim.shiftTo(1)).toBe('blocked');
    expect(sim.drainEvents().some((e) => e.type === 'gearGrind')).toBe(true);
    run(sim, 0.5, P({ clutch: 1 }));
    expect(sim.shiftTo(1)).toBe('ok');
    expect(sim.state.gear).toBe(1);
  });

  it('al ralentí en 1ª sin acelerar el auto "arrastra" (creep) sin calarse', () => {
    const sim = boot('compacto-16');
    run(sim, 0.5, P({ clutch: 1 }));
    sim.shiftTo(1);
    const ev = run(sim, 4, NO_PEDALS);
    expect(ev.some((e) => e.type === 'engineStall')).toBe(false);
    expect(sim.state.speedKmh).toBeGreaterThan(2);
    expect(sim.state.speedKmh).toBeLessThan(15);
  });

  it('se cala si se frena a fondo con la marcha acoplada y sin embrague', () => {
    const sim = boot('compacto-16');
    run(sim, 0.5, P({ clutch: 1 }));
    sim.shiftTo(1);
    run(sim, 1, P({ clutch: 1, throttle: 0.8 }));
    run(sim, 2.5, P({ throttle: 0.8 }));
    expect(sim.state.speedKmh).toBeGreaterThan(10);
    const ev = run(sim, 4, P({ brake: 1 }));
    expect(ev.some((e) => e.type === 'engineStall')).toBe(true);
    expect(sim.state.running).toBe(false);
  });

  it('no se cala con anti-stall activo', () => {
    const sim = boot('compacto-16');
    sim.tuning.antiStall = true;
    run(sim, 0.5, P({ clutch: 1 }));
    sim.shiftTo(1);
    run(sim, 1, P({ clutch: 1, throttle: 0.8 }));
    run(sim, 2.5, P({ throttle: 0.8 }));
    const ev = run(sim, 4, P({ brake: 1 }));
    expect(ev.some((e) => e.type === 'engineStall')).toBe(false);
  });

  it('arranca y avanza soltando el embrague con acelerador (lanzamiento)', () => {
    const sim = boot('compacto-16');
    run(sim, 0.5, P({ clutch: 1 }));
    sim.shiftTo(1);
    run(sim, 0.4, P({ clutch: 1, throttle: 0.5 }));
    const ev = run(sim, 4, P({ throttle: 0.8 }));
    expect(ev.some((e) => e.type === 'engineStall')).toBe(false);
    expect(sim.state.speedKmh).toBeGreaterThan(25);
    expect(sim.state.clutchLocked).toBe(true);
  });

  it('genera un golpe de embrague al soltarlo de golpe con rpm altas', () => {
    const sim = boot('compacto-16');
    run(sim, 0.5, P({ clutch: 1 }));
    sim.shiftTo(1);
    run(sim, 1.2, P({ clutch: 1, throttle: 1 }));
    const ev = run(sim, 1.5, P({ clutch: 0, throttle: 1 }));
    const dump = ev.find((e) => e.type === 'clutchDump');
    expect(dump).toBeDefined();
  });

  it('dogbox: cambia sin embrague y sin raspar', () => {
    const sim = boot('dogbox-sprint');
    expect(sim.shiftTo(1)).toBe('ok');
    run(sim, 0.1, NO_PEDALS);
    run(sim, 4, P({ throttle: 1 }));
    expect(sim.state.speedKmh).toBeGreaterThan(30);
    expect(sim.shiftTo(2)).toBe('ok');
  });
});

describe('sobrealimentación', () => {
  /** Sale en 1ª pre-revolucionando y acelera a fondo hasta que el turbo carga. */
  function fullThrottleInFirst(id: string): VehicleSimulation {
    const sim = boot(id);
    run(sim, 0.5, P({ clutch: 1 }));
    sim.shiftTo(1);
    run(sim, 0.8, P({ clutch: 1, throttle: 0.7 }));
    run(sim, 2.2, P({ throttle: 1 }));
    return sim;
  }

  it('turbo sin blow-off: acumula boost y entra en surge al soltar', () => {
    const sim = fullThrottleInFirst('sututu-gt');
    expect(sim.state.boost).toBeGreaterThan(0.4);
    const ev = run(sim, 0.3, NO_PEDALS);
    expect(ev.some((e) => e.type === 'surgeStart')).toBe(true);
    expect(sim.state.surgeActive).toBe(true);
    expect(sim.state.surgeAmount).toBeGreaterThan(0.1);
    run(sim, 6, NO_PEDALS);
    expect(sim.state.surgeActive).toBe(false);
  });

  it('turbo con blow-off: descarga y no hay surge', () => {
    const sim = fullThrottleInFirst('rally-psshh');
    expect(sim.state.boost).toBeGreaterThan(0.3);
    const ev = run(sim, 0.5, NO_PEDALS);
    expect(ev.some((e) => e.type === 'blowOff')).toBe(true);
    expect(ev.some((e) => e.type === 'surgeStart')).toBe(false);
    expect(sim.state.boost).toBeLessThan(0.1);
  });

  it('en vacío (embrague pisado) también carga y descarga con el turbo', () => {
    const sim = boot('rally-psshh');
    run(sim, 2.5, P({ throttle: 1 }));
    expect(sim.state.boost).toBeGreaterThan(0.15);
    const ev = run(sim, 0.4, NO_PEDALS);
    expect(ev.some((e) => e.type === 'blowOff')).toBe(true);
  });

  it('supercargador: boost casi inmediato proporcional a las rpm', () => {
    const sim = boot('v8-blower');
    run(sim, 1.2, P({ throttle: 1 }));
    expect(sim.state.boost).toBeGreaterThan(0.1);
    expect(sim.state.turboSpeed).toBeGreaterThan(0.3);
  });

  it('atmosférico: sin boost', () => {
    const sim = boot('compacto-16');
    run(sim, 2, P({ throttle: 1 }));
    expect(sim.state.boost).toBe(0);
  });
});

describe('pops & bangs', () => {
  it('el rally emite pops al soltar el acelerador a rpm altas', () => {
    const sim = boot('rally-psshh');
    run(sim, 3, P({ throttle: 1 }));
    const ev = run(sim, 1.5, NO_PEDALS);
    expect(ev.filter((e) => e.type === 'pop').length).toBeGreaterThan(0);
  });

  it('el compacto casi no hace pops', () => {
    const sim = boot('compacto-16');
    run(sim, 3, P({ throttle: 1 }));
    const ev = run(sim, 1.5, NO_PEDALS);
    expect(ev.filter((e) => e.type === 'pop').length).toBeLessThanOrEqual(1);
  });
});
