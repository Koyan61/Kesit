import {
  AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, StreamTarget, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import type { VideoSample } from 'mediabunny';
import { hasEq, playClip } from './audio';
import { measuredMedia } from './dynamics';
import { luts } from './luts';
import { FrameSource, media } from './media';
import { Sequence, mediaFrames, seqEnd, soundingClips, sourceAt, stepOf, subtitles, visibleLeaves } from './model';
import { downloadBlob, ffmpegVersion, isTauri, openExportFile, writeText } from './platform';
import { formatSrt } from './srt';
import { Drawable, Renderer, composite } from './render';

export type ExportCodec = 'avc' | 'hevc';
export type SubtitleMode = 'burn' | 'file' | 'none';

export interface ExportOptions {
  path: string;
  width: number;
  height: number;
  /** Video bitrate in bits per second. */
  bitrate: number;
  codec: ExportCodec;
  /** Frame range [from, to). */
  from: number;
  to: number;
  /** Subtitles are drawn into the picture unless this says to write them to a file next to the video or to leave them out. */
  subtitles?: SubtitleMode;
}

export interface ExportPreset {
  id: string;
  width: number;
  height: number;
  /** Megabits per second at up to 30 fps and above it. */
  mbps: [number, number];
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'shorts4k', width: 2160, height: 3840, mbps: [45, 65] },
  { id: 'shorts1080', width: 1080, height: 1920, mbps: [15, 25] },
  { id: 'youtube4k', width: 3840, height: 2160, mbps: [45, 65] },
  { id: 'youtube1080', width: 1920, height: 1080, mbps: [12, 18] },
  { id: 'steam', width: 1920, height: 1080, mbps: [20, 30] },
];

/**
 * Hardware H.264 encoders can keep the bitrate in a field that starts again from zero at 2^26 bits a second, so a
 * request above that comes out as a fraction of it. Anything higher is left to the software encoder.
 */
const HARDWARE_LIMIT = 67_000_000;
const SUGGESTED_MAX_MBPS = 65;
/** Below this share of the requested bitrate an export is worth a second look. */
export const LOW_BITRATE_SHARE = 0.3;

const encoderFor = (bitrate: number) => (bitrate > HARDWARE_LIMIT ? 'prefer-software' : 'prefer-hardware');

/** A sensible bitrate for a frame size that no preset covers. */
export function suggestMbps(width: number, height: number, fps: number): number {
  const base = (width * height) / (1920 * 1080) * 12;
  return Math.min(SUGGESTED_MAX_MBPS, Math.max(2, Math.round(base * (fps > 30 ? 1.5 : 1))));
}

export type ExportRoute = 'direct' | 'ffmpeg';
export type ExportResult = 'done' | 'cancelled' | 'kept-h264';
export type ExportStage = 'render' | 'convert';

/**
 * How a codec can be made on this computer: by the web view's own encoder, or as H.264 that FFmpeg then turns
 * into H.265. Null when neither works.
 */
export async function exportRoute(codec: ExportCodec, width: number, height: number, bitrate: number): Promise<ExportRoute | null> {
  if (await canEncodeVideo(codec, { width, height, bitrate, ...(codec === 'avc' ? { hardwareAcceleration: encoderFor(bitrate) } : {}) })) return 'direct';
  const viaFfmpeg = codec === 'hevc' && isTauri && (await canEncodeVideo('avc', { width, height, bitrate, hardwareAcceleration: encoderFor(bitrate) })) && !!(await ffmpegVersion());
  return viaFfmpeg ? 'ffmpeg' : null;
}

const AUDIO_RATE = 48000;
// The Windows AAC encoder tops out at 192 kbit/s.
const AUDIO_BITRATE = 192_000;
const AUDIO_CHUNK = 10;
const EQ_LEAD = 0.25;
const EPS = 0.001;

/** Fetches the frames of one clip: a running decode when it plays forward, single lookups otherwise. */
class FrameCursor {
  cur: VideoSample | null = null;
  private peek: VideoSample | null = null;
  private iter: AsyncGenerator<VideoSample, void, unknown> | null;
  private done = false;
  private curTime = -1;

  constructor(private sink: FrameSource, startTime: number, forward: boolean) {
    this.iter = forward ? sink.samples(Math.max(0, startTime)) : null;
  }

  async at(time: number): Promise<VideoSample | null> {
    if (!this.iter) {
      if (time !== this.curTime) {
        const sample = await this.sink.getSample(time);
        if (sample) {
          this.cur?.close();
          this.cur = sample;
        }
        this.curTime = time;
      }
      return this.cur;
    }
    for (;;) {
      if (!this.peek && !this.done) {
        const next = await this.iter.next();
        if (next.done) this.done = true;
        else this.peek = next.value;
      }
      if (this.peek && (this.peek.timestamp <= time + EPS || !this.cur)) {
        this.cur?.close();
        this.cur = this.peek;
        this.peek = null;
        continue;
      }
      return this.cur;
    }
  }

  async close(): Promise<void> {
    this.cur?.close();
    this.peek?.close();
    await this.iter?.return();
  }
}

async function renderAudio(seq: Sequence, from: number, to: number): Promise<AudioBuffer> {
  // An equaliser needs a moment of sound before the chunk to settle, or each chunk would start with a click.
  const sounding = soundingClips(seq, seq.nests ?? {});
  const lead = sounding.some((s) => hasEq(s.clip)) ? Math.min(from, EQ_LEAD) : 0;
  const skip = Math.round(lead * AUDIO_RATE);
  const length = Math.max(1, Math.round((to - from) * AUDIO_RATE));
  const ctx = new OfflineAudioContext(2, length + skip, AUDIO_RATE);
  for (const { seq: timed, clip, scale } of sounding) {
    const sink = media.get(clip.media)?.aSink;
    if (sink) await playClip({ ctx, seq: timed, clip, sink, scale, from: from - lead, to, at: (time) => time - from + lead, alive: () => true });
  }
  const mixed = await ctx.startRendering();
  if (!skip) return mixed;
  const out = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: AUDIO_RATE });
  for (let ch = 0; ch < 2; ch++) out.getChannelData(ch).set(mixed.getChannelData(ch).subarray(skip, skip + length));
  return out;
}

/** Renders the sequence to an MP4 file. */
export async function exportVideo(
  seq: Sequence,
  opts: ExportOptions,
  onProgress: (done: number, stage: ExportStage) => void,
  cancelled: () => boolean,
  onBitrate?: (bitsPerSecond: number) => void,
): Promise<ExportResult> {
  const { fps } = seq;
  const subtitleMode = opts.subtitles ?? 'burn';
  if (subtitleMode !== 'burn') seq = { ...seq, tracks: seq.tracks.map((t) => (t.subs ? { ...t, muted: true } : t)) };
  const to = Math.min(opts.to, seqEnd(seq));
  const total = to - opts.from;
  if (total <= 0) throw new Error('empty range');

  const route = await exportRoute(opts.codec, opts.width, opts.height, opts.bitrate);
  if (!route) throw new Error('no encoder');
  // The H.264 that FFmpeg will re-encode gets up to twice the bitrate, to lose less, as far as the hardware can go.
  const firstPass = route === 'ffmpeg' ? Math.max(opts.bitrate, Math.min(opts.bitrate * 2, HARDWARE_LIMIT)) : opts.bitrate;

  const file = isTauri ? await openExportFile(opts.path) : null;
  const target = file ? new StreamTarget(file.stream, { chunked: true, chunkSize: 4 * 1024 * 1024 }) : new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: file ? false : 'in-memory' }), target });

  const nests = seq.nests ?? {};
  for (const s of [seq, ...Object.values(nests)]) {
    await Promise.all(s.clips.map((c) => luts.load(c.lut)));
    await measuredMedia(s);
  }
  const canvas = new OffscreenCanvas(opts.width, opts.height);
  const renderer = new Renderer(canvas, true);
  let videoBytes = 0;
  const codec = route === 'ffmpeg' ? 'avc' : opts.codec;
  const videoSource = new CanvasSource(canvas, {
    codec,
    bitrate: firstPass,
    keyFrameInterval: 2,
    latencyMode: 'quality',
    hardwareAcceleration: codec === 'avc' ? encoderFor(firstPass) : 'prefer-hardware',
    onEncodedPacket: (packet) => (videoBytes += packet.byteLength),
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  const hasAudio = soundingClips(seq, nests).length > 0;
  let audioSource: AudioBufferSource | null = null;
  if (hasAudio) {
    const aac = await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: AUDIO_RATE, bitrate: AUDIO_BITRATE });
    audioSource = new AudioBufferSource({ codec: aac ? 'aac' : 'opus', bitrate: AUDIO_BITRATE });
    output.addAudioTrack(audioSource);
  }

  const cursors = new Map<string, FrameCursor>();
  const closeCursors = async () => {
    for (const c of cursors.values()) await c.close().catch(() => {});
    cursors.clear();
  };

  try {
    await output.start();
    let audioDone = opts.from / fps;
    const endTime = to / fps;
    for (let frame = opts.from; frame < to; frame++) {
      if (cancelled()) {
        await closeCursors();
        renderer.dispose();
        await output.cancel();
        await file?.abort();
        return 'cancelled';
      }
      const drawables = new Map<string, Drawable>();
      const shown = visibleLeaves(seq, frame, nests);
      for (const [id, cursor] of cursors) {
        if (!shown.some((leaf) => leaf.key === id)) {
          await cursor.close();
          cursors.delete(id);
        }
      }
      for (const { key, clip, frame: at } of shown) {
        const item = media.get(clip.media);
        if (item?.image) {
          drawables.set(key, item.image);
        } else if (item?.vSink) {
          const last = mediaFrames(item.ref, fps) - 1;
          const time = Math.min(Math.max(0, sourceAt(clip, at)), last) / fps;
          let cursor = cursors.get(key);
          if (!cursor) cursors.set(key, (cursor = new FrameCursor(item.vSink, time, stepOf(clip) > 0)));
          const sample = await cursor.at(time);
          if (sample) drawables.set(key, sample);
        }
      }
      composite(renderer, opts.width, opts.height, seq, frame, (_clip, key) => drawables.get(key) ?? null);
      await videoSource.add((frame - opts.from) / fps, 1 / fps);

      const time = (frame + 1) / fps;
      while (audioSource && audioDone < endTime && (time >= audioDone + AUDIO_CHUNK || frame === to - 1)) {
        const chunkEnd = Math.min(audioDone + AUDIO_CHUNK, endTime);
        await audioSource.add(await renderAudio(seq, audioDone, chunkEnd));
        audioDone = chunkEnd;
      }
      onProgress((frame - opts.from + 1) / total, 'render');
    }
    await closeCursors();
    await output.finalize();
    renderer.dispose();
    onBitrate?.((videoBytes * 8 * fps) / total);
    if (subtitleMode === 'file') {
      // Times count from the first exported frame; subtitles outside the range are left out.
      const cues = subtitles(seq)
        .filter((s) => s.start < to && s.start + s.len > opts.from)
        .map((s) => ({ start: (Math.max(s.start, opts.from) - opts.from) / fps, end: (Math.min(s.start + s.len, to) - opts.from) / fps, text: s.text }));
      await writeText(opts.path.replace(/\.[^.\\/]+$/, '') + '.srt', formatSrt(cues));
    }
    if (file && route === 'ffmpeg') {
      const watch = setInterval(() => cancelled() && void file.abort(), 200);
      try {
        const encoder = await file.convert(opts.bitrate, total / fps, (p) => onProgress(p, 'convert'));
        return encoder ? 'done' : 'kept-h264';
      } finally {
        clearInterval(watch);
      }
    }
    if (file) await file.finish();
    else downloadBlob(new Blob([(target as BufferTarget).buffer!], { type: 'video/mp4' }), opts.path);
    return 'done';
  } catch (e) {
    await closeCursors();
    renderer.dispose();
    if (output.state === 'started') await output.cancel().catch(() => {});
    await file?.abort().catch(() => {});
    if (cancelled()) return 'cancelled';
    throw e;
  }
}
