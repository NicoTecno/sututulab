/**
 * Banco de muestras por vehículo. Busca archivos en `public/sounds/<vehicleId>/`
 * (ver `public/sounds/README.md`). Todo es opcional: lo que falta se reemplaza
 * por síntesis procedural (degradación elegante).
 */

/** Loops de motor con carga, ordenados por banda de RPM. */
export const BAND_NAMES = ['idle', 'low_rpm', 'mid_rpm', 'high_rpm'] as const;
export type BandName = (typeof BAND_NAMES)[number];

/** Todo lo que se reproduce en bucle. */
export type LoopName = BandName | 'off_throttle' | 'starter_crank';
export const LOOP_NAMES: readonly LoopName[] = [...BAND_NAMES, 'off_throttle', 'starter_crank'];

/** One-shots disparados por eventos de la simulación (admiten variantes `_2`, `_3`). */
export type OneShotName =
  | 'ignition_catch'
  | 'bov_pssh'
  | 'turbo_surge_sututu'
  | 'gear_clack'
  | 'gear_grind'
  | 'clutch_dump'
  | 'exhaust_pop';
export const ONESHOT_NAMES: readonly OneShotName[] = [
  'ignition_catch',
  'bov_pssh',
  'turbo_surge_sututu',
  'gear_clack',
  'gear_grind',
  'clutch_dump',
  'exhaust_pop',
];

const EXTENSIONS = ['wav', 'ogg', 'mp3'] as const;
const VARIANTS = ['', '_2', '_3', '_4'] as const;

/** `meta.json` opcional: RPM a las que se grabó cada loop y ganancias relativas. */
export interface SampleMeta {
  baseRpm?: Partial<Record<LoopName, number>>;
  gain?: Partial<Record<LoopName | OneShotName, number>>;
}

export class SampleBank {
  private buffers = new Map<string, AudioBuffer[]>();
  private meta: SampleMeta = {};
  private _found: string[] = [];

  constructor(private ctx: BaseAudioContext) {}

  /** Nombres de archivo que se encontraron y decodificaron. */
  get found(): readonly string[] {
    return this._found;
  }

  get hasAnyBand(): boolean {
    return BAND_NAMES.some((b) => this.buffers.has(b));
  }

  clear(): void {
    this.buffers.clear();
    this.meta = {};
    this._found = [];
  }

  /** Carga el pack de un vehículo. Devuelve cuántos archivos encontró. */
  async loadVehicle(vehicleId: string, baseUrl: string = import.meta.env?.BASE_URL ?? '/'): Promise<number> {
    this.clear();
    const dir = `${baseUrl.replace(/\/?$/, '/')}sounds/${vehicleId}/`;
    this.meta = (await this.fetchJson<SampleMeta>(`${dir}meta.json`)) ?? {};

    // Con `manifest.json` ({ "files": ["idle.wav", ...] }) se evitan las sondas a ciegas.
    const manifest = await this.fetchJson<{ files?: string[] }>(`${dir}manifest.json`);
    const jobs: Promise<void>[] = [];
    if (manifest?.files) {
      for (const file of manifest.files) jobs.push(this.loadFile(dir, file).then(() => undefined));
    } else {
      for (const name of LOOP_NAMES) jobs.push(this.probe(dir, name, ['']));
      for (const name of ONESHOT_NAMES) jobs.push(this.probe(dir, name, VARIANTS));
    }
    await Promise.all(jobs);
    return this._found.length;
  }

  /** Inyecta un buffer ya decodificado (tests, assets generados por código). */
  inject(name: string, buffer: AudioBuffer, meta?: SampleMeta): void {
    const list = this.buffers.get(name) ?? [];
    list.push(buffer);
    this.buffers.set(name, list);
    this._found.push(name);
    if (meta) this.meta = { baseRpm: { ...this.meta.baseRpm, ...meta.baseRpm }, gain: { ...this.meta.gain, ...meta.gain } };
  }

  private async fetchJson<T>(url: string): Promise<T | null> {
    try {
      const res = await fetch(url);
      if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  }

  private async probe(dir: string, name: string, variants: readonly string[]): Promise<void> {
    for (const v of variants) {
      for (const ext of EXTENSIONS) {
        const ok = await this.loadFile(dir, `${name}${v}.${ext}`);
        if (ok) break;
      }
      // Sin la variante base no tiene sentido buscar `_2`, `_3`...
      if (v === '' && !this.buffers.has(name)) return;
    }
  }

  private async loadFile(dir: string, file: string): Promise<boolean> {
    try {
      const res = await fetch(dir + file);
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || type.includes('text/html')) return false;
      const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
      const name = file.replace(/\.[^.]+$/, '').replace(/_\d+$/, '');
      this.inject(name, buf);
      this._found[this._found.length - 1] = file;
      return true;
    } catch {
      return false; // formato no soportado o archivo corrupto
    }
  }

  has(name: LoopName | OneShotName): boolean {
    return (this.buffers.get(name)?.length ?? 0) > 0;
  }

  getLoop(name: LoopName): AudioBuffer | undefined {
    return this.buffers.get(name)?.[0];
  }

  baseRpm(name: LoopName, fallback: number): number {
    return this.meta.baseRpm?.[name] ?? fallback;
  }

  gain(name: LoopName | OneShotName): number {
    return this.meta.gain?.[name] ?? 1;
  }

  /** Reproduce un one-shot (variante al azar). Devuelve true si había alguno. */
  play(name: OneShotName, dest: AudioNode, opts: { gain?: number; rate?: number; when?: number } = {}): boolean {
    const list = this.buffers.get(name);
    if (!list || list.length === 0) return false;
    const buffer = list[Math.floor(Math.random() * list.length)];
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = opts.rate ?? 1;
    const g = this.ctx.createGain();
    g.gain.value = (opts.gain ?? 1) * this.gain(name);
    src.connect(g).connect(dest);
    src.start(opts.when ?? 0);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
    };
    return true;
  }
}
