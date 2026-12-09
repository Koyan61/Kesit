import {
  ArrowLeftRight, Check, ChevronsLeftRightEllipsis, Clapperboard, ClipboardPaste, Copy, Download, Eye, EyeOff, FilePlus2,
  Film, FoldHorizontal, FolderOpen, FolderSearch, Image, Images, Import, Info, Keyboard, Languages, Link2, Magnet,
  Maximize2, Menu, MousePointer2, Music, Palette, Pause, Play, Plus, Redo2, RotateCcw, Save, SaveAll, Scissors, Settings,
  SkipBack, SkipForward, SlidersHorizontal, SquareSplitHorizontal, StepBack, StepForward, Trash2, TriangleAlert, Undo2,
  Unlink2, Volume2, VolumeX, X, ZoomIn, ZoomOut, createElement,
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
  addToTimeline: ChevronsLeftRightEllipsis,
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

export function confirmDialog(title: string, message: string, yes: string, no: string, icon_: IconName = 'check'): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    const dlg = openDialog(title, h('p', null, message), [
      button({ icon: 'close', label: no, onClick: () => dlg.close() }),
      button({
        icon: icon_, label: yes, class: 'primary',
        onClick: () => {
          answer = true;
          dlg.close();
        },
      }),
    ], () => resolve(answer));
  });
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

export function numberInput(value: number, o: { min?: number; max?: number; step?: number; onChange: (v: number) => void }): HTMLInputElement {
  const input = h('input', { type: 'number', value: String(value), min: o.min, max: o.max, step: o.step ?? 1 });
  input.addEventListener('change', () => {
    let v = Number(input.value);
    if (!Number.isFinite(v)) v = value;
    if (o.min !== undefined) v = Math.max(o.min, v);
    if (o.max !== undefined) v = Math.min(o.max, v);
    input.value = String(v);
    o.onChange(v);
  });
  return input;
}

export function select<T extends string>(value: T, options: [T, string][], onChange: (v: T) => void): HTMLSelectElement {
  const el = h('select', null, ...options.map(([v, label]) => h('option', { value: v, selected: v === value }, label)));
  el.addEventListener('change', () => {
    el.blur();
    onChange(el.value as T);
  });
  return el;
}
