import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input, UrlSource, VideoSampleSink } from 'mediabunny';
import type { VideoSample, WrappedAudioBuffer } from 'mediabunny';
import { t } from './i18n';
import { MediaRef, removeClips, snapRate, uid } from './model';
import { MEDIA_EXT, Picked, baseName, conform, conformSequence, extOf, fileExists, fileUrl, isTauri } from './platform';
import { store } from './store';

export type MediaStatus = 'loading' | 'converting' | 'ready' | 'error' | 'offline';

/** Where frames come from. Times count from the start of the media, whatever timestamps the file carries. */
export interface FrameSource {
  getSample(time: number): Promise<VideoSample | null>;
  samples(start?: number, end?: number): AsyncGenerator<VideoSample, void, unknown>;
}

export interface SoundSource {
  buffers(start?: number, end?: number): AsyncGenerator<WrappedAudioBuffer, void, unknown>;
}

/** Reads a video track whose first frame is not at time zero as if it were. */
function framesFrom(sink: VideoSampleSink, origin: number): FrameSource {
  if (!origin) return sink;
  const moved = (sample: VideoSample) => {
    sample.setTimestamp(sample.timestamp - origin);
    return sample;
  };
  return {
    async getSample(time) {
      const sample = await sink.getSample(time + origin);
      return sample && moved(sample);
    },
    async *samples(start = 0, end = Infinity) {
      for await (const sample of sink.samples(start + origin, end + origin)) yield moved(sample);
    },
  };
}

function soundFrom(sink: AudioBufferSink, origin: number): SoundSource {
  if (!origin) return sink;
  return {
    async *buffers(start = 0, end = Infinity) {
      for await (const piece of sink.buffers(start + origin, end + origin)) yield { ...piece, timestamp: piece.timestamp - origin };
    },
  };
}

export interface MediaItem {
  ref: MediaRef;
  status: MediaStatus;
  progress: number;
  error?: string;
  file?: File;
  input?: Input;
  vSink?: FrameSource;
  aSink?: SoundSource;
  /** Timestamp in the file that counts as time zero. */
  origin?: number;
  image?: ImageBitmap;
  thumb?: HTMLCanvasElement;
  /** Peak level per 1/PEAKS_PER_SEC second, 0..1. */
  peaks?: Float32Array;
  /** Settles when the peaks are complete. */
  measured?: Promise<void>;
  disposed?: boolean;
}

export const PEAKS_PER_SEC = 50;
const THUMB_WIDTH = 192;

class MediaLibrary {
  private items = new Map<string, MediaItem>();
  private listeners = new Set<() => void>();
  private dataListeners = new Set<() => void>();

  /** The list or the state of an item changed. */
  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  /** Waveform data arrived; fires often while a file is being scanned. */
  onData(fn: () => void): void {
    this.dataListeners.add(fn);
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  private emitData(): void {
    this.dataListeners.forEach((fn) => fn());
  }

  get(id: string): MediaItem | undefined {
    return this.items.get(id);
  }

  list(): MediaItem[] {
    return store.project.media.map((m) => this.items.get(m.id)).filter((x): x is MediaItem => !!x);
  }

  async importPicked(picked: Picked[]): Promise<void> {
    await Promise.all(picked.map((p) => this.add(p.name, p.path ?? p.name, p.file)));
  }

  async importSequence(first: string, fps: number): Promise<void> {
    await this.add(baseName(first), first, undefined, fps);
  }

  private async add(name: string, path: string, file?: File, sequenceFps?: number): Promise<void> {
    const ext = extOf(name);
    const ref: MediaRef = {
      id: uid(), name, path,
      kind: MEDIA_EXT.audio.includes(ext) ? 'audio' : MEDIA_EXT.image.includes(ext) && !sequenceFps ? 'image' : 'video',
      duration: 0, width: 0, height: 0, fps: 0, hasVideo: false, hasAudio: false,
    };
    if (sequenceFps) ref.sequenceFps = sequenceFps;
    store.project.media.push(ref);
    store.touch();
    await this.open({ ref, status: 'loading', progress: 0, file });
  }

  remove(id: string): void {
    const used = new Set(store.seq.clips.filter((c) => c.media === id).map((c) => c.id));
    if (used.size) store.edit((s) => removeClips(s, used));
    store.project.media = store.project.media.filter((m) => m.id !== id);
    store.touch();
    this.dispose(id);
    this.emit();
  }

  /** Reopens every media file of the loaded project. */
  async restore(): Promise<void> {
    for (const id of [...this.items.keys()]) this.dispose(id);
    this.emit();
    await Promise.all(store.project.media.map((ref) => this.open({ ref, status: 'loading', progress: 0 })));
  }

  private dispose(id: string): void {
    const item = this.items.get(id);
    if (!item) return;
    item.disposed = true;
    item.input?.dispose();
    item.image?.close();
    this.items.delete(id);
  }

  private async open(item: MediaItem): Promise<void> {
    const { ref } = item;
    this.items.set(ref.id, item);
    this.emit();
    const onProgress = (p: number) => {
      item.progress = p;
      this.emit();
    };
    try {
      const local = isTauri && !item.file && fileUrl(ref.path) !== ref.path;
      if (local && !(await fileExists(ref.path))) {
        item.status = 'offline';
        return;
      }
      if (ref.kind === 'image') {
        const blob = item.file ?? (await (await fetch(fileUrl(ref.path))).blob());
        item.image = await createImageBitmap(blob);
        Object.assign(ref, { width: item.image.width, height: item.image.height, hasVideo: true, hasAudio: false });
        item.thumb = this.shrink(item.image);
        item.status = 'ready';
        return;
      }
      let playPath = ref.path;
      if (ref.sequenceFps) {
        item.status = 'converting';
        this.emit();
        playPath = await conformSequence(ref.id, ref.path, ref.sequenceFps, onProgress);
      }
      if (!(await this.attach(item, playPath))) {
        if (!local || ref.sequenceFps) throw new Error(t('media.unsupported'));
        item.status = 'converting';
        this.emit();
        playPath = await conform(ref.id, ref.path, onProgress);
        if (!(await this.attach(item, playPath))) throw new Error(t('media.unsupported'));
      }
      item.status = 'ready';
      void this.makeThumb(item);
      item.measured = this.makePeaks(item);
    } catch (e) {
      item.status = 'error';
      item.error = e instanceof Error ? e.message : String(e);
    } finally {
      if (!item.disposed) this.emit();
    }
  }

  /** Opens the file and keeps it when the web view can decode every track. */
  private async attach(item: MediaItem, path: string): Promise<boolean> {
    const source = item.file ? new BlobSource(item.file) : new UrlSource(fileUrl(path));
    const input = new Input({ source, formats: ALL_FORMATS });
    try {
      if (!(await input.canRead())) throw new Error('unreadable');
      const video = await input.getPrimaryVideoTrack();
      const audio = await input.getPrimaryAudioTrack();
      if (!video && !audio) throw new Error('no tracks');
      if (video && !(await video.canDecode())) throw new Error('video codec');
      if (audio && !(await audio.canDecode())) throw new Error('audio codec');
      const ref = item.ref;
      // Recorders and stream captures write files that do not start at zero: the first frame is where the media begins.
      const origin = video ? await video.getFirstTimestamp() : Math.max(0, await audio!.getFirstTimestamp());
      const end = video ? await video.computeDuration() : await input.computeDuration();
      item.origin = origin;
      ref.duration = Math.max(0, end - origin);
      ref.hasVideo = !!video;
      ref.hasAudio = !!audio;
      ref.kind = video ? 'video' : 'audio';
      if (video) {
        ref.width = await video.getDisplayWidth();
        ref.height = await video.getDisplayHeight();
        const rate = await video.computeFrameRateMetrics().catch(() => null);
        ref.fps = snapRate(rate?.bestGuessFrameRate || 30);
        item.vSink = framesFrom(new VideoSampleSink(video), origin);
      }
      if (audio) item.aSink = soundFrom(new AudioBufferSink(audio), origin);
      item.input = input;
      return true;
    } catch {
      input.dispose();
      return false;
    }
  }

  private shrink(source: ImageBitmap | HTMLCanvasElement): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_WIDTH;
    canvas.height = Math.max(1, Math.round((THUMB_WIDTH * source.height) / source.width));
    canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  private async makeThumb(item: MediaItem): Promise<void> {
    const track = await item.input?.getPrimaryVideoTrack();
    if (!track) return;
    try {
      const sink = new CanvasSink(track, { width: THUMB_WIDTH });
      const frame = await sink.getCanvas((item.origin ?? 0) + Math.min(1, item.ref.duration / 2));
      if (frame && !item.disposed) {
        item.thumb = this.shrink(frame.canvas as HTMLCanvasElement);
        this.emit();
      }
    } catch {
      /* a missing thumbnail is not worth an error */
    }
  }

  private async makePeaks(item: MediaItem): Promise<void> {
    if (!item.aSink) return;
    const peaks = new Float32Array(Math.ceil(item.ref.duration * PEAKS_PER_SEC) + 1);
    item.peaks = peaks;
    let lastYield = performance.now();
    try {
      for await (const { buffer, timestamp } of item.aSink.buffers()) {
        if (item.disposed) return;
        const perBucket = buffer.sampleRate / PEAKS_PER_SEC;
        const first = timestamp * buffer.sampleRate;
        for (let ch = 0; ch < Math.min(2, buffer.numberOfChannels); ch++) {
          const data = buffer.getChannelData(ch);
          for (let i = 0; i < data.length; i += 4) {
            const bucket = Math.floor((first + i) / perBucket);
            const v = Math.abs(data[i]);
            if (bucket >= 0 && bucket < peaks.length && v > peaks[bucket]) peaks[bucket] = v;
          }
        }
        if (performance.now() - lastYield > 60) {
          this.emitData();
          await new Promise((r) => setTimeout(r, 0));
          lastYield = performance.now();
        }
      }
    } catch {
      /* the input was closed while reading */
    }
    if (!item.disposed) this.emitData();
  }
}

export const media = new MediaLibrary();
