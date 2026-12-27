import {
  Activity, Aperture, ArrowDown, ArrowUp, ArrowLeft, ArrowLeftRight, AudioLines, Bookmark, Captions, BetweenVerticalStart, Blend, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsLeftRightEllipsis,
  Clapperboard, ClipboardPaste, FoldVertical, Headphones, ListCollapse, Lock, LockOpen, Pencil, UnfoldVertical, Ungroup, ClipboardPlus, Combine, Copy, Crop, Crosshair, Diamond, Ellipsis, Eye, EyeOff, FilePlus2, FileVideo2, FileUp, Film, Focus, FoldHorizontal, FolderOpen,
  FolderSearch, Gauge, Group, Image, Images, Import, Info, Keyboard, Languages, Layers, Link2, Magnet, Menu, MousePointer2,
  Move, MoveHorizontal, MoveVertical, Music, Paintbrush, Palette, Pause, Pipette, Play, Plus, Redo2, Rewind, RotateCcw, Save, SaveAll, Scissors, Settings, SkipBack,
  SkipForward, SlidersHorizontal, SlidersVertical, Snowflake, Spline, SquareDashed, SquareSplitHorizontal, StepBack, StepForward, Trash2, TrendingDown, TriangleAlert, Type,
  Undo2, UnfoldHorizontal, Unlink2, Volume2, VolumeX, X, ZoomIn, ZoomOut, createElement,
} from 'lucide';
import { curveValue } from './model';

const ICONS = {
  menu: Menu, new: FilePlus2, open: FolderOpen, save: Save, saveAs: SaveAll, import: Import, sequence: Images,
  export: FileVideo2, settings: Settings, undo: Undo2, redo: Redo2, play: Play, pause: Pause, toStart: SkipBack,
  toEnd: SkipForward, stepBack: StepBack, stepForward: StepForward, select: MousePointer2, razor: Scissors,
  ripple: FoldHorizontal, slip: ArrowLeftRight, snap: Magnet, zoomIn: ZoomIn, zoomOut: ZoomOut, zoomFit: MoveHorizontal, tracksFit: MoveVertical,
  film: Film, music: Music, image: Image, eye: Eye, eyeOff: EyeOff, volume: Volume2, volumeOff: VolumeX, plus: Plus,
  trash: Trash2, info: Info, language: Languages, keyboard: Keyboard, palette: Palette, reset: RotateCcw, close: X,
  check: Check, link: Link2, unlink: Unlink2, split: SquareSplitHorizontal, copy: Copy, paste: ClipboardPaste,
  reveal: FolderSearch, warning: TriangleAlert, project: Clapperboard, sliders: SlidersHorizontal,
  addToTimeline: ChevronsLeftRightEllipsis, title: Type, transition: Blend, crossfade: AudioLines, key: Diamond,
  keyPrev: ChevronLeft, keyNext: ChevronRight, freeze: Snowflake, reverse: Rewind, speed: Gauge, crop: Crop,
  transform: Move, lut: FileUp, roll: UnfoldHorizontal, insert: BetweenVerticalStart, pasteInsert: ClipboardPlus,
  chroma: Pipette, mask: SquareDashed, adjust: Layers, wheels: Aperture, curves: Spline, pick: Crosshair,
  vignette: Focus, scopes: Activity, pasteLook: Paintbrush, marker: Bookmark, subtitles: Captions, eq: SlidersVertical, comp: ChevronsDownUp, duck: TrendingDown, nest: Group, back: ArrowLeft,
  up: ArrowUp, down: ArrowDown, expanded: ChevronDown, folded: ChevronRight, more: Ellipsis, rename: Pencil, lock: Lock, lockOpen: LockOpen,
  solo: Headphones, taller: UnfoldVertical, shorter: FoldVertical, collapseAll: ListCollapse, group: Combine, ungroup: Ungroup,
};

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 16): SVGElement {
  const el = createElement(ICONS[name]);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('stroke-width', '1.75');
  el.classList.add('icon');
  return el;
}

type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Record<string, unknown> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key in el) (el as unknown as Record<string, unknown>)[key] = value;
    else el.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

export interface ButtonOptions {
  icon: IconName;
  label: string;
  title?: string;
  class?: string;
  onClick: (e: MouseEvent) => void;
}

/** Every button carries an icon next to its text. */
export function button(o: ButtonOptions): HTMLButtonElement {
  return h('button', { class: `btn ${o.class ?? ''}`, title: o.title ?? o.label, type: 'button', onClick: o.onClick },
    icon(o.icon), h('span', null, o.label));
}

export interface MenuItem {
  icon: IconName;
  label: string;
  hint?: string;
  run: () => void;
}

export function showMenu(anchor: HTMLElement, items: (MenuItem | null)[]): void {
  document.querySelector('.menu')?.remove();
  const menu = h('div', { class: 'menu' });
  for (const item of items) {
    if (!item) {
      menu.append(h('div', { class: 'menu-sep' }));
      continue;
    }
    menu.append(h('button', {
      class: 'menu-item', type: 'button',
      onClick: () => {
        menu.remove();
        item.run();
      },
    }, icon(item.icon), h('span', { class: 'menu-label' }, item.label), item.hint ? h('kbd', null, item.hint) : null));
  }
  const rect = anchor.getBoundingClientRect();
  document.body.append(menu);
  // Below the button, or above it when there is no room, and never outside the window.
  const below = rect.bottom + 4;
  const top = below + menu.offsetHeight <= innerHeight ? below : rect.top - 4 - menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(rect.left, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(top, innerHeight - menu.offsetHeight - 4))}px`;
  const close = (e: Event) => {
    if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
    if (e instanceof MouseEvent && menu.contains(e.target as Node)) return;
    menu.remove();
    removeEventListener('mousedown', close, true);
    removeEventListener('keydown', close, true);
  };
  setTimeout(() => {
    addEventListener('mousedown', close, true);
    addEventListener('keydown', close, true);
  });
}

export interface DialogHandle {
  el: HTMLDialogElement;
  close(): void;
}

export function openDialog(title: string, body: Node, footer: Node[], onClose?: () => void): DialogHandle {
  const el = h('dialog', { class: 'dialog' },
    h('header', null, h('h2', null, title)),
    h('div', { class: 'dialog-body' }, body),
    h('footer', null, ...footer));
  el.addEventListener('close', () => {
    el.remove();
    onClose?.();
  });
  document.body.append(el);
  el.showModal();
  return { el, close: () => el.close() };
}

export interface Choice<T extends string> {
  id: T;
  label: string;
  icon: IconName;
  primary?: boolean;
}

/** Asks a question with one button per answer. Resolves to null when the dialog is closed without an answer. */
export function choiceDialog<T extends string>(title: string, message: string, choices: Choice<T>[]): Promise<T | null> {
  return new Promise((resolve) => {
    let answer: T | null = null;
    const dlg = openDialog(title, h('p', null, message), choices.map((c) => button({
      icon: c.icon, label: c.label, class: c.primary ? 'primary' : '',
      onClick: () => {
        answer = c.id;
        dlg.close();
      },
    })), () => resolve(answer));
  });
}

export async function confirmDialog(title: string, message: string, yes: string, no: string, icon_: IconName = 'check'): Promise<boolean> {
  const answer = await choiceDialog(title, message, [
    { id: 'no', label: no, icon: 'close' },
    { id: 'yes', label: yes, icon: icon_, primary: true },
  ]);
  return answer === 'yes';
}

export function toast(message: string, kind: 'info' | 'error' = 'info', action?: { label: string; icon: IconName; run: () => void }): void {
  let host = document.querySelector('.toasts');
  if (!host) document.body.append((host = h('div', { class: 'toasts' })));
  // Saying the same thing again replaces the first one.
  for (const old of [...host.children]) if ((old as HTMLElement).dataset.message === message) old.remove();
  const el = h('div', { class: `toast ${kind}`, 'data-message': message }, icon(kind === 'error' ? 'warning' : 'info'), h('span', null, message));
  if (action) el.append(button({ icon: action.icon, label: action.label, onClick: action.run }));
  host.append(el);
  setTimeout(() => el.remove(), action || message.length > 80 ? 9000 : 4000);
}

export function field(label: string, control: HTMLElement): HTMLLabelElement {
  return h('label', { class: 'field' }, h('span', null, label), control);
}

export interface NumberOptions {
  min?: number;
  max?: number;
  step?: number;
  /** Called while the value is being typed or dragged. */
  onInput?: (v: number) => void;
  onChange: (v: number) => void;
}

export function numberInput(value: number, o: NumberOptions): HTMLInputElement {
  const input = h('input', { type: 'number', value: String(value), min: o.min, max: o.max, step: o.step ?? 1 });
  const read = () => {
    let v = Number(input.value);
    if (input.value === '' || !Number.isFinite(v)) v = value;
    if (o.min !== undefined) v = Math.max(o.min, v);
    if (o.max !== undefined) v = Math.min(o.max, v);
    return v;
  };
  input.addEventListener('input', () => input.value !== '' && o.onInput?.(read()));
  input.addEventListener('change', () => {
    const v = read();
    input.value = String(v);
    o.onChange(v);
  });
  return input;
}

/** A slider with its number next to it. */
export function slider(value: number, o: NumberOptions & { min: number; max: number }): HTMLElement {
  const range = h('input', { type: 'range', min: o.min, max: o.max, step: o.step ?? 1, value: String(value) });
  const number = numberInput(value, {
    ...o,
    onInput: (v) => {
      range.value = String(v);
      o.onInput?.(v);
    },
  });
  range.addEventListener('input', () => {
    number.value = range.value;
    o.onInput?.(Number(range.value));
  });
  range.addEventListener('change', () => {
    range.blur();
    o.onChange(Number(range.value));
  });
  return h('div', { class: 'slider' }, range, number);
}

export interface TextOptions {
  onInput?: (v: string) => void;
  onChange: (v: string) => void;
}

function bindText<T extends HTMLInputElement | HTMLTextAreaElement>(el: T, o: TextOptions): T {
  el.addEventListener('input', () => o.onInput?.(el.value));
  el.addEventListener('change', () => o.onChange(el.value));
  return el;
}

export const textInput = (value: string, o: TextOptions) => bindText(h('input', { type: 'text', value, spellcheck: false }), o);

export const textArea = (value: string, o: TextOptions) => bindText(h('textarea', { rows: 3, value, spellcheck: false }), o);

export const colorInput = (value: string, o: TextOptions) => bindText(h('input', { type: 'color', value }), o);

export function checkbox(checked: boolean, onChange: (v: boolean) => void): HTMLInputElement {
  const el = h('input', { type: 'checkbox', checked });
  el.addEventListener('change', () => {
    el.blur();
    onChange(el.checked);
  });
  return el;
}

export function select<T extends string>(value: T, options: [T, string][], onChange: (v: T) => void): HTMLSelectElement {
  const el = h('select', null, ...options.map(([v, label]) => h('option', { value: v, selected: v === value }, label)));
  el.addEventListener('change', () => {
    el.blur();
    onChange(el.value as T);
  });
  return el;
}

export interface WheelOptions {
  onInput?: (hue: number, amount: number) => void;
  onChange: (hue: number, amount: number) => void;
}

/**
 * A colour wheel. The direction of the dot is the hue in degrees, red to the right and turning clockwise; its
 * distance from the middle is the amount in percent. A double click puts the dot back in the middle.
 */
export function colorWheel(hue: number, amount: number, o: WheelOptions): HTMLCanvasElement {
  const size = 68;
  const mid = size / 2;
  const radius = mid - 3;
  const canvas = h('canvas', { class: 'color-wheel', width: size, height: size });
  const ctx = canvas.getContext('2d')!;
  const paint = () => {
    ctx.clearRect(0, 0, size, size);
    const ring = ctx.createConicGradient(0, mid, mid);
    ['#ff4040', '#ffff40', '#40ff40', '#40ffff', '#4040ff', '#ff40ff', '#ff4040'].forEach((c, i) => ring.addColorStop(i / 6, c));
    ctx.beginPath();
    ctx.arc(mid, mid, radius, 0, 2 * Math.PI);
    ctx.fillStyle = ring;
    ctx.fill();
    const fade = ctx.createRadialGradient(mid, mid, 0, mid, mid, radius);
    fade.addColorStop(0, 'rgba(128,128,128,1)');
    fade.addColorStop(1, 'rgba(128,128,128,0)');
    ctx.fillStyle = fade;
    ctx.fill();
    const angle = (hue * Math.PI) / 180;
    const r = (amount / 100) * radius;
    ctx.beginPath();
    ctx.arc(mid + Math.cos(angle) * r, mid + Math.sin(angle) * r, 3.5, 0, 2 * Math.PI);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
  };
  const read = (e: MouseEvent) => {
    const box = canvas.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * size - mid;
    const y = ((e.clientY - box.top) / box.height) * size - mid;
    amount = Math.round(Math.min(1, Math.hypot(x, y) / radius) * 100);
    if (amount > 0) hue = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
    paint();
    o.onInput?.(hue, amount);
  };
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    read(e);
    const up = () => {
      removeEventListener('mousemove', read);
      removeEventListener('mouseup', up);
      o.onChange(hue, amount);
    };
    addEventListener('mousemove', read);
    addEventListener('mouseup', up);
  });
  canvas.addEventListener('dblclick', () => {
    amount = 0;
    paint();
    o.onChange(hue, 0);
  });
  paint();
  return canvas;
}

type Point = [number, number];

export interface CurveOptions {
  onInput?: (points: Point[]) => void;
  onChange: (points: Point[]) => void;
}

/** A tone curve: a click on the line adds a point, dragging moves one, a double click removes one. */
export function curveEditor(points: Point[], stroke: string, o: CurveOptions): HTMLCanvasElement {
  const w = 220;
  const hgt = 150;
  const grab = 9;
  const gap = 0.02;
  const pts = points.map((p) => [p[0], p[1]] as Point);
  const canvas = h('canvas', { class: 'curve-editor', width: w, height: hgt });
  const ctx = canvas.getContext('2d')!;
  const sx = (x: number) => x * (w - 1);
  const sy = (y: number) => (1 - y) * (hgt - 1);
  const copy = () => pts.map((p) => [p[0], p[1]] as Point);
  const paint = () => {
    ctx.clearRect(0, 0, w, hgt);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(128,128,128,0.35)';
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      ctx.moveTo(sx(i / 4), 0);
      ctx.lineTo(sx(i / 4), hgt);
      ctx.moveTo(0, sy(i / 4));
      ctx.lineTo(w, sy(i / 4));
    }
    ctx.moveTo(0, sy(0));
    ctx.lineTo(sx(1), sy(1));
    ctx.stroke();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = 0; x < w; x++) ctx.lineTo(x, sy(curveValue(pts, x / (w - 1))));
    ctx.stroke();
    ctx.fillStyle = stroke;
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(sx(p[0]), sy(p[1]), 4, 0, 2 * Math.PI);
      ctx.fill();
    }
  };
  const where = (e: MouseEvent): Point => {
    const box = canvas.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)), Math.min(1, Math.max(0, 1 - (e.clientY - box.top) / box.height))];
  };
  const hit = (at: Point) => pts.findIndex((p) => Math.hypot(sx(p[0]) - sx(at[0]), sy(p[1]) - sy(at[1])) <= grab);
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const at = where(e);
    let i = hit(at);
    if (i < 0) {
      i = pts.findIndex((p) => p[0] > at[0]);
      if (i <= 0 || at[0] - pts[i - 1][0] < gap || pts[i][0] - at[0] < gap) return;
      pts.splice(i, 0, at);
    }
    const move = (ev: MouseEvent) => {
      const to = where(ev);
      const x = i === 0 ? 0 : i === pts.length - 1 ? 1 : Math.min(pts[i + 1][0] - gap, Math.max(pts[i - 1][0] + gap, to[0]));
      pts[i] = [x, to[1]];
      paint();
      o.onInput?.(copy());
    };
    const up = () => {
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', up);
      o.onChange(copy());
    };
    move(e);
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  });
  canvas.addEventListener('dblclick', (e) => {
    const i = hit(where(e));
    if (i <= 0 || i >= pts.length - 1) return;
    pts.splice(i, 1);
    paint();
    o.onChange(copy());
  });
  paint();
  return canvas;
}
