import './styles.css';
import { AudioEngine } from './audio/audioEngine';
import { DEFAULT_AUDIO_TUNING, type AudioTuning } from './audio/tuning';
import { Cockpit } from './components/cockpit';
import { InputController } from './simulation/input';
import { DEFAULT_SIM_TUNING, type IgnitionPosition, type SimEvent } from './simulation/types';
import { VehicleSimulation } from './simulation/vehicleSim';
import { VEHICLES } from './vehicles/catalog';
import type { VehicleConfig } from './vehicles/types';

const app = document.getElementById('app')!;

const sim = new VehicleSimulation(VEHICLES[0]);
const input = new InputController(window);
const audioTuning: AudioTuning = { ...DEFAULT_AUDIO_TUNING };
let audio: AudioEngine | null = null;
let started = false;

function selectVehicle(v: VehicleConfig): void {
  sim.setVehicle(v);
  cockpit.setVehicle(v);
  void audio?.setVehicle(v);
  // Cada auto arranca con la llave en OFF: hay que darle contacto y START.
  if (started) cockpit.flash(`${v.name}: ${v.subtitle}`, 'info', 2.4);
}

async function start(): Promise<void> {
  if (started) return;
  started = true;
  audio = new AudioEngine(audioTuning);
  await audio.resume();
  await audio.setVehicle(sim.vehicle);
  cockpit.debug.setAnalyser(audio.analyser);
  cockpit.hideOverlay();
}

/** Llave: los cambios de posición vienen del tambor (mouse) o del teclado (I / E). */
function setIgnition(pos: IgnitionPosition): void {
  if (!started) return;
  sim.setIgnition(pos);
}

const cockpit = new Cockpit(app, {
  vehicles: VEHICLES,
  input,
  simTuning: sim.tuning,
  audioTuning,
  shifter: {
    shiftTo: (g) => sim.shiftTo(g),
    currentGear: () => sim.state.gear,
  },
  onSelectVehicle: selectVehicle,
  onIgnition: setIgnition,
  onStart: () => void start(),
  onResetTuning: () => {
    Object.assign(sim.tuning, DEFAULT_SIM_TUNING);
    Object.assign(audioTuning, { ...DEFAULT_AUDIO_TUNING, master: audioTuning.master, muted: audioTuning.muted, perspective: audioTuning.perspective });
  },
});
cockpit.selector.setActive(VEHICLES[0].id);

input.onAction((a) => {
  if (a.type === 'debug') cockpit.toggleDebug();
  else if (a.type === 'mute') cockpit.audioControls.toggleMute();
  else if (!started) {
    if (a.type === 'startKey' && a.down) void start();
  } else if (a.type === 'ignitionToggle') {
    setIgnition(sim.state.ignition === 'off' ? 'on' : 'off');
  } else if (a.type === 'startKey') {
    if (a.down) setIgnition(sim.state.ignition === 'off' ? 'on' : 'start'); // desde OFF primero hay contacto
    else if (sim.state.ignition === 'start') setIgnition('on'); // el resorte devuelve la llave a ON
  } else if (a.type === 'gear') {
    if (sim.shiftTo(a.gear) === 'blocked') cockpit.grid.flashBlocked();
  }
});

/** Traduce eventos de la simulación a mensajes breves en pantalla. */
function announce(e: SimEvent): void {
  switch (e.type) {
    case 'gearGrind':
      cockpit.grid.flashBlocked();
      cockpit.flash(
        e.reason === 'speed' ? '¡Raspa! No se puede meter reversa en movimiento' : '¡Raspa! Pisá el embrague (Espacio) antes de meter la marcha',
        'bad',
        2.2,
      );
      break;
    case 'engineStall':
      cockpit.flash('Motor calado — la llave volvió a ON. Soltá y mantené START (E) de nuevo', 'bad', 4);
      break;
    case 'startBlocked':
      cockpit.flash('No enciende con marcha puesta: pisá el embrague (Espacio) o poné punto muerto', 'warn', 3);
      break;
    case 'ignitionOn':
      cockpit.flash('Contacto: testigos encendidos, bomba de combustible cebando…', 'info', 2);
      break;
    case 'engineStart':
      cockpit.flash('Motor encendido', 'good', 1.4);
      break;
    case 'clutchDump':
      if (e.severity > 0.45) cockpit.flash('¡Golpe de embrague!', 'warn', 1.4);
      break;
    case 'surgeStart':
      cockpit.flash('Compressor surge — sututu…', 'good', 1.4);
      break;
    case 'blowOff':
      if (e.valve === 'atmospheric' && e.intensity > 0.4) cockpit.flash('Psshh — blow-off', 'good', 1.2);
      break;
    case 'overrev':
      cockpit.flash('¡Sobrerrevolucionado! Reducción demasiado baja', 'bad', 1.8);
      break;
    default:
      break;
  }
}

let last = performance.now();
function frame(nowMs: number): void {
  const dt = Math.min((nowMs - last) / 1000, 0.1);
  last = nowMs;

  if (started) {
    sim.update(dt, input.read());
    const events = sim.drainEvents();
    if (audio) {
      audio.handleEvents(events);
      audio.update(sim.state, dt);
    }
    for (const e of events) announce(e);
  }
  cockpit.update(sim.state, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Útil para experimentar desde la consola del navegador.
Object.assign(window, { sututu: { sim, get audio() { return audio; }, audioTuning, vehicles: VEHICLES } });
