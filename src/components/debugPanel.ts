import type { AudioTuning } from '../audio/tuning';
import type { SimState, SimTuning } from '../simulation/types';
import type { VehicleConfig } from '../vehicles/types';
import { el, fitCanvas } from './dom';

interface SliderSpec<T> {
  key: keyof T & string;
  label: string;
  min: number;
  max: number;
  step: number;
  hint?: string;
}

const SIM_SLIDERS: SliderSpec<SimTuning>[] = [
  { key: 'clutchReleaseTimeS', label: 'Soltado de embrague (s)', min: 0.1, max: 1.5, step: 0.01, hint: 'Más bajo = golpe más brusco' },
  { key: 'softReleaseTimeS', label: 'Soltado con Shift (s)', min: 0.4, max: 4, step: 0.05 },
  { key: 'boostScale', label: 'Boost máx. ×', min: 0.2, max: 2, step: 0.05 },
  { key: 'surgeScale', label: 'Umbral de surge ×', min: 0.2, max: 3, step: 0.05, hint: 'Mayor = cuesta más disparar el sututu' },
  { key: 'popScale', label: 'Pops & bangs ×', min: 0, max: 3, step: 0.05 },
  { key: 'inertiaScale', label: 'Inercia del motor ×', min: 0.3, max: 3, step: 0.05 },
];

const MIX_SLIDERS: SliderSpec<AudioTuning>[] = [
  { key: 'sampleBlend', label: 'Mezcla muestras ↔ síntesis', min: 0, max: 1, step: 0.01, hint: 'Solo aplica si hay muestras en /sounds/<auto>/' },
  { key: 'engine', label: 'Bus · motor', min: 0, max: 2, step: 0.01 },
  { key: 'induction', label: 'Bus · turbo / blower', min: 0, max: 2, step: 0.01 },
  { key: 'exhaust', label: 'Bus · escape / pops', min: 0, max: 2, step: 0.01 },
  { key: 'mechanics', label: 'Bus · mecánica', min: 0, max: 2, step: 0.01 },
  { key: 'road', label: 'Bus · rodaje', min: 0, max: 2, step: 0.01 },
  { key: 'turboWhistle', label: 'Silbido de turbina', min: 0, max: 3, step: 0.01 },
  { key: 'surgeLevel', label: 'Flutter / surge', min: 0, max: 3, step: 0.01 },
  { key: 'blowOffLevel', label: 'Blow-off / bypass', min: 0, max: 3, step: 0.01 },
  { key: 'popLevel', label: 'Nivel de pops', min: 0, max: 3, step: 0.01 },
  { key: 'whineLevel', label: 'Whine (blower / dogbox)', min: 0, max: 3, step: 0.01 },
];

/**
 * Panel de telemetría y ajustes en vivo. Los sliders escriben directo sobre los
 * objetos de tuning (simulación y audio), que se leen en cada frame.
 */
export class DebugPanel {
  readonly root: HTMLElement;
  private tele: HTMLElement;
  private scope: HTMLCanvasElement;
  private scopeCtx: CanvasRenderingContext2D;
  private antiStall: HTMLInputElement;
  private follow: HTMLInputElement;
  private lastTele = 0;
  private analyser: AnalyserNode | null = null;
  private wave = new Uint8Array(1024);

  constructor(
    private simTuning: SimTuning,
    private audioTuning: AudioTuning,
    onFollowCursor: (on: boolean) => void,
  ) {
    this.tele = el('pre', { class: 'telemetry' });
    this.scope = el('canvas', { class: 'scope', width: 300, height: 70 });
    this.scopeCtx = this.scope.getContext('2d')!;

    this.antiStall = el('input', { type: 'checkbox' });
    this.antiStall.addEventListener('change', () => {
      simTuning.antiStall = this.antiStall.checked;
      this.antiStall.blur();
    });
    this.follow = el('input', { type: 'checkbox' });
    this.follow.addEventListener('change', () => {
      onFollowCursor(this.follow.checked);
      this.follow.blur();
    });

    const reset = el('button', { type: 'button', class: 'btn small' }, 'Restablecer ajustes');
    reset.addEventListener('click', () => {
      reset.blur();
      this.resetDefaults?.();
      this.syncSliders();
    });

    this.root = el(
      'section',
      { class: 'panel debug', hidden: true },
      el('h2', {}, 'Telemetría y ajustes'),
      this.scope,
      this.tele,
      el('h3', {}, 'Simulación'),
      ...SIM_SLIDERS.map((s) => this.slider(s, this.simTuning)),
      el('label', { class: 'check' }, this.antiStall, 'Anti-calado (abre el embrague cerca de las rpm de calado)'),
      el('label', { class: 'check' }, this.follow, 'Palanca sigue al cursor (sin mantener clic)'),
      el('h3', {}, 'Mezcla de audio'),
      ...MIX_SLIDERS.map((s) => this.slider(s, this.audioTuning)),
      reset,
    );
  }

  /** Callback para restablecer valores por defecto (lo inyecta main). */
  resetDefaults?: () => void;

  private sliders: Array<{ input: HTMLInputElement; out: HTMLElement; get: () => number }> = [];

  private slider<T>(spec: SliderSpec<T>, target: T): HTMLElement {
    const get = () => target[spec.key] as unknown as number;
    const out = el('output', {}, String(get()));
    const input = el('input', {
      type: 'range',
      min: String(spec.min),
      max: String(spec.max),
      step: String(spec.step),
      value: String(get()),
    });
    input.addEventListener('input', () => {
      (target as Record<string, unknown>)[spec.key] = Number(input.value);
      out.textContent = Number(input.value).toFixed(2);
    });
    input.addEventListener('change', () => input.blur());
    out.textContent = Number(get()).toFixed(2);
    this.sliders.push({ input, out, get });
    return el('label', { class: 'slider', title: spec.hint ?? '' }, el('span', {}, spec.label), input, out);
  }

  syncSliders(): void {
    for (const s of this.sliders) {
      s.input.value = String(s.get());
      s.out.textContent = Number(s.get()).toFixed(2);
    }
    this.antiStall.checked = this.simTuning.antiStall;
  }

  setAnalyser(a: AnalyserNode | null): void {
    this.analyser = a;
    if (a) this.wave = new Uint8Array(a.fftSize);
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  toggle(): void {
    this.root.hidden = !this.root.hidden;
  }

  update(s: SimState, v: VehicleConfig, dt: number): void {
    if (!this.visible) return;
    this.drawScope();
    this.lastTele += dt;
    if (this.lastTele < 0.1) return;
    this.lastTele = 0;
    const f = (n: number, d = 0) => n.toFixed(d).padStart(6);
    this.tele.textContent = [
      `llave      ${s.ignition.toUpperCase().padEnd(6)} bomba   ${s.fuelPumpT > 0 ? s.fuelPumpT.toFixed(1) + 's' : '  ---'}`,
      `rpm        ${f(s.rpm)}   carga   ${f(s.load * 100)}%`,
      `torque     ${f(s.torqueNm)}   fuel    ${f(s.fuel * 100)}%`,
      `vel km/h   ${f(s.speedKmh, 1)}   marcha  ${s.gear < 0 ? '     R' : f(s.gear)}`,
      `boost bar  ${f(s.boost, 2)}   spool   ${f(s.turboSpeed * 100)}%`,
      `embrague   ${f(s.clutchEngage * 100)}%  ${s.clutchLocked ? 'ACOPLADO' : s.gear === 0 ? 'neutro' : 'patina'}`,
      `slip emb.  ${f(s.clutchSlip, 1)}   neumát. ${f(s.tireSlip * 100)}%`,
      `surge      ${s.surgeActive ? `${f(s.surgeRate, 1)}Hz a=${s.surgeAmount.toFixed(2)}` : '   ---'}`,
      `limitador  ${s.limiterCut ? 'CORTE' : '  ---'}   accel   ${f(s.accel, 1)} m/s²`,
      `${v.engine.layout} · ${v.induction.type} · valv=${v.induction.dumpValve}`,
    ].join('\n');
  }

  private drawScope(): void {
    const { w, h, dpr } = fitCanvas(this.scope);
    const c = this.scopeCtx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#080c11';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#1f2b38';
    c.beginPath();
    c.moveTo(0, h / 2);
    c.lineTo(w, h / 2);
    c.stroke();
    if (!this.analyser) return;
    this.analyser.getByteTimeDomainData(this.wave);
    c.strokeStyle = '#2dd4bf';
    c.lineWidth = 1.2;
    c.beginPath();
    const n = this.wave.length;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * w;
      const y = (this.wave[i] / 255) * h;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
  }
}
