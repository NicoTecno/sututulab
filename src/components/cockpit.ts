import type { AudioTuning } from '../audio/tuning';
import type { InputController } from '../simulation/input';
import type { ShiftController } from './shiftGrid';
import { clamp } from '../simulation/math';
import type { IgnitionPosition, SimState, SimTuning } from '../simulation/types';
import type { VehicleConfig } from '../vehicles/types';
import { AudioControls } from './audioControls';
import { DebugPanel } from './debugPanel';
import { el } from './dom';
import { RadialGauge } from './gauge';
import { KeySwitch } from './keySwitch';
import { Pedals } from './pedals';
import { ShiftGrid } from './shiftGrid';
import { VehicleSelector } from './vehicleSelector';

export type ToastKind = 'info' | 'warn' | 'bad' | 'good';

export interface CockpitDeps {
  vehicles: VehicleConfig[];
  input: InputController;
  shifter: ShiftController;
  simTuning: SimTuning;
  audioTuning: AudioTuning;
  onSelectVehicle: (v: VehicleConfig) => void;
  onIgnition: (pos: IgnitionPosition) => void;
  onStart: () => void;
  onResetTuning: () => void;
}

const LAMPS = [
  ['battery', 'BAT'],
  ['oil', 'ACEITE'],
  ['check', 'CHECK'],
  ['limiter', 'CORTE'],
  ['boost', 'BOOST'],
  ['surge', 'SURGE'],
  ['slip', 'EMBRAGUE'],
  ['wheelspin', 'PATINA'],
  ['overrev', 'SOBRERREV'],
] as const;
type LampId = (typeof LAMPS)[number][0];

const IDLE_HINT = 'Soltá el embrague despacio (Shift) para no calar. Levantá el pie con boost cargado y escuchá.';

/**
 * Cockpit / banco de pruebas. En escritorio (≥1024 px) ocupa una sola pantalla
 * (100dvh): arriba garage + testigos + llave, en el centro los relojes y abajo
 * grilla de cambios, estado y pedales. En pantallas chicas fluye en vertical.
 */
export class Cockpit {
  readonly audioControls: AudioControls;
  readonly debug: DebugPanel;
  readonly selector: VehicleSelector;
  readonly grid: ShiftGrid;
  readonly keySwitch: KeySwitch;
  private pedals: Pedals;
  private speedo: RadialGauge;
  private tach: RadialGauge;
  private boostG: RadialGauge;
  private dash: HTMLElement;
  private gearEl: HTMLElement;
  private gearSub: HTMLElement;
  private lamps = {} as Record<LampId, HTMLElement>;
  private toast: HTMLElement;
  private toastT = 0;
  private vehicleName: HTMLElement;
  private overlay: HTMLElement;
  private vehicle: VehicleConfig;

  constructor(
    root: HTMLElement,
    private deps: CockpitDeps,
  ) {
    this.vehicle = deps.vehicles[0];
    this.audioControls = new AudioControls(deps.audioTuning);
    this.selector = new VehicleSelector(deps.vehicles, deps.onSelectVehicle);
    this.pedals = new Pedals(deps.input);
    this.keySwitch = new KeySwitch(deps.onIgnition);

    this.debug = new DebugPanel(deps.simTuning, deps.audioTuning, (on) => (this.grid.followCursor = on));
    this.debug.resetDefaults = deps.onResetTuning;
    const debugBtn = el('button', { type: 'button', class: 'btn', title: 'Telemetría y ajustes (F2 o `)' }, 'Debug');
    debugBtn.addEventListener('click', () => {
      debugBtn.blur();
      this.toggleDebug();
    });

    this.vehicleName = el('span', { class: 'vehicle-name' });
    const header = el(
      'header',
      { class: 'topbar' },
      el('div', { class: 'brand' }, el('span', { class: 'brand-mark' }), el('h1', {}, 'Sututu', el('em', {}, 'Lab'))),
      this.vehicleName,
      el('div', { class: 'spacer' }),
      this.audioControls.root,
      debugBtn,
    );

    // --- Zona superior: garage, testigos, llave ---
    const lampRow = el('div', { class: 'lamps' });
    for (const [id, label] of LAMPS) {
      const lamp = el('span', { class: `lamp lamp-${id}` }, label);
      this.lamps[id] = lamp;
      lampRow.append(lamp);
    }
    const strip = el(
      'section',
      { class: 'strip' },
      el('aside', { class: 'panel garage' }, el('h2', {}, 'Garage'), this.selector.root),
      el('div', { class: 'panel lamps-panel' }, el('h2', {}, 'Tablero'), lampRow),
      el('div', { class: 'panel key-panel' }, el('h2', {}, 'Llave'), this.keySwitch.root),
    );

    // --- Relojes ---
    const speedCanvas = el('canvas', { class: 'gauge-canvas' });
    const tachCanvas = el('canvas', { class: 'gauge-canvas' });
    const boostCanvas = el('canvas', { class: 'gauge-canvas' });
    this.speedo = new RadialGauge(speedCanvas, {
      title: 'Velocidad', unit: 'km/h', min: 0, max: 320, majorStep: 40, minorPerMajor: 4, accent: '#2dd4bf',
    });
    this.tach = new RadialGauge(tachCanvas, {
      title: 'Motor', unit: 'rpm', min: 0, max: 9000, majorStep: 1000, minorPerMajor: 5, labelDiv: 1000, redFrom: 7000, accent: '#ffb020',
    });
    this.boostG = new RadialGauge(boostCanvas, {
      title: 'Boost', unit: 'bar', min: 0, max: 1.6, majorStep: 0.2, minorPerMajor: 2, accent: '#60a5fa', fillArc: true, decimals: 2,
    });
    this.dash = el(
      'section',
      { class: 'panel dash' },
      el(
        'div',
        { class: 'gauges' },
        el('div', { class: 'gauge side' }, speedCanvas),
        el('div', { class: 'gauge main' }, tachCanvas),
        el('div', { class: 'gauge side' }, boostCanvas),
      ),
    );

    // --- Zona inferior: grilla · estado · pedales ---
    this.gearEl = el('div', { class: 'gear-digit' }, 'N');
    this.gearSub = el('div', { class: 'gear-sub' }, 'llave OFF');
    this.toast = el('div', { class: 'toast', role: 'status' });
    const gridCanvas = el('canvas', { class: 'grid-canvas', ariaLabel: 'Grilla de cambios' });
    this.grid = new ShiftGrid(gridCanvas, deps.shifter, 6);
    this.grid.onBlocked = (g) => this.onGridBlocked(g);

    const controls = el(
      'section',
      { class: 'panel controls' },
      el('div', { class: 'grid-wrap' }, gridCanvas),
      el(
        'div',
        { class: 'status' },
        el('div', { class: 'gear-box' }, this.gearEl, this.gearSub),
        this.toast,
        el(
          'ul',
          { class: 'keys' },
          el('li', {}, el('kbd', {}, 'W'), ' acelerar'),
          el('li', {}, el('kbd', {}, 'S'), ' frenar'),
          el('li', {}, el('kbd', {}, 'Espacio'), ' embrague'),
          el('li', {}, el('kbd', {}, 'Shift'), ' soltado suave'),
          el('li', {}, el('kbd', {}, 'I'), ' contacto'),
          el('li', {}, el('kbd', {}, 'E'), ' START (mantener)'),
          el('li', {}, el('kbd', {}, '0-6 R'), ' cambio directo'),
          el('li', {}, el('kbd', {}, 'M'), ' mute'),
        ),
      ),
      this.pedals.root,
    );

    const main = el('main', { class: 'bench' }, strip, this.dash, controls);
    // El debug va como panel flotante en escritorio, así no mueve el layout.
    this.debug.root.classList.add('floating');

    // --- Pantalla de inicio (necesaria para habilitar audio) ---
    const startBtn = el('button', { type: 'button', class: 'btn primary big' }, 'Entrar al cockpit');
    startBtn.addEventListener('click', () => deps.onStart());
    this.overlay = el(
      'div',
      { class: 'overlay' },
      el(
        'div',
        { class: 'overlay-card' },
        el('h1', {}, 'Sututu', el('em', {}, 'Lab')),
        el('p', {}, 'Banco de pruebas de conducción manual y acústica vehicular. Todo el sonido se sintetiza en tiempo real con Web Audio.'),
        el('p', { class: 'overlay-hint' }, 'El auto arranca con la llave en OFF: girala a ON y mantené START. Auriculares o buenos parlantes recomendados.'),
        startBtn,
        el('p', { class: 'overlay-keys' }, el('kbd', {}, 'I'), ' contacto · ', el('kbd', {}, 'E'), ' START · ', el('kbd', {}, 'W'), ' acelerar · ', el('kbd', {}, 'S'), ' frenar · ', el('kbd', {}, 'Espacio'), ' embrague'),
      ),
    );

    root.append(header, main, this.debug.root, this.overlay);
    this.setVehicle(this.vehicle);
  }

  hideOverlay(): void {
    this.overlay.hidden = true;
  }

  toggleDebug(): void {
    this.debug.toggle();
  }

  setVehicle(v: VehicleConfig): void {
    this.vehicle = v;
    this.selector.setActive(v.id);
    this.vehicleName.textContent = `${v.name} — ${v.subtitle}`;
    const tachMax = Math.ceil((v.engine.limiterRpm + 300) / 1000) * 1000;
    this.tach.configure({ max: tachMax, redFrom: v.engine.redlineRpm });
    this.boostG.configure({ max: Math.max(0.6, Math.ceil(v.induction.maxBoostBar * 1.15 * 5) / 5) });
    this.grid.setForwardGears(v.transmission.gears.length);
    this.pedals.setClutchless(v.transmission.clutch === 'none');
    this.lamps.boost.classList.toggle('na', v.induction.type === 'na');
    this.lamps.surge.classList.toggle('na', v.induction.dumpValve !== 'none' || v.induction.type !== 'turbo');
  }

  /** Mensaje breve en pantalla (feedback de errores y eventos). */
  flash(msg: string, kind: ToastKind = 'info', seconds = 1.8): void {
    this.toast.textContent = msg;
    this.toast.dataset.kind = kind;
    this.toast.classList.add('show');
    this.toastT = seconds;
  }

  private onGridBlocked(gear: number): void {
    const g = gear < 0 ? 'reversa' : `${gear}ª`;
    this.flash(`¡Raspa! Pisá el embrague (Espacio) antes de meter ${g}`, 'bad', 2.2);
  }

  update(s: SimState, dt: number): void {
    const v = this.vehicle;
    const lit = s.ignition !== 'off';
    this.speedo.setDim(!lit);
    this.tach.setDim(!lit);
    this.boostG.setDim(!lit || v.induction.type === 'na');
    this.speedo.draw(Math.abs(s.speedKmh), dt);
    this.tach.draw(s.rpm, dt);
    this.boostG.draw(Math.max(0, s.boost), dt);
    this.pedals.update(s);
    this.keySwitch.update(s);
    this.grid.update(dt);
    this.debug.update(s, v, dt);

    this.gearEl.textContent = s.gear === 0 ? 'N' : s.gear < 0 ? 'R' : String(s.gear);
    this.gearEl.classList.toggle('neutral', s.gear === 0);
    this.gearSub.textContent = !lit
      ? 'llave OFF'
      : s.starting
        ? 'arrancando…'
        : !s.running
          ? 'contacto · motor apagado'
          : s.gear === 0
            ? 'punto muerto'
            : s.clutchLocked
              ? 'acoplado'
              : 'patinando';
    this.dash.classList.toggle('is-off', !lit);

    const on = (id: LampId, cond: boolean) => this.lamps[id].classList.toggle('on', lit && cond);
    on('battery', !s.running);
    on('oil', !s.running);
    on('check', !s.running || s.runningTime < 2.5);
    on('limiter', s.limiterCut);
    on('boost', s.boost > 0.1);
    on('surge', s.surgeActive);
    on('slip', s.clutchSlipAmount > 0.15);
    on('wheelspin', s.tireSlip > 0.15);
    on('overrev', s.rpm > v.engine.redlineRpm * 1.05);

    // Sacudón de cabina por golpes de embrague + cabeceo por aceleración.
    const jolt = s.jolt * 5;
    const pitch = clamp(-s.accel * 0.35, -3, 3);
    this.dash.style.transform =
      jolt > 0.05 || Math.abs(pitch) > 0.05
        ? `translate(${((Math.random() - 0.5) * jolt).toFixed(2)}px, ${(pitch + (Math.random() - 0.5) * jolt).toFixed(2)}px)`
        : '';

    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) this.toast.classList.remove('show');
    }
    if (!this.toast.classList.contains('show')) {
      const hint = !lit ? 'Girá la llave a ON (I) y mantené START (E).' : !s.running && !s.starting ? 'Mantené START (E) para arrancar. Con marcha puesta, pisá el embrague.' : IDLE_HINT;
      if (this.toast.textContent !== hint) {
        this.toast.textContent = hint;
        delete this.toast.dataset.kind;
      }
    }
  }
}
