import { fileExists, isTauri, readText } from './platform';

export interface Lut {
  size: number;
  /** RGBA floats, red changing fastest. */
  data: Float32Array;
  min: [number, number, number];
  max: [number, number, number];
}

/** Reads the text of a 3D .cube file. */
export function parseCube(text: string): Lut {
  let size = 0;
  let min: [number, number, number] = [0, 0, 0];
  let max: [number, number, number] = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const word = parts[0].toUpperCase();
    if (word === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (word === 'LUT_1D_SIZE') throw new Error('1D LUT');
    else if (word === 'DOMAIN_MIN') min = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
    else if (word === 'DOMAIN_MAX') max = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
    else if (/^[-+.\d]/.test(word) && parts.length >= 3) values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
  }
  if (!(size >= 2 && size <= 129) || values.length !== size ** 3 * 3 || values.some((v) => !Number.isFinite(v))) {
    throw new Error('bad LUT');
  }
  const data = new Float32Array(size ** 3 * 4);
  for (let i = 0; i < size ** 3; i++) {
    data[i * 4] = values[i * 3];
    data[i * 4 + 1] = values[i * 3 + 1];
    data[i * 4 + 2] = values[i * 3 + 2];
    data[i * 4 + 3] = 1;
  }
  return { size, data, min, max };
}

class LutLibrary {
  private items = new Map<string, Lut | null>();
  private loading = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  /** Parses and keeps a LUT under its path. Throws when the text is not a 3D LUT. */
  add(path: string, text: string): void {
    this.items.set(path, parseCube(text));
    this.listeners.forEach((fn) => fn());
  }

  /** The LUT when it is ready; reading it from disk starts on the first request. */
  get(path: string): Lut | null {
    if (!path) return null;
    if (!this.items.has(path) && !this.loading.has(path)) void this.load(path);
    return this.items.get(path) ?? null;
  }

  missing(path: string): boolean {
    return this.items.get(path) === null;
  }

  load(path: string): Promise<void> {
    if (!path || this.items.has(path)) return Promise.resolve();
    let job = this.loading.get(path);
    if (!job) {
      job = (async () => {
        try {
          if (!isTauri || !(await fileExists(path))) throw new Error('missing');
          this.items.set(path, parseCube(await readText(path)));
        } catch {
          this.items.set(path, null);
        }
        this.loading.delete(path);
        this.listeners.forEach((fn) => fn());
      })();
      this.loading.set(path, job);
    }
    return job;
  }
}

export const luts = new LutLibrary();
