import { t } from './i18n';
import { h, select } from './ui';

export type ScopeKind = 'waveform' | 'parade' | 'vector' | 'histogram';

const W = 256;
const H = 128;
/** The picture is measured at this size. */
const SW = 192;
const SH = 108;

/** Measuring views of the preview picture: where its brightness and colours lie. */
class Scopes {
  open = false;
  kind: ScopeKind = 'waveform';
  canvas: HTMLCanvasElement = document.createElement('canvas');
  private el: HTMLElement = document.createElement('div');
  private probe = document.createElement('canvas');
  private last: Uint8ClampedArray | null = null;

  build(): HTMLElement {
    this.canvas = h('canvas', { class: 'scope-canvas', width: W, height: H });
    const kind = select<ScopeKind>(this.kind, [
      ['waveform', t('scopes.waveform')], ['parade', t('scopes.parade')], ['vector', t('scopes.vector')], ['histogram', t('scopes.histogram')],
    ], (v) => {
      this.kind = v;
      if (this.last) this.paint(this.last);
    });
    this.el = h('div', { class: 'scopes', hidden: !this.open }, h('div', { class: 'scopes-head' }, h('span', null, t('scopes.title')), kind), this.canvas);
    return this.el;
  }

  toggle(): void {
    this.open = !this.open;
    this.el.hidden = !this.open;
  }

  /** Measures a picture that has just been drawn, while it can still be read. */
  read(source: HTMLCanvasElement): void {
    if (!this.open) return;
    this.probe.width = SW;
    this.probe.height = SH;
    const g = this.probe.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(source, 0, 0, SW, SH);
    this.last = g.getImageData(0, 0, SW, SH).data;
    this.paint(this.last);
  }

  private paint(data: Uint8ClampedArray): void {
    const ctx = this.canvas.getContext('2d')!;
    const out = ctx.createImageData(W, H);
    const px = out.data;
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    const add = (x: number, y: number, r: number, g: number, b: number) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const i = (y * W + x) * 4;
      px[i] += r;
      px[i + 1] += g;
      px[i + 2] += b;
    };
    const row = (v: number) => H - 1 - Math.round((v * (H - 1)) / 255);
    const bins = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    for (let y = 0; y < SH; y++) {
      for (let x = 0; x < SW; x++) {
        const i = (y * SW + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (this.kind === 'waveform') {
          add(Math.floor((x * W) / SW), row(0.2126 * r + 0.7152 * g + 0.0722 * b), 45, 45, 45);
        } else if (this.kind === 'parade') {
          const third = Math.floor(W / 3);
          const col = Math.floor((x * (third - 4)) / SW);
          add(col, row(r), 70, 14, 14);
          add(third + col, row(g), 14, 70, 14);
          add(2 * third + col, row(b), 14, 14, 70);
        } else if (this.kind === 'vector') {
          const cb = (-0.1146 * r - 0.3854 * g + 0.5 * b) / 255;
          const cr = (0.5 * r - 0.4542 * g - 0.0458 * b) / 255;
          add(Math.round(W / 2 + cb * (H - 8)), Math.round(H / 2 - cr * (H - 8)), 12 + r / 5, 12 + g / 5, 12 + b / 5);
        } else {
          bins[0][r]++;
          bins[1][g]++;
          bins[2][b]++;
        }
      }
    }
    if (this.kind === 'histogram') {
      const top = Math.max(1, ...bins[0], ...bins[1], ...bins[2]);
      for (let x = 0; x < 256; x++) {
        for (let ch = 0; ch < 3; ch++) {
          const height = Math.round((Math.sqrt(bins[ch][x] / top)) * (H - 1));
          for (let y = H - 1; y > H - 1 - height; y--) add(x, y, ch === 0 ? 210 : 0, ch === 1 ? 210 : 0, ch === 2 ? 210 : 0);
        }
      }
    }
    ctx.putImageData(out, 0, 0);
    ctx.strokeStyle = 'rgba(160,160,160,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (this.kind === 'vector') {
      ctx.arc(W / 2, H / 2, (H - 8) / 2, 0, 2 * Math.PI);
      ctx.moveTo(W / 2 - 4, H / 2);
      ctx.lineTo(W / 2 + 4, H / 2);
      ctx.moveTo(W / 2, H / 2 - 4);
      ctx.lineTo(W / 2, H / 2 + 4);
    } else if (this.kind !== 'histogram') {
      for (const level of [0.25, 0.5, 0.75]) {
        ctx.moveTo(0, Math.round(level * H) + 0.5);
        ctx.lineTo(W, Math.round(level * H) + 0.5);
      }
    }
    ctx.stroke();
  }
}

export const scopes = new Scopes();
