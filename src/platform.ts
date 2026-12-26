import { getVersion } from '@tauri-apps/api/app';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import type { StreamTargetChunk } from 'mediabunny';

/** True inside the desktop app, false when the page runs in a plain browser. */
export const isTauri = '__TAURI_INTERNALS__' in window;

export interface Picked {
  name: string;
  path?: string;
  file?: File;
}

export const MEDIA_EXT = {
  video: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mxf', 'wmv', 'flv', 'ts', 'mpg', 'mpeg', 'gif'],
  audio: ['wav', 'mp3', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'wma', 'aiff', 'aif'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'exr', 'tga', 'tif', 'tiff'],
};

/** The folder part of a path with its last separator, or nothing. */
export const folderOf = (path: string) => path.slice(0, path.length - baseName(path).length);
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;
export const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

let picking = false;

/** Shows one system file dialog at a time; a second request while one is open gets no answer. */
async function exclusive<T>(show: () => Promise<T | null>): Promise<T | null> {
  if (picking) return null;
  picking = true;
  try {
    return await show();
  } finally {
    picking = false;
  }
}

function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export async function pickMedia(filterName: string): Promise<Picked[]> {
  if (!isTauri) {
    const files = await pickFiles('video/*,audio/*,image/*,.mkv,.mov', true);
    return files.map((file) => ({ name: file.name, file }));
  }
  const all = [...MEDIA_EXT.video, ...MEDIA_EXT.audio, ...MEDIA_EXT.image];
  const picked = await exclusive(() => open({ multiple: true, filters: [{ name: filterName, extensions: all }] }));
  return (picked ?? []).map((path) => ({ name: baseName(path), path }));
}

export async function pickSequenceFrame(filterName: string): Promise<string | null> {
  if (!isTauri) return null;
  return await exclusive(() => open({ multiple: false, filters: [{ name: filterName, extensions: MEDIA_EXT.image }] }));
}

export async function pickProject(filterName: string): Promise<{ path: string | null; text: string } | null> {
  if (!isTauri) {
    const [file] = await pickFiles('.kesit,application/json', false);
    return file ? { path: null, text: await file.text() } : null;
  }
  const path = await exclusive(() => open({ multiple: false, filters: [{ name: filterName, extensions: ['kesit'] }] }));
  return path ? { path, text: await readText(path) } : null;
}

export const pickLut = (filterName: string) => pickTextFile(filterName, 'cube');

/** Lets the user choose one text file of a kind. The key is its path, or just its name in a browser. */
export async function pickTextFile(filterName: string, ext: string): Promise<{ key: string; text: string } | null> {
  if (!isTauri) {
    const [file] = await pickFiles(`.${ext}`, false);
    return file ? { key: file.name, text: await file.text() } : null;
  }
  const path = await exclusive(() => open({ multiple: false, filters: [{ name: filterName, extensions: [ext] }] }));
  return path ? { key: path, text: await readText(path) } : null;
}

/** Asks where to save. The default can be a bare name or a full path. */
export async function pickSavePath(defaultName: string, filterName: string, ext: string): Promise<string | null> {
  if (!isTauri) return defaultName;
  return await exclusive(() => save({ defaultPath: defaultName, filters: [{ name: filterName, extensions: [ext] }] }));
}

export const readText = (path: string) => invoke<string>('read_text', { path });
export const fileExists = (path: string) => invoke<boolean>('file_exists', { path });
export const removeFile = (path: string) => invoke<void>('remove_file', { path });

export async function writeText(path: string, text: string): Promise<void> {
  if (isTauri) await invoke('write_text', { path, text });
  else downloadBlob(new Blob([text], { type: 'application/json' }), path);
}

export function downloadBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export async function appVersion(): Promise<string> {
  return isTauri ? await getVersion() : 'dev';
}

/** URL the web view can stream a local file from. */
export function fileUrl(path: string): string {
  if (!isTauri || path.startsWith('/') || /^https?:/.test(path)) return path;
  return convertFileSrc(path);
}

export async function ffmpegVersion(): Promise<string | null> {
  return isTauri ? await invoke<string | null>('ffmpeg_version') : null;
}

const progressHandlers = new Map<string, (progress: number) => void>();
let progressBound = false;

async function withProgress<T>(id: string, onProgress: (p: number) => void, run: () => Promise<T>): Promise<T> {
  if (!progressBound) {
    progressBound = true;
    await listen<{ id: string; progress: number }>('conform-progress', (e) => {
      progressHandlers.get(e.payload.id)?.(e.payload.progress);
    });
  }
  progressHandlers.set(id, onProgress);
  try {
    return await run();
  } finally {
    progressHandlers.delete(id);
  }
}

/** Converts a file the web view cannot decode into a cached H.264/AAC copy. */
export function conform(id: string, path: string, onProgress: (p: number) => void): Promise<string> {
  return withProgress(id, onProgress, () => invoke<string>('conform', { id, path }));
}

export function conformSequence(id: string, first: string, fps: number, onProgress: (p: number) => void): Promise<string> {
  return withProgress(id, onProgress, () => invoke<string>('conform_sequence', { id, first, fps }));
}

export interface ExportFile {
  stream: WritableStream<StreamTargetChunk>;
  /** Moves the finished file into place. */
  finish(): Promise<void>;
  /**
   * Has FFmpeg turn the finished H.264 file into H.265. Resolves to the encoder it used, or to an empty string
   * when no encoder worked and the H.264 file was kept.
   */
  convert(bitrate: number, seconds: number, onProgress: (p: number) => void): Promise<string>;
  abort(): Promise<void>;
}

export async function openExportFile(path: string): Promise<ExportFile> {
  const id = await invoke<number>('export_open', { path });
  const headers = (pos: number) => ({ 'x-id': String(id), 'x-pos': String(pos) });
  const stream = new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      await invoke('export_write', chunk.data, { headers: headers(chunk.position) });
    },
  });
  return {
    stream,
    finish: () => invoke<void>('export_finish', { id, path }),
    convert: (bitrate, seconds, onProgress) =>
      withProgress(`export-${id}`, onProgress, () => invoke<string>('export_convert', { id, path, bitrate, seconds })),
    abort: () => invoke<void>('export_abort', { id }),
  };
}

export interface ExportJob {
  project: string;
  video: string;
  width: number | null;
  height: number | null;
  mbps: number | null;
}

/** What to export when the program was started from the command line without a window. */
export const exportJob = async () => (isTauri ? await invoke<ExportJob | null>('export_job') : null);
export const jobLog = (text: string) => invoke<void>('job_log', { text });
export const jobExit = (code: number) => invoke<void>('job_exit', { code });

/** The project the program was started with, until it has been asked for once. */
export const takeProject = async () => (isTauri ? await invoke<string | null>('take_project') : null);

/** Runs when a project is opened from Windows while the app is already running. */
export function onOpenRequest(handler: () => void): void {
  if (isTauri) void listen('open-request', handler);
}

export function onFileDrop(handler: (paths: string[]) => void): void {
  if (!isTauri) return;
  void getCurrentWebview().onDragDropEvent((e) => {
    if (e.payload.type === 'drop') handler(e.payload.paths);
  });
}

export async function reveal(path: string): Promise<void> {
  if (isTauri) await invoke('reveal', { path });
}

export async function autosavePath(): Promise<string | null> {
  return isTauri ? await invoke<string>('autosave_path') : null;
}

export function setWindowTheme(theme: 'dark' | 'light'): void {
  if (isTauri) void getCurrentWindow().setTheme(theme);
}

export function setWindowTitle(title: string): void {
  document.title = title;
  if (isTauri) void getCurrentWindow().setTitle(title);
}

/** The handler returns false to keep the window open. */
export function onCloseRequested(handler: () => Promise<boolean>): void {
  if (!isTauri) return;
  void getCurrentWindow().onCloseRequested(async (e) => {
    if (!(await handler())) e.preventDefault();
  });
}
