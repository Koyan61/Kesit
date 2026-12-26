export type Lang = 'en' | 'tr';
export type Theme = 'dark' | 'light' | 'system';

export interface Settings {
  lang: Lang;
  theme: Theme;
  /** Command id -> key binding. An empty string means the command has no key. */
  keys: Record<string, string>;
  previewScale: number;
  snapping: boolean;
  timelineHeight: number;
  /** Height of a track that is not collapsed, in pixels. */
  trackHeight: number;
  lastProject: string | null;
}

const KEY = 'kesit.settings';

const defaults: Settings = {
  lang: 'en',
  theme: 'dark',
  keys: {},
  previewScale: 0.5,
  snapping: true,
  timelineHeight: 340,
  trackHeight: 54,
  lastProject: null,
};

function read(): Settings {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...defaults };
  }
}

export const settings: Settings = read();

const listeners = new Set<(key: keyof Settings) => void>();

export function onSettings(fn: (key: keyof Settings) => void): void {
  listeners.add(fn);
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  settings[key] = value;
  localStorage.setItem(KEY, JSON.stringify(settings));
  listeners.forEach((fn) => fn(key));
}

export function resolvedTheme(): 'dark' | 'light' {
  if (settings.theme !== 'system') return settings.theme;
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
