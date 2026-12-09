import type { VideoSample, VideoSampleSink } from 'mediabunny';
import { playClip } from './audio';
import { luts } from './luts';
import { media } from './media';
import { Clip, Sequence, audioRange, mediaFrames, seqEnd, sourceAt, stepOf, trackById, visibleClips } from './model';
import { Renderer, composite } from './render';
import { settings } from './settings';
import { store } from './store';

const EPS = 0.001;
const QUEUE_FRAMES = 4;
const AUDIO_LOOKAHEAD = 1.5;
/** Above this rate a running decode cannot keep up, so frames are fetched one by one. */
const MAX_STREAM_STEP = 4;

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

  private renderer: Renderer | null = null;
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
    luts.onChange(() => this.invalidate());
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
    this.renderer?.dispose();
    this.canvas = canvas;
    this.renderer = new Renderer(canvas);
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
    const forward = this.playing && this.rate > 0;
    const shown = new Set(visibleClips(seq, frame));
    const needed = new Set<string>();
    for (const clip of seq.clips) {
      const active = shown.has(clip);
      if (!active) {
        const track = trackById(seq, clip.track);
        const soon = forward && clip.start > frame && clip.start - frame <= seq.fps;
        if (!soon || track?.kind !== 'video' || track.muted) continue;
      }
      const item = media.get(clip.media);
      const sink = item?.vSink;
      if (!item || !sink) continue;
      needed.add(clip.id);
      let reader = this.readers.get(clip.id);
      if (!reader) {
        reader = new VideoReader(sink, () => this.invalidate());
        this.readers.set(clip.id, reader);
      }
      const step = stepOf(clip);
      const key = `${clip.media}:${clip.start}:${clip.offset}:${step}`;
      if (reader.key !== key) {
        reader.key = key;
        reader.stopStream();
      }
      const last = mediaFrames(item.ref, seq.fps) - 1;
      const sourceTime = (pos: number) => Math.min(Math.max(0, sourceAt(clip, pos)), last) / seq.fps;
      if (forward && step > 0 && step <= MAX_STREAM_STEP) {
        const time = sourceTime(active ? this.time * seq.fps : clip.start);
        if (!reader.streaming) reader.startStream(time);
        if (active) reader.advance(time);
      } else if (active) {
        if (reader.streaming) reader.stopStream();
        reader.seek(sourceTime(frame));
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
    if (!canvas || !this.renderer) return;
    const w = Math.max(2, Math.round(seq.width * settings.previewScale));
    const h = Math.max(2, Math.round(seq.height * settings.previewScale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    composite(this.renderer, w, h, seq, this.frame, (clip) => {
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
      if (audioRange(seq, clip)[1] / seq.fps <= this.time0) continue;
      void this.playClipAudio(audio, seq, clip, token);
    }
  }

  /** Schedules the audio of one clip a little ahead of the playhead until it ends. */
  private async playClipAudio(audio: AudioContext, seq: Sequence, clip: Clip, token: number): Promise<void> {
    const sink = media.get(clip.media)?.aSink;
    if (!sink) return;
    const alive = () => token === this.audioToken;
    const at = (timelineTime: number) => this.clock0 + (timelineTime - this.time0);
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const first = audioRange(seq, clip)[0] / seq.fps;
    while (alive() && at(first) - audio.currentTime > 2) await sleep(200);
    if (!alive()) return;
    try {
      await playClip({
        ctx: audio, seq, clip, sink, from: this.time0, to: Infinity, at, alive,
        pace: async (when) => {
          while (alive() && when - audio.currentTime > AUDIO_LOOKAHEAD) await sleep(100);
        },
        onNode: (node) => {
          this.audioNodes.add(node);
          node.onended = () => {
            node.disconnect();
            this.audioNodes.delete(node);
          };
        },
      });
    } catch {
      /* the input was closed */
    }
  }
}

export const player = new Player();
