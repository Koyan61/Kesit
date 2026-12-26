import { VideoSample } from 'mediabunny';
import { playClip } from './audio';
import { luts } from './luts';
import { FrameSource, media } from './media';
import { Clip, Sequence, audioRange, isOff, mediaFrames, seqEnd, sourceAt, stepOf, trackById, soundingClips, visibleLeaves } from './model';
import { Renderer, composite } from './render';
import { scopes } from './scopes';
import { settings } from './settings';
import { store } from './store';

const EPS = 0.001;
const QUEUE_FRAMES = 4;
const AUDIO_LOOKAHEAD = 1.5;
/** Above this rate a running decode cannot keep up, so frames are fetched one by one. */
const MAX_STREAM_STEP = 4;
const MAX_FRAME = 10_000_000;
/** Frames decoded in one pass, and kept at most, while the source runs backward. */
const BACK_FRAMES = 12;
/** Width at most of the frames kept for backward playback. */
const BACK_WIDTH = 1280;

/**
 * A copy of a decoded frame that does not hold on to the decoder's own picture: a hardware decoder has only a
 * few of those and stops when they are all in use.
 */
async function detached(sample: VideoSample): Promise<VideoSample> {
  const frame = sample.toVideoFrame();
  const k = Math.min(1, BACK_WIDTH / frame.displayWidth);
  try {
    const bitmap = await createImageBitmap(frame, {
      resizeWidth: Math.max(2, Math.round(frame.displayWidth * k)), resizeHeight: Math.max(2, Math.round(frame.displayHeight * k)),
    });
    return new VideoSample(bitmap, { timestamp: sample.timestamp, duration: sample.duration, rotation: sample.rotation, flip: sample.flip });
  } finally {
    frame.close();
    sample.close();
  }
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
  /** Frames waiting to be shown while the source runs backward, earliest first. */
  private back: VideoSample[] = [];
  private backFrom = -1;
  private backBusy = false;
  private backToken = 0;
  private backTime = -1;
  /** Seconds the last backward pass took to decode. */
  private backLead = 0;

  constructor(private sink: FrameSource, private onFrame: () => void) {}

  get streaming(): boolean {
    return this.streamOn;
  }

  startStream(time: number): void {
    this.dropBack();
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
    this.dropBack();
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

  /**
   * Shows the frame for a source time that keeps moving backward, at `speed` source seconds a second. A decoder
   * only runs forward, so a short stretch before the playhead is decoded in one pass and then shown last frame
   * first. Each pass starts where the playhead will be by the time it is done, so slow footage skips pictures
   * instead of falling behind.
   */
  backward(time: number, span: number, speed: number): void {
    if (time > this.backTime + EPS) this.dropBack();
    this.backTime = time;
    while (this.back.length && (!this.cur || this.cur.timestamp > time + EPS)) {
      this.cur?.close();
      this.cur = this.back.pop()!;
    }
    if (!this.backBusy && this.back.length < BACK_FRAMES / 3 && this.backFrom !== 0) void this.fillBack(this.backToken, span, speed);
  }

  private async fillBack(token: number, span: number, speed: number): Promise<void> {
    this.backBusy = true;
    const ahead = this.backTime - this.backLead * speed;
    const top = this.backFrom < 0 ? this.backTime + EPS : Math.max(0, Math.min(this.backFrom, ahead));
    const lo = Math.max(0, top - span);
    const started = performance.now();
    const got: VideoSample[] = [];
    try {
      for await (const sample of this.sink.samples(lo, top)) {
        const last = got[got.length - 1];
        const stop = token !== this.backToken || sample.timestamp >= top;
        // Past the stretch, or closer to the last kept frame than the screen can show: not needed.
        if (stop || (last && sample.timestamp - last.timestamp < span / BACK_FRAMES - EPS)) {
          sample.close();
          if (stop) break;
          continue;
        }
        got.push(await detached(sample));
      }
    } catch {
      /* the input was closed */
    }
    this.backBusy = false;
    if (token !== this.backToken || this.dead) {
      for (const sample of got) sample.close();
      return;
    }
    this.backLead = (performance.now() - started) / 1000;
    this.back.unshift(...got);
    this.backFrom = lo;
    this.onFrame();
  }

  private dropBack(): void {
    this.backToken++;
    for (const sample of this.back) sample.close();
    this.back = [];
    this.backFrom = -1;
    this.backTime = -1;
  }

  dispose(): void {
    this.dead = true;
    this.dropBack();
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

  /** Moves the playhead. It may sit past the last clip, where the picture is empty. */
  seek(frame: number): void {
    this.time = Math.min(Math.max(0, Math.round(frame)), MAX_FRAME) / this.fps;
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
    const audio = this.audioContext();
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
        if (this.playing && audio.state === 'running') {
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
    const seq = store.view;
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
    // Every clip with a picture of its own, also inside nested sequences, with the frame of its own sequence.
    const wanted = visibleLeaves(seq, frame, store.nests).map((leaf) => ({ ...leaf, active: true }));
    const shown = new Set(wanted.map((w) => w.key));
    if (forward) {
      for (const clip of seq.clips) {
        const track = trackById(seq, clip.track);
        const soon = clip.start > frame && clip.start - frame <= seq.fps;
        if (soon && !shown.has(clip.id) && track?.kind === 'video' && !isOff(seq, track)) wanted.push({ key: clip.id, clip, frame, active: false });
      }
    }
    const fraction = this.time * seq.fps - frame;
    const needed = new Set<string>();
    for (const { key: id, clip, frame: at, active } of wanted) {
      const item = media.get(clip.media);
      const sink = item?.vSink;
      if (!item || !sink) continue;
      needed.add(id);
      let reader = this.readers.get(id);
      if (!reader) {
        reader = new VideoReader(sink, () => this.invalidate());
        this.readers.set(id, reader);
      }
      const step = stepOf(clip);
      const key = `${clip.media}:${clip.start}:${clip.offset}:${step}`;
      if (reader.key !== key) {
        reader.key = key;
        reader.stopStream();
      }
      const last = mediaFrames(item.ref, seq.fps) - 1;
      const sourceTime = (pos: number) => Math.min(Math.max(0, sourceAt(clip, pos)), last) / seq.fps;
      // Source seconds per second of playback: the clip's own speed times the shuttle speed.
      const motion = this.playing ? step * this.rate : 0;
      if (motion > 0 && motion <= MAX_STREAM_STEP && (forward || active)) {
        const time = sourceTime(active ? at + fraction : clip.start);
        if (!reader.streaming) reader.startStream(time);
        if (active) reader.advance(time);
      } else if (motion < 0 && active) {
        if (reader.streaming) reader.stopStream();
        reader.backward(sourceTime(at + fraction), (BACK_FRAMES / seq.fps) * -motion, -motion);
      } else if (active) {
        if (reader.streaming) reader.stopStream();
        reader.seek(sourceTime(at));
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
    composite(this.renderer, w, h, seq, this.frame, (clip, key) => {
      const item = media.get(clip.media);
      return item?.image ?? this.readers.get(key)?.cur ?? null;
    });
    scopes.read(canvas);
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
    for (const { seq, clip, scale } of soundingClips(store.seq, store.nests)) {
      const [first, last] = audioRange(seq, clip);
      if (this.rate > 0 ? last / seq.fps <= this.time0 : first / seq.fps >= this.time0) continue;
      void this.playClipAudio(audio, seq, clip, token, scale);
    }
  }

  /** Schedules the audio of one clip a little ahead of the playhead until it ends. */
  private async playClipAudio(audio: AudioContext, seq: Sequence, clip: Clip, token: number, scale: ((frame: number) => number) | null): Promise<void> {
    const sink = media.get(clip.media)?.aSink;
    if (!sink) return;
    const alive = () => token === this.audioToken;
    const rate = this.rate;
    const at = (timelineTime: number) => this.clock0 + (timelineTime - this.time0) / rate;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const range = audioRange(seq, clip);
    const first = range[rate > 0 ? 0 : 1] / seq.fps;
    while (alive() && at(first) - audio.currentTime > 2) await sleep(200);
    if (!alive()) return;
    try {
      await playClip({
        ctx: audio, seq, clip, sink, rate, at, alive, scale,
        from: rate > 0 ? this.time0 : 0, to: rate > 0 ? Infinity : this.time0,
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
