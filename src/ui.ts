import {
  ArrowLeftRight, AudioLines, BetweenVerticalStart, Blend, Check, ChevronLeft, ChevronRight, ChevronsLeftRightEllipsis,
  Clapperboard, ClipboardPaste, ClipboardPlus, Copy, Crop, Diamond, Download, Eye, EyeOff, FilePlus2, FileUp, Film, FoldHorizontal, FolderOpen,
  FolderSearch, Gauge, Image, Images, Import, Info, Keyboard, Languages, Layers, Link2, Magnet, Maximize2, Menu, MousePointer2,
  Move, Music, Palette, Pause, Pipette, Play, Plus, Redo2, Rewind, RotateCcw, Save, SaveAll, Scissors, Settings, SkipBack,
  SkipForward, SlidersHorizontal, Snowflake, SquareDashed, SquareSplitHorizontal, StepBack, StepForward, Trash2, TriangleAlert, Type,
  Undo2, UnfoldHorizontal, Unlink2, Volume2, VolumeX, X, ZoomIn, ZoomOut, createElement,
} from 'lucide';

const ICONS = {
  menu: Menu, new: FilePlus2, open: FolderOpen, save: Save, saveAs: SaveAll, import: Import, sequence: Images,
  export: Download, settings: Settings, undo: Undo2, redo: Redo2, play: Play, pause: Pause, toStart: SkipBack,
  toEnd: SkipForward, stepBack: StepBack, stepForward: StepForward, select: MousePointer2, razor: Scissors,
  ripple: FoldHorizontal, slip: ArrowLeftRight, snap: Magnet, zoomIn: ZoomIn, zoomOut: ZoomOut, zoomFit: Maximize2,
  film: Film, music: Music, image: Image, eye: Eye, eyeOff: EyeOff, volume: Volume2, volumeOff: VolumeX, plus: Plus,
  trash: Trash2, info: Info, language: Languages, keyboard: Keyboard, palette: Palette, reset: RotateCcw, close: X,
  check: Check, link: Link2, unlink: Unlink2, split: SquareSplitHorizontal, copy: Copy, paste: ClipboardPaste,
  reveal: FolderSearch, warning: TriangleAlert, project: Clapperboard, sliders: SlidersHorizontal,
  addToTimeline: ChevronsLeftRightEllipsis, title: Type, transition: Blend, crossfade: AudioLines, key: Diamond,
  keyPrev: ChevronLeft, keyNext: ChevronRight, freeze: Snowflake, reverse: Rewind, speed: Gauge, crop: Crop,
  transform: Move, lut: FileUp, roll: UnfoldHorizontal, insert: BetweenVerticalStart, pasteInsert: ClipboardPlus,
  chroma: Pipette, mask: SquareDashed, adjust: Layers,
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
  menu.style.left = `${rect.left}px`;
  menu.style.top = `${rect.bottom + 4}px`;
  document.body.append(menu);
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
  const el = h('div', { class: `toast ${kind}` }, icon(kind === 'error' ? 'warning' : 'info'), h('span', null, message));
  if (action) el.append(button({ icon: action.icon, label: action.label, onClick: action.run }));
  host.append(el);
  setTimeout(() => el.remove(), action ? 9000 : 4000);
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
