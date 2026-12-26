import type { SimEvent, SimState } from '../simulation/types';
import type { VehicleConfig } from '../vehicles/types';
import { createNoiseBuffer, ramp } from './dsp';
import type { AudioLayer, LayerContext } from './layer';
import { EngineLayer } from './layers/engineLayer';
import { ExhaustLayer } from './layers/exhaustLayer';
import { InductionLayer } from './layers/inductionLayer';
import { MechanicsLayer } from './layers/mechanicsLayer';
import { RoadLayer } from './layers/roadLayer';
import { SampleEngineLayer } from './layers/sampleEngineLayer';
import { SampleBank } from './sampleBank';
import { DEFAULT_AUDIO_TUNING, type AudioTuning } from './tuning';

type BusName = 'engine' | 'induction' | 'exhaust' | 'mechanics' | 'road';
const BUS_NAMES: BusName[] = ['engine', 'induction', 'exhaust', 'mechanics', 'road'];

/** Multiplicadores por perspectiva de escucha. */
const PERSPECTIVE: Record<AudioTuning['perspective'], { lowpass: number; bus: Record<BusName, number> }> = {
  cabin: { lowpass: 3800, bus: { engine: 0.95, induction: 1.3, exhaust: 0.55, mechanics: 1, road: 1 } },
  outside: { lowpass: 19000, bus: { engine: 1, induction: 0.8, exhaust: 1.25, mechanics: 0.8, road: 0.7 } },
};

/**
 * Orquestador de audio. Posee el grafo maestro:
 *
 *   capas → bus por grupo → mezcla ┬→ lowpass (perspectiva) → master → compresor → salida
 *                                  └→ delay con feedback (ambiente) ─┘
 *
 * Recibe `SimState` + `SimEvent`s cada frame; no sabe nada de la UI. Acepta
 * cualquier `BaseAudioContext`, así que se puede renderizar offline en tests.
 */
export class AudioEngine {
  readonly ctx: BaseAudioContext;
  readonly tuning: AudioTuning;
  readonly analyser: AnalyserNode;
  readonly samples: SampleBank;

  private master: GainNode;
  private perspectiveLp: BiquadFilterNode;
  private buses = {} as Record<BusName, GainNode>;
  private mix: GainNode;
  private layers: AudioLayer[] = [];
  private noise: LayerContext['noise'];
  private vehicle: VehicleConfig | null = null;
  private buildToken = 0;
  private synthEngine: EngineLayer | null = null;
  private sampleEngine: SampleEngineLayer | null = null;

  constructor(tuning: AudioTuning = { ...DEFAULT_AUDIO_TUNING }, ctx?: BaseAudioContext) {
    this.tuning = tuning;
    this.ctx = ctx ?? new AudioContext({ latencyHint: 'interactive' });
    const c = this.ctx;
    this.samples = new SampleBank(c);
    this.noise = {
      white: createNoiseBuffer(c, 2.5, 'white'),
      pink: createNoiseBuffer(c, 4, 'pink'),
      brown: createNoiseBuffer(c, 4, 'brown'),
    };

    this.mix = c.createGain();
    for (const name of BUS_NAMES) {
      const g = c.createGain();
      g.gain.value = 1;
      g.connect(this.mix);
      this.buses[name] = g;
    }

    this.perspectiveLp = c.createBiquadFilter();
    this.perspectiveLp.type = 'lowpass';
    this.perspectiveLp.Q.value = 0.6;
    this.perspectiveLp.frequency.value = PERSPECTIVE[tuning.perspective].lowpass;

    this.master = c.createGain();
    this.master.gain.value = tuning.muted ? 0 : tuning.master;

    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 14;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.16;

    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 1024;

    this.mix.connect(this.perspectiveLp).connect(this.master).connect(comp).connect(this.analyser);
    comp.connect(c.destination);

    // Ambiente: reflejos cortos con realimentación oscurecida.
    const echo = c.createDelay(0.2);
    echo.delayTime.value = 0.037;
    const echoFb = c.createGain();
    echoFb.gain.value = 0.26;
    const echoLp = c.createBiquadFilter();
    echoLp.type = 'lowpass';
    echoLp.frequency.value = 2200;
    const echoWet = c.createGain();
    echoWet.gain.value = 0.14;
    this.mix.connect(echo);
    echo.connect(echoLp).connect(echoFb).connect(echo);
    echoLp.connect(echoWet).connect(this.perspectiveLp);
  }

  /** Los navegadores arrancan el contexto suspendido hasta un gesto del usuario. */
  async resume(): Promise<void> {
    if ('resume' in this.ctx && this.ctx.state !== 'running') await (this.ctx as AudioContext).resume();
  }

  /** (Re)construye las capas para un vehículo; carga samples opcionales en segundo plano. */
  async setVehicle(vehicle: VehicleConfig): Promise<void> {
    const token = ++this.buildToken;
    this.disposeLayers();
    this.vehicle = vehicle;
    const lc: LayerContext = {
      ctx: this.ctx,
      destination: this.buses.engine,
      vehicle,
      tuning: this.tuning,
      samples: this.samples,
      noise: this.noise,
    };
    const forBus = (bus: BusName): LayerContext => ({ ...lc, destination: this.buses[bus] });

    this.synthEngine = new EngineLayer(forBus('engine'));
    this.sampleEngine = null;
    this.layers = [
      this.synthEngine,
      new InductionLayer(forBus('induction')),
      new ExhaustLayer(forBus('exhaust')),
      new MechanicsLayer(forBus('mechanics')),
      new RoadLayer(forBus('road')),
    ];

    // Muestras reales opcionales en /sounds/<id>/ (ver public/sounds/README.md).
    const found = await this.samples.loadVehicle(vehicle.id);
    if (token !== this.buildToken) return; // se cambió de auto mientras cargaba
    if (found > 0) this.installSamples(forBus);
  }

  /** Reconstruye las capas que dependen de muestras; la síntesis queda como fallback/mezcla. */
  private installSamples(forBus: (bus: BusName) => LayerContext): void {
    const idx = (id: string) => this.layers.findIndex((l) => l.id === id);
    if (this.samples.hasAnyBand) {
      this.sampleEngine = new SampleEngineLayer(forBus('engine'));
      this.layers.push(this.sampleEngine);
    }
    // Capas que usan one-shots / loops propios: se recrean para que los vean.
    for (const id of ['induction', 'mechanics']) {
      const i = idx(id);
      if (i < 0) continue;
      this.layers[i].dispose();
      this.layers[i] = id === 'induction' ? new InductionLayer(forBus('induction')) : new MechanicsLayer(forBus('mechanics'));
    }
  }

  update(state: SimState, dt: number, now: number = this.ctx.currentTime): void {
    this.applyTuning(now);
    for (const layer of this.layers) layer.update(state, dt, now);
  }

  handleEvents(events: readonly SimEvent[], now: number = this.ctx.currentTime): void {
    for (const e of events) for (const layer of this.layers) layer.onEvent?.(e, now);
  }

  private applyTuning(now: number): void {
    const t = this.tuning;
    const p = PERSPECTIVE[t.perspective];
    ramp(this.master.gain, t.muted ? 0 : t.master, now, 0.03);
    ramp(this.perspectiveLp.frequency, p.lowpass, now, 0.08);
    for (const name of BUS_NAMES) ramp(this.buses[name].gain, t[name] * p.bus[name], now, 0.05);
    // Mezcla híbrida: con muestras de motor, la síntesis queda como capa de textura.
    const hybrid = this.sampleEngine !== null;
    this.synthEngine?.setWeight(hybrid ? 1 - t.sampleBlend : 1, now);
    this.sampleEngine?.setWeight(t.sampleBlend, now);
  }

  private disposeLayers(): void {
    for (const l of this.layers) l.dispose();
    this.layers = [];
    this.synthEngine = null;
    this.sampleEngine = null;
  }

  dispose(): void {
    this.buildToken++;
    this.disposeLayers();
    if ('close' in this.ctx) void (this.ctx as AudioContext).close();
  }
}
