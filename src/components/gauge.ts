import { clamp } from '../simulation/math';
import { fitCanvas } from './dom';

export interface GaugeOptions {
  title: string;
  unit: string;
  min: number;
  max: number;
  majorStep: number;
  minorPerMajor: number;
  /** Divisor para las etiquetas (ej. 1000 para rpm → "7"). */
  labelDiv?: number;
  /** A partir de qué valor empieza la zona roja. */
  redFrom?: number;
  accent: string;
  /** Si es true, pinta un arco relleno hasta el valor (útil para boost). */
  fillArc?: boolean;
  /** Decimales para el readout central. */
  decimals?: number;
}

const START = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;
const FONT = 'ui-monospace, "Cascadia Mono", "SF Mono", Consolas, monospace';

/** Reloj radial dibujado en canvas (tacómetro, velocímetro, presión de boost). */
export class RadialGauge {
  private ctx: CanvasRenderingContext2D;
  private displayed = 0;
  private dim = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private opts: GaugeOptions,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.displayed = opts.min;
  }

  configure(patch: Partial<GaugeOptions>): void {
    this.opts = { ...this.opts, ...patch };
  }

  setDim(dim: boolean): void {
    this.dim = dim;
  }

  draw(value: number, dt: number, readout?: string): void {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const c = this.ctx;
    const o = this.opts;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);

    // Suavizado visual de la aguja (no afecta la simulación).
    const target = clamp(value, o.min, o.max * 1.04);
    this.displayed += (target - this.displayed) * (1 - Math.exp(-dt * 28));

    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 3;
    const angle = (v: number) => START + SWEEP * ((v - o.min) / (o.max - o.min));
    c.save();
    c.globalAlpha = this.dim ? 0.45 : 1;

    // Cara y bisel.
    const face = c.createRadialGradient(cx, cy - R * 0.2, R * 0.1, cx, cy, R);
    face.addColorStop(0, '#18222e');
    face.addColorStop(1, '#0a0f15');
    c.beginPath();
    c.arc(cx, cy, R, 0, Math.PI * 2);
    c.fillStyle = face;
    c.fill();
    c.lineWidth = Math.max(2, R * 0.025);
    c.strokeStyle = '#2a3a4c';
    c.stroke();

    // Zona roja.
    if (o.redFrom !== undefined && o.redFrom < o.max) {
      c.beginPath();
      c.arc(cx, cy, R * 0.9, angle(o.redFrom), angle(o.max));
      c.lineWidth = R * 0.05;
      c.strokeStyle = '#ff4d4f';
      c.stroke();
    }

    // Arco relleno hasta el valor.
    if (o.fillArc) {
      const t = clamp(this.displayed, o.min, o.max);
      if (t > o.min) {
        c.beginPath();
        c.arc(cx, cy, R * 0.9, angle(o.min), angle(t));
        c.lineWidth = R * 0.07;
        c.lineCap = 'round';
        c.strokeStyle = o.accent;
        c.shadowColor = o.accent;
        c.shadowBlur = R * 0.12;
        c.stroke();
        c.shadowBlur = 0;
        c.lineCap = 'butt';
      }
    }

    // Marcas y etiquetas.
    const majors = Math.round((o.max - o.min) / o.majorStep);
    const labelDiv = o.labelDiv ?? 1;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i <= majors; i++) {
      const v = o.min + i * o.majorStep;
      const a = angle(v);
      const red = o.redFrom !== undefined && v >= o.redFrom;
      c.strokeStyle = red ? '#ff6b6d' : '#c5d3e2';
      c.lineWidth = Math.max(1.5, R * 0.018);
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * R * 0.8, cy + Math.sin(a) * R * 0.8);
      c.lineTo(cx + Math.cos(a) * R * 0.9, cy + Math.sin(a) * R * 0.9);
      c.stroke();
      c.fillStyle = red ? '#ff8587' : '#e6eef7';
      c.font = `600 ${Math.round(R * 0.115)}px ${FONT}`;
      c.fillText(String(Math.round((v / labelDiv) * 10) / 10), cx + Math.cos(a) * R * 0.67, cy + Math.sin(a) * R * 0.67);
      if (i < majors) {
        for (let k = 1; k < o.minorPerMajor; k++) {
          const am = angle(v + (o.majorStep * k) / o.minorPerMajor);
          c.strokeStyle = '#51647a';
          c.lineWidth = Math.max(1, R * 0.01);
          c.beginPath();
          c.moveTo(cx + Math.cos(am) * R * 0.85, cy + Math.sin(am) * R * 0.85);
          c.lineTo(cx + Math.cos(am) * R * 0.9, cy + Math.sin(am) * R * 0.9);
          c.stroke();
        }
      }
    }

    // Título y readout digital.
    c.fillStyle = '#7f93a8';
    c.font = `600 ${Math.round(R * 0.09)}px ${FONT}`;
    c.fillText(o.title.toUpperCase(), cx, cy + R * 0.3);
    c.fillStyle = o.accent;
    c.font = `700 ${Math.round(R * 0.2)}px ${FONT}`;
    c.fillText(readout ?? value.toFixed(o.decimals ?? 0), cx, cy + R * 0.5);
    c.fillStyle = '#7f93a8';
    c.font = `600 ${Math.round(R * 0.085)}px ${FONT}`;
    c.fillText(o.unit, cx, cy + R * 0.67);

    // Aguja.
    if (!o.fillArc) {
      const a = angle(clamp(this.displayed, o.min, o.max * 1.04));
      c.save();
      c.translate(cx, cy);
      c.rotate(a);
      c.shadowColor = o.accent;
      c.shadowBlur = R * 0.08;
      c.fillStyle = '#ffffff';
      c.beginPath();
      c.moveTo(-R * 0.12, -R * 0.018);
      c.lineTo(R * 0.86, -R * 0.008);
      c.lineTo(R * 0.86, R * 0.008);
      c.lineTo(-R * 0.12, R * 0.018);
      c.closePath();
      c.fill();
      c.restore();
      c.beginPath();
      c.arc(cx, cy, R * 0.06, 0, Math.PI * 2);
      c.fillStyle = '#2a3a4c';
      c.fill();
    }
    c.restore();
  }
}
