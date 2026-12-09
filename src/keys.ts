import { setSetting, settings } from './settings';
import type { IconName } from './ui';

export interface Command {
  id: string;
  group: 'file' | 'edit' | 'clip' | 'tools' | 'view' | 'playback' | 'marks';
  icon: IconName;
  /** Default binding, e.g. "Ctrl+Shift+KeyS". Uses physical key codes so it works on any keyboard layout. */
  keys: string;
  run: () => void;
}

const commands = new Map<string, Command>();
let layout: Map<string, string> | null = null;

export function register(list: Command[]): void {
  for (const c of list) commands.set(c.id, c);
}

export const allCommands = () => [...commands.values()];

export function run(id: string): void {
  commands.get(id)?.run();
}

export function bindingOf(id: string): string {
  return settings.keys[id] ?? commands.get(id)?.keys ?? '';
}

export function setBinding(id: string, combo: string): void {
  const keys = { ...settings.keys };
  if (combo === commands.get(id)?.keys) delete keys[id];
  else keys[id] = combo;
  setSetting('keys', keys);
}

export function resetBindings(): void {
  setSetting('keys', {});
}

export function findByBinding(combo: string, except?: string): Command | undefined {
  if (!combo) return undefined;
  return allCommands().find((c) => c.id !== except && bindingOf(c.id) === combo);
}

const MODIFIER_CODES = /^(Control|Shift|Alt|Meta)(Left|Right)$/;

export function comboFromEvent(e: KeyboardEvent): string | null {
  if (MODIFIER_CODES.test(e.code) || !e.code) return null;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${e.code}`;
}

const CODE_LABELS: Record<string, string> = {
  Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Delete: 'Del', Backspace: '⌫',
  Enter: 'Enter', Escape: 'Esc', Equal: '=', Minus: '-', Backslash: '\\', Comma: ',', Period: '.', Slash: '/',
  Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`', Home: 'Home', End: 'End',
  PageUp: 'PgUp', PageDown: 'PgDn', Tab: 'Tab',
};

function codeLabel(code: string): string {
  const fromLayout = layout?.get(code);
  if (fromLayout && fromLayout.trim()) return fromLayout.toLocaleUpperCase(navigator.language);
  if (CODE_LABELS[code]) return CODE_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

/** Human-readable form of a binding, using the letters printed on the user's keyboard. */
export function comboLabel(combo: string): string {
  if (!combo) return '';
  const parts = combo.split('+');
  const code = parts.pop()!;
  return [...parts, codeLabel(code)].join('+');
}

export const hint = (id: string) => comboLabel(bindingOf(id));

export async function loadKeyboardLayout(): Promise<void> {
  try {
    const keyboard = (navigator as unknown as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
    layout = (await keyboard?.getLayoutMap()) ?? null;
  } catch {
    layout = null;
  }
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

export function installKeyHandler(): void {
  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (isTyping(e.target)) {
      if (e.key === 'Escape') (e.target as HTMLElement).blur();
      return;
    }
    const combo = comboFromEvent(e);
    // Backspace stands in for Delete unless it has a command of its own.
    const command = combo ? findByBinding(combo) ?? findByBinding(combo.replace(/Backspace$/, 'Delete')) : undefined;
    if (!command) return;
    e.preventDefault();
    command.run();
  });
}
