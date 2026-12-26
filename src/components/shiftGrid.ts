import type { ShiftResult } from '../simulation/types';
import { clamp } from '../simulation/math';
import { fitCanvas } from './dom';

export interface ShiftController {
  shiftTo(gear: number): ShiftResult;
  currentGear(): number;
}

interface Gate {
  gear: number;
  col: number;
  row: 0 | 1;
}

export interface GridLayout {
  colX: number[];
  gates: Gate[];
}

const TOP = 0.15;
const MID = 0.5;
const BOT = 0.85;
const BAND = 0.1;
const END_ZONE = 0.07;
const FONT = 'ui-monospace, "Cascadia Mono", "SF Mono", Consolas, monospace';

/** Disposición de una caja H con `forward` marchas + reversa. */
export function buildLayout(forward: number): GridLayout {
  const cols = Math.ceil(forward / 2);
  const gates: Gate[] = [];
  for (let g = 1; g <= forward; g++) gates.push({ gear: g, col: Math.floor((g - 1) / 2), row: ((g - 1) % 2) as 0 | 1 });
  let totalCols = cols;
  if (forward % 2 === 1) {
    gates.push({ gear: -1, col: cols - 1, row: 1 });
  } else {
    gates.push({ gear: -1, col: cols, row: 0 });
    totalCols = cols + 1;
  }
  const colX = Array.from({ length: totalCols }, (_, i) => (totalCols === 1 ? 0.5 : 0.16 + (0.68 * i) / (totalCols - 1)));
  return { colX, gates };
}

const gearLabel = (g: number) => (g === 0 ? 'N' : g < 0 ? 'R' : String(g));

/**
 * Grilla de cambios H interactiva. Se arrastra la perilla con el mouse: solo se
 * mueve horizontalmente por el carril neutro y verticalmente dentro de cada
 * columna, como una palanca real. Si el auto requiere embrague y no está
 * pisado, la marcha "raspa": la perilla rebota y el controlador avisa.
 */
export class ShiftGrid {
  private ctx: CanvasRenderingContext2D;
  private layout: GridLayout;
  private kx = 0.5;
  private ky = MID;
  private col: number | null = null;
  private dragging = false;
  private armed = true;
  private path: Array<{ x: number; y: number; gear?: number }> = [];
  private blockedT = 0;
  private shake = 0;
  private bounceT = 0;
  private hover = false;
  /** Modo "seguir cursor" sin necesidad de mantener el clic. */
  followCursor = false;
  onBlocked?: (gear: number) => void;

  constructor(
    private canvas: HTMLCanvasElement,
    private ctl: ShiftController,
    forwardGears: number,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.layout = buildLayout(forwardGears);
    this.kx = this.layout.colX[Math.min(1, this.layout.colX.length - 1)];
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('pointerleave', this.onLeave);
  }

  setForwardGears(n: number): void {
    this.layout = buildLayout(n);
    this.col = null;
    this.ky = MID;
    this.kx = this.layout.colX[Math.min(1, this.layout.colX.length - 1)];
    this.path = [];
  }

  /** Feedback externo (ej. cambio con teclado bloqueado). */
  flashBlocked(): void {
    this.blockedT = 0.45;
    this.shake = 1;
  }

  private gateXY(g: Gate): { x: number; y: number } {
    return { x: this.layout.colX[g.col], y: g.row === 0 ? TOP : BOT };
  }

  private gateFor(col: number, zone: 'top' | 'bottom'): Gate | undefined {
    return this.layout.gates.find((g) => g.col === col && g.row === (zone === 'top' ? 0 : 1));
  }

  private toNorm(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }

  private nearestCol(x: number, tol: number): number | null {
    let best: number | null = null;
    let bd = tol;
    this.layout.colX.forEach((cx, i) => {
      const d = Math.abs(cx - x);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  // --- Interacción -----------------------------------------------------------

  private onDown = (e: PointerEvent): void => {
    const p = this.toNorm(e);
    const nearKnob = Math.hypot(p.x - this.kx, p.y - this.ky) < 0.13;
    if (nearKnob) {
      this.dragging = true;
      this.path = [];
      this.armed = true;
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    // Clic sobre un casillero: la palanca viaja sola hasta ahí.
    for (const g of this.layout.gates) {
      const gp = this.gateXY(g);
      if (Math.hypot(p.x - gp.x, p.y - gp.y) < 0.11) {
        this.goTo(g);
        return;
      }
    }
    if (Math.abs(p.y - MID) < 0.12) this.path = [{ x: clamp(p.x, this.layout.colX[0], this.layout.colX[this.layout.colX.length - 1]), y: MID }];
  };

  private onMove = (e: PointerEvent): void => {
    this.hover = true;
    if (this.bounceT > 0) return;
    if (!this.dragging && !(this.followCursor && e.buttons === 0)) return;
    const p = this.toNorm(e);
    this.path = [];
    this.dragTo(p.x, p.y);
  };

  private onUp = (e: PointerEvent): void => {
    if (this.dragging && this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    this.dragging = false;
  };

  private onLeave = (): void => {
    this.hover = false;
  };

  private dragTo(px: number, py: number): void {
    const xs = this.layout.colX;
    if (this.col !== null) {
      // Dentro de una columna: x fija, y libre dentro de los extremos disponibles.
      const hasTop = !!this.gateFor(this.col, 'top');
      const hasBot = !!this.gateFor(this.col, 'bottom');
      const minY = hasTop ? TOP : MID - BAND;
      const maxY = hasBot ? BOT : MID + BAND;
      this.kx = xs[this.col];
      this.ky = clamp(py, minY, maxY);
      if (Math.abs(this.ky - MID) < BAND * 0.6) {
        this.col = null;
        this.ky = MID;
      }
    } else {
      this.ky = MID + clamp(py - MID, -BAND, BAND) * 0.6;
      this.kx = clamp(px, xs[0], xs[xs.length - 1]);
      if (Math.abs(py - MID) > BAND * 0.95) {
        const c = this.nearestCol(this.kx, 0.075);
        if (c !== null) {
          this.col = c;
          this.kx = xs[c];
          this.ky = clamp(py, TOP, BOT);
        }
      }
    }
    this.evaluateGear();
  }

  /** Decide si la posición actual de la perilla equivale a una marcha. */
  private evaluateGear(): void {
    const current = this.ctl.currentGear();
    if (this.col !== null && this.ky <= TOP + END_ZONE) this.attempt(this.gateFor(this.col, 'top'), current);
    else if (this.col !== null && this.ky >= BOT - END_ZONE) this.attempt(this.gateFor(this.col, 'bottom'), current);
    else if (current !== 0 && Math.abs(this.ky - MID) < 0.27) {
      this.ctl.shiftTo(0);
    }
    if (Math.abs(this.ky - MID) < 0.25) this.armed = true;
  }

  private attempt(gate: Gate | undefined, current: number): boolean {
    if (!gate || gate.gear === current || !this.armed) return false;
    const res = this.ctl.shiftTo(gate.gear);
    if (res === 'blocked') {
      this.armed = false;
      this.flashBlocked();
      this.onBlocked?.(gate.gear);
      this.bounceBack();
      return false;
    }
    return res === 'ok';
  }

  private bounceBack(): void {
    // La perilla rebota al carril neutro; el arrastre sigue activo pero sin
    // reintentar hasta que el puntero vuelva cerca del centro (sin frustrar).
    this.path = [];
    this.bounceT = 0.25;
    this.col = null;
  }

  private goTo(g: Gate): void {
    const gp = this.gateXY(g);
    const cur = this.ctl.currentGear();
    if (cur !== 0) this.ctl.shiftTo(0);
    this.armed = true;
    this.col = null;
    this.path = [
      { x: this.kx, y: MID },
      { x: gp.x, y: MID },
      { x: gp.x, y: gp.y, gear: g.gear },
    ];
  }

  // --- Dibujo / animación ----------------------------------------------------

  update(dt: number): void {
    this.blockedT = Math.max(0, this.blockedT - dt);
    this.shake = Math.max(0, this.shake - dt * 3);
    if (this.bounceT > 0) {
      this.bounceT -= dt;
      this.ky += (MID - this.ky) * (1 - Math.exp(-dt * 18));
    }

    if (this.bounceT <= 0 && this.path.length > 0 && !this.dragging) {
      const t = this.path[0];
      const step = 2.6 * dt;
      const dx = t.x - this.kx;
      const dy = t.y - this.ky;
      const d = Math.hypot(dx, dy);
      if (d <= step) {
        this.kx = t.x;
        this.ky = t.y;
        this.path.shift();
        if (t.gear !== undefined) {
          const res = this.ctl.shiftTo(t.gear);
          if (res === 'blocked') {
            this.flashBlocked();
            this.onBlocked?.(t.gear);
            this.path = [{ x: this.kx, y: MID }];
          } else {
            this.col = this.layout.gates.find((g) => g.gear === t.gear)?.col ?? null;
          }
        }
      } else {
        this.kx += (dx / d) * step;
        this.ky += (dy / d) * step;
      }
    } else if (this.bounceT <= 0 && !this.dragging && this.path.length === 0) {
      // Reposo: la perilla sigue a la marcha real (teclado, reinicios...).
      const gear = this.ctl.currentGear();
      const gate = this.layout.gates.find((g) => g.gear === gear);
      const tx = gate ? this.gateXY(gate).x : this.kx;
      const ty = gate ? this.gateXY(gate).y : MID;
      const k = 1 - Math.exp(-dt * 16);
      this.kx += (tx - this.kx) * k;
      this.ky += (ty - this.ky) * k;
      this.col = gate ? gate.col : Math.abs(this.ky - MID) < 0.02 ? null : this.col;
      if (!gate && Math.abs(this.ky - MID) < 0.02) this.col = null;
    }
    this.draw();
  }

  private draw(): void {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const X = (x: number) => x * w;
    const Y = (y: number) => y * h;
    const unit = Math.min(w, h);
    const gear = this.ctl.currentGear();
    const blocked = this.blockedT > 0;
    const xs = this.layout.colX;

    // Placa.
    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#141d27');
    grad.addColorStop(1, '#0c1219');
    c.fillStyle = grad;
    c.beginPath();
    c.roundRect(2, 2, w - 4, h - 4, 14);
    c.fill();
    c.strokeStyle = blocked ? '#ff4d4f' : '#263444';
    c.lineWidth = blocked ? 2.5 : 1.5;
    c.stroke();

    // Ranuras en H.
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const slot = (w2: number, color: string) => {
      c.lineWidth = w2;
      c.strokeStyle = color;
      c.beginPath();
      c.moveTo(X(xs[0]), Y(MID));
      c.lineTo(X(xs[xs.length - 1]), Y(MID));
      xs.forEach((x, i) => {
        const hasTop = this.gateFor(i, 'top');
        const hasBot = this.gateFor(i, 'bottom');
        c.moveTo(X(x), Y(hasTop ? TOP : MID));
        c.lineTo(X(x), Y(hasBot ? BOT : MID));
      });
      c.stroke();
    };
    slot(unit * 0.09, '#05080c');
    slot(unit * 0.06, '#1b2836');

    // Casilleros.
    for (const g of this.layout.gates) {
      const p = this.gateXY(g);
      const active = g.gear === gear;
      c.beginPath();
      c.arc(X(p.x), Y(p.y), unit * 0.045, 0, Math.PI * 2);
      c.fillStyle = active ? (g.gear < 0 ? '#ff8a3d' : '#ffb020') : '#223142';
      c.fill();
      c.fillStyle = active ? '#0b0f14' : '#8ea3b8';
      c.font = `700 ${Math.round(unit * 0.055)}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(gearLabel(g.gear), X(p.x), Y(p.y) + 1);
    }
    c.fillStyle = gear === 0 ? '#2dd4bf' : '#4d6178';
    c.font = `700 ${Math.round(unit * 0.05)}px ${FONT}`;
    c.textAlign = 'left';
    c.fillText('N', 10, Y(MID) + 1);

    // Perilla.
    const sh = this.shake > 0 ? Math.sin(performance.now() / 18) * this.shake * unit * 0.012 : 0;
    const kx = X(this.kx) + sh;
    const ky = Y(this.ky);
    const kr = unit * 0.085;
    c.shadowColor = blocked ? '#ff4d4f' : this.dragging || this.hover ? '#2dd4bf' : 'rgba(0,0,0,0.6)';
    c.shadowBlur = blocked ? 22 : this.dragging ? 18 : 10;
    const kg = c.createRadialGradient(kx - kr * 0.3, ky - kr * 0.35, kr * 0.1, kx, ky, kr);
    kg.addColorStop(0, blocked ? '#ff9a9b' : '#8fe9dc');
    kg.addColorStop(1, blocked ? '#8f1d20' : '#127a6e');
    c.fillStyle = kg;
    c.beginPath();
    c.arc(kx, ky, kr, 0, Math.PI * 2);
    c.fill();
    c.shadowBlur = 0;
    c.fillStyle = '#04110f';
    c.font = `800 ${Math.round(unit * 0.09)}px ${FONT}`;
    c.textAlign = 'center';
    c.fillText(blocked ? '✕' : gearLabel(gear), kx, ky + 1);
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('pointerleave', this.onLeave);
  }
}
