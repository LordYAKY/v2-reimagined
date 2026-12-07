/**
 * Minimal 2D layer. Everything drawn here is anchored to the selected
 * letter in screen space (outline + a single line of text) and moves with it.
 * Plus a cursor. No fixed panels, pills, buttons or corner decoration.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface UiState {
  loopT: number;
  loopDur: number;
  time: number;
  selection: Rect | null;
  selChar: string;
  selRow: number;
  selIndex: number;
  props: { z: number; rotY: number; twist: number };
  cursor: { x: number; y: number };
  click: number; // -1 = none, 0..1 ripple progress
  markers: number[];
}

const ACCENT = '255, 90, 54';
const INK = '236, 231, 224';
const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

export class PromoUI {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  draw(s: UiState) {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    const k = Math.min(1.35, Math.max(0.72, Math.min(w / 1440, h / 810)));

    if (s.selection) this.drawSelection(s, k);
    this.drawCursor(s.cursor.x, s.cursor.y, s.click, k);
  }

  private drawSelection(s: UiState, k: number) {
    const { ctx } = this;
    const r = s.selection!;
    const x = Math.round(r.x) + 0.5;
    const y = Math.round(r.y) + 0.5;
    const w = Math.round(r.w);
    const h = Math.round(r.h);

    // Thin outline that hugs the letter
    ctx.strokeStyle = `rgba(${ACCENT}, 0.85)`;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);

    // Plain measurement readout: above the box for YAKI (row 0), below for FUYUMI (row 1)
    const p = s.props;
    const zSign = p.z >= 0 ? '+' : '';
    const text = `${Math.round(r.w)} × ${Math.round(r.h)}   z ${zSign}${p.z.toFixed(2)}   ${Math.round(p.rotY)}°`;
    ctx.font = `400 ${11 * k}px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = `rgba(${INK}, 0.78)`;
    if (s.selRow === 0) {
      ctx.textBaseline = 'bottom';
      ctx.fillText(text, x, y - 8 * k);
    } else {
      ctx.textBaseline = 'top';
      ctx.fillText(text, x, y + h + 8 * k);
    }
  }

  private drawCursor(x: number, y: number, click: number, k: number) {
    const { ctx } = this;
    if (click >= 0 && click <= 1) {
      const r = (6 + 22 * click) * k;
      ctx.strokeStyle = `rgba(${ACCENT}, ${0.7 * (1 - click)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    const press = click >= 0 && click < 0.25 ? 0.9 : 1;
    const sc = k * 1.05 * press;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sc, sc);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 17);
    ctx.lineTo(4.4, 13.2);
    ctx.lineTo(7.4, 19.6);
    ctx.lineTo(10.2, 18.4);
    ctx.lineTo(7.3, 12.2);
    ctx.lineTo(13, 12.2);
    ctx.closePath();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#f8f5f0';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(18,18,20,0.85)';
    ctx.stroke();
    ctx.restore();
  }
}
