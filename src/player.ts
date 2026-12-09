import type { VideoSample, VideoSampleSink } from 'mediabunny';
import { media } from './media';
import { Clip, Sequence, clipEnd, seqEnd, trackById } from './model';
import { settings } from './settings';
import { store } from './store';

export type Drawable = VideoSample | ImageBitmap;

const EPS = 0.001;
const QUEUE_FRAMES = 4;
const AUDIO_LOOKAHEAD = 1.5;

export const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));

/** Draws one frame of the sequence. Shared by the preview and the export. */
export function composite(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  seq: Sequence,
  frame: number,
  source: (clip: Clip) => Drawable | null,
): void {
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  const k = Math.min(width / seq.width, height / seq.height);
  const ox = (width - seq.width * k) / 2;
  const oy = (height - seq.height * k) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, seq.width * k, seq.height * k);
  ctx.clip();
  for (const track of seq.tracks) {
    if (track.kind !== 'video' || track.muted) continue;
    const clip = seq.clips.find((c) => c.track === track.id && c.start <= frame && frame < clipEnd(c));
    if (!clip) continue;
    const src = source(clip);
    if (!src) continue;
    const sw = 'displayWidth' in src ? src.displayWidth : src.width;
    const sh = 'displayHeight' in src ? src.displayHeight : src.height;
    const fit = Math.min(seq.width / sw, seq.height / sh) * (clip.scale / 100) * k;
    const dw = sw * fit;
    const dh = sh * fit;
    const dx = ox + (seq.width / 2 + clip.x) * k - dw / 2;
    const dy = oy + (seq.height / 2 + clip.y) * k - dh / 2;
    ctx.globalAlpha = Math.min(1, Math.max(0, clip.opacity / 100));
    if ('draw' in src) src.draw(ctx, dx, dy, dw, dh);
    else ctx.drawImage(src, dx, dy, dw, dh);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** Decodes the frames of one clip: a running stream while playing, single frames while paused. */
class VideoReader {
  cur: VideoSample | null = null;
  key = '';
  private queue: VideoSample[] = [];
  private token = 0;
  private streamOn = false;
  private wake: (() => void) | null = null;
  private seekWant: number | null = null;
  private seekBusy = false;
  private dead = false;

  constructor(private sink: VideoSampleSink, private onFrame: () => void) {}

  get streaming(): boolean {
    return this.streamOn;
  }

  startStream(time: number): void {
    this.stopStream();
    this.streamOn = true;
    void this.pump(++this.token, Math.max(0, time));
  }

  private async pump(token: number, time: number): Promise<void> {
    try {
      for await (const sample of this.sink.samples(time)) {
        if (token !== this.token) {
          sample.close();
          break;
        }
        this.queue.push(sample);
        this.onFrame();
        while (token === this.token && this.queue.length >= QUEUE_FRAMES) {
          await new Promise<void>((r) => (this.wake = r));
        }
        if (token !== this.token) break;
      }
    } catch {
      /* the input was closed */
    }
  }

  stopStream(): void {
    this.token++;
    this.streamOn = false;
    for (const s of this.queue) s.close();
    this.queue = [];
    this.wake?.();
  }

  /** Shows the newest queued frame that is due at the given source time. */
  advance(time: number): void {
    let moved = false;
    while (this.queue.length && this.queue[0].timestamp <= time + EPS) {
      this.cur?.close();
      this.cur = this.queue.shift()!;
      moved = true;
    }
    if (moved) this.wake?.();
  }

  private covers(time: number): boolean {
    const c = this.cur;
    return !!c && c.timestamp <= time + EPS && time < c.timestamp + (c.duration || 1 / 120) - EPS;
  }

  /** Fetches the exact frame for a source time; only the latest request is kept. */
  seek(time: number): void {
    if (this.covers(time)) return;
    this.seekWant = time;
    if (!this.seekBusy) void this.runSeek();
  }

  private async runSeek(): Promise<void> {
    this.seekBusy = true;
    while (this.seekWant !== null && !this.dead) {
      const time = this.seekWant;
      this.seekWant = null;
      try {
        const sample = await this.sink.getSample(time);
        if (!sample) continue;
        if (this.dead || this.streamOn) {
          sample.close();
        } else {
          this.cur?.close();
          this.cur = sample;
          this.onFrame();
        }
      } catch {
        /* the input was closed */
      }
    }
    this.seekBusy = false;
  }

  dispose(): void {
    this.dead = true;
    this.stopStream();
    this.cur?.close();
    this.cur = null;
  }
}

class Player {
  /** Playhead position in seconds. */
  time = 0;
  playing = false;
  rate = 1;
  canvas: HTMLCanvasElement | null = null;

  private ctx: CanvasRenderingContext2D | null = null;
  private readers = new Map<string, VideoReader>();
  private listeners = new Set<() => void>();
  private rafId = 0;
  private audio: AudioContext | null = null;
  private audioToken = 0;
  private audioNodes = new Set<AudioBufferSourceNode>();
  private clock: () => number = () => performance.now() / 1000;
  private clock0 = 0;
  private time0 = 0;

  constructor() {
    store.on('change', () => this.onEdit());
    store.on('project', () => {
      this.pause();
      this.time = 0;
      this.dropReaders();
    });
    media.onChange(() => this.invalidate());
  }

  get fps(): number {
    return store.seq.fps;
  }

  get frame(): number {
    return Math.floor(this.time * this.fps + 1e-6);
  }

  onTime(fn: () => void): void {
    this.listeners.add(fn);
  }

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.invalidate();
  }

  invalidate(): void {
    if (!this.rafId) this.rafId = requestAnimationFrame(() => this.tick());
  }

  seek(frame: number): void {
    const max = Math.max(seqEnd(store.seq), 0);
    this.time = Math.min(Math.max(0, Math.round(frame)), max) / this.fps;
    if (this.playing) this.restart();
    this.listeners.forEach((fn) => fn());
    this.invalidate();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play(1);
  }

  play(rate: number): void {
    if (rate > 0 && this.frame >= seqEnd(store.seq)) this.time = 0;
    this.rate = rate;
    this.playing = true;
    this.restart();
    this.listeners.forEach((fn) => fn());
    this.invalidate();
  }

  /** L and J: start at normal speed, then double on each press. */
  shuttle(direction: 1 | -1): void {
    const same = this.playing && Math.sign(this.rate) === direction;
    this.play(same ? direction * Math.min(Math.abs(this.rate) * 2, 8) : direction);
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.stopAudio();
    this.time = this.frame / this.fps;
    for (const r of this.readers.values()) r.stopStream();
    this.listeners.forEach((fn) => fn());
    this.invalidate();
  }

  private restart(): void {
    this.stopAudio();
    for (const r of this.readers.values()) r.stopStream();
    const audio = this.rate === 1 ? this.audioContext() : null;
    const running = !!audio && audio.state === 'running';
    if (running) {
      this.clock = () => audio.currentTime;
      this.clock0 = audio.currentTime + 0.06;
    } else {
      this.clock = () => performance.now() / 1000;
      this.clock0 = this.clock();
    }
    this.time0 = this.time;
    if (running) {
      this.startAudio(audio);
    } else if (audio) {
      // The audio device is still waking up: switch to it as soon as it runs.
      void audio.resume().then(() => {
        if (this.playing && this.rate === 1 && audio.state === 'running') {
          this.time = this.now();
          this.restart();
        }
      });
    }
  }

  private onEdit(): void {
    if (this.playing) {
      this.time = this.now();
      this.restart();
    }
    this.invalidate();
  }

  private now(): number {
    return Math.max(0, this.time0 + (this.clock() - this.clock0) * this.rate);
  }

  private tick(): void {
    this.rafId = 0;
    const seq = store.seq;
    if (this.playing) {
      const end = seqEnd(seq) / seq.fps;
      const t = this.now();
      if (this.rate > 0 && t >= end) {
        this.time = end;
        this.pause();
      } else if (this.rate < 0 && t <= 0) {
        this.time = 0;
        this.pause();
      } else {
        this.time = t;
      }
      this.listeners.forEach((fn) => fn());
    }
    this.syncReaders(seq);
    this.draw(seq);
    if (this.playing) this.invalidate();
  }

  private syncReaders(seq: Sequence): void {
    const frame = this.frame;
    const streaming = this.playing && this.rate > 0;
    const needed = new Set<string>();
    for (const clip of seq.clips) {
      const track = trackById(seq, clip.track);
      if (!track || track.kind !== 'video' || track.muted) continue;
      const active = clip.start <= frame && frame < clipEnd(clip);
      const soon = streaming && clip.start > frame && clip.start - frame <= seq.fps;
      if (!active && !soon) continue;
      const sink = media.get(clip.media)?.vSink;
      if (!sink) continue;
      needed.add(clip.id);
      let reader = this.readers.get(clip.id);
      if (!reader) {
        reader = new VideoReader(sink, () => this.invalidate());
        this.readers.set(clip.id, reader);
      }
      const key = `${clip.media}:${clip.start}:${clip.offset}`;
      if (reader.key !== key) {
        reader.key = key;
        reader.stopStream();
      }
      if (streaming) {
        const pos = Math.max(this.time * seq.fps, clip.start);
        const srcTime = (pos - clip.start + clip.offset) / seq.fps;
        if (!reader.streaming) reader.startStream(srcTime);
        if (active) reader.advance(srcTime);
      } else if (active) {
        if (reader.streaming) reader.stopStream();
        reader.seek((frame - clip.start + clip.offset) / seq.fps);
      }
    }
    for (const [id, reader] of this.readers) {
      if (!needed.has(id)) {
        reader.dispose();
        this.readers.delete(id);
      }
    }
  }

  private dropReaders(): void {
    for (const r of this.readers.values()) r.dispose();
    this.readers.clear();
  }

  private draw(seq: Sequence): void {
    const canvas = this.canvas;
    if (!canvas || !this.ctx) return;
    const w = Math.max(2, Math.round(seq.width * settings.previewScale));
    const h = Math.max(2, Math.round(seq.height * settings.previewScale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    composite(this.ctx, w, h, seq, this.frame, (clip) => {
      const item = media.get(clip.media);
      return item?.image ?? this.readers.get(clip.id)?.cur ?? null;
    });
  }

  private audioContext(): AudioContext | null {
    try {
      this.audio ??= new AudioContext({ latencyHint: 'interactive' });
      if (this.audio.state === 'suspended') void this.audio.resume();
      return this.audio;
    } catch {
      return null;
    }
  }

  private stopAudio(): void {
    this.audioToken++;
    for (const node of this.audioNodes) {
      try {
        node.stop();
      } catch {
        /* already stopped */
      }
      node.disconnect();
    }
    this.audioNodes.clear();
  }

  private startAudio(audio: AudioContext): void {
    const token = ++this.audioToken;
    const seq = store.seq;
    for (const clip of seq.clips) {
      const track = trackById(seq, clip.track);
      if (!track || track.kind !== 'audio' || track.muted) continue;
      if (clipEnd(clip) / seq.fps <= this.time0) continue;
      void this.playClipAudio(audio, clip, seq.fps, token);
    }
  }

  /** Schedules the audio of one clip a little ahead of the playhead until it ends. */
  private async playClipAudio(audio: AudioContext, clip: Clip, fps: number, token: number): Promise<void> {
    const sink = media.get(clip.media)?.aSink;
    if (!sink) return;
    const alive = () => token === this.audioToken;
    const ctxAt = (timelineTime: number) => this.clock0 + (timelineTime - this.time0);
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const clipStart = clip.start / fps;
    const clipStop = clipEnd(clip) / fps;
    const offset = clip.offset / fps;

    while (alive() && ctxAt(clipStart) - audio.currentTime > 2) await sleep(200);
    if (!alive()) return;

    const gain = audio.createGain();
    gain.gain.value = dbToGain(clip.gain);
    gain.connect(audio.destination);
    const from = Math.max(this.time0, clipStart) - clipStart + offset;
    const until = clipStop - clipStart + offset;
    try {
      for await (const { buffer, timestamp } of sink.buffers(from, until)) {
        if (!alive()) break;
        const bufferStart = clipStart + (timestamp - offset);
        let when = ctxAt(bufferStart);
        let skip = 0;
        const earliest = Math.max(ctxAt(Math.max(clipStart, this.time0)), audio.currentTime);
        if (when < earliest) {
          skip = earliest - when;
          when = earliest;
        }
        const stopAt = ctxAt(clipStop);
        const length = Math.min(buffer.duration - skip, stopAt - when);
        if (length > 0) {
          const node = audio.createBufferSource();
          node.buffer = buffer;
          node.connect(gain);
          node.start(when, skip, length);
          this.audioNodes.add(node);
          node.onended = () => {
            node.disconnect();
            this.audioNodes.delete(node);
          };
        }
        while (alive() && when - audio.currentTime > AUDIO_LOOKAHEAD) await sleep(100);
      }
    } catch {
      /* the input was closed */
    }
  }
}

export const player = new Player();
