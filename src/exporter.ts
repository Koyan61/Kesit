import {
  AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, StreamTarget, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import type { VideoSample, VideoSampleSink } from 'mediabunny';
import { media } from './media';
import { Sequence, clipEnd, seqEnd, trackById } from './model';
import { downloadBlob, isTauri, openExportFile } from './platform';
import { Drawable, composite, dbToGain } from './player';

export type ExportCodec = 'avc' | 'hevc';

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
}

export interface ExportPreset {
  id: string;
  width: number;
  height: number;
  /** Megabits per second at up to 30 fps and above it. */
  mbps: [number, number];
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'youtube4k', width: 3840, height: 2160, mbps: [45, 68] },
  { id: 'youtube1080', width: 1920, height: 1080, mbps: [12, 18] },
  { id: 'steam', width: 1920, height: 1080, mbps: [20, 30] },
];

/** A sensible bitrate for a frame size that no preset covers. */
export function suggestMbps(width: number, height: number, fps: number): number {
  const base = (width * height) / (1920 * 1080) * 12;
  return Math.max(2, Math.round(base * (fps > 30 ? 1.5 : 1)));
}

export const canEncode = (codec: ExportCodec, width: number, height: number, bitrate: number) =>
  canEncodeVideo(codec, { width, height, bitrate });

const AUDIO_RATE = 48000;
// The Windows AAC encoder tops out at 192 kbit/s.
const AUDIO_BITRATE = 192_000;
const AUDIO_CHUNK = 10;
const EPS = 0.001;

/** Walks forward through the frames of one clip. */
class FrameCursor {
  cur: VideoSample | null = null;
  private peek: VideoSample | null = null;
  private iter: AsyncGenerator<VideoSample, void, unknown>;
  private done = false;

  constructor(sink: VideoSampleSink, startTime: number) {
    this.iter = sink.samples(Math.max(0, startTime));
  }

  async at(time: number): Promise<VideoSample | null> {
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
    await this.iter.return();
  }
}

async function renderAudio(seq: Sequence, from: number, to: number): Promise<AudioBuffer> {
  const length = Math.max(1, Math.round((to - from) * AUDIO_RATE));
  const ctx = new OfflineAudioContext(2, length, AUDIO_RATE);
  for (const clip of seq.clips) {
    const track = trackById(seq, clip.track);
    const sink = media.get(clip.media)?.aSink;
    if (!track || track.kind !== 'audio' || track.muted || !sink) continue;
    const clipStart = clip.start / seq.fps;
    const clipStop = clipEnd(clip) / seq.fps;
    if (clipStop <= from || clipStart >= to) continue;
    const offset = clip.offset / seq.fps;
    const gain = ctx.createGain();
    gain.gain.value = dbToGain(clip.gain);
    gain.connect(ctx.destination);
    const a = Math.max(from, clipStart);
    const b = Math.min(to, clipStop);
    for await (const { buffer, timestamp } of sink.buffers(a - clipStart + offset, b - clipStart + offset)) {
      const bufferStart = clipStart + (timestamp - offset);
      const start = Math.max(bufferStart, a);
      const stop = Math.min(bufferStart + buffer.duration, b);
      if (stop <= start) continue;
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(gain);
      node.start(start - from, start - bufferStart, stop - start);
    }
  }
  return await ctx.startRendering();
}

/** Renders the sequence to an MP4 file. Resolves to false when cancelled. */
export async function exportVideo(
  seq: Sequence,
  opts: ExportOptions,
  onProgress: (done: number) => void,
  cancelled: () => boolean,
): Promise<boolean> {
  const { fps } = seq;
  const to = Math.min(opts.to, seqEnd(seq));
  const total = to - opts.from;
  if (total <= 0) throw new Error('empty range');

  const file = isTauri ? await openExportFile(opts.path) : null;
  const target = file ? new StreamTarget(file.stream, { chunked: true, chunkSize: 4 * 1024 * 1024 }) : new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: file ? false : 'in-memory' }), target });

  const canvas = new OffscreenCanvas(opts.width, opts.height);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const videoSource = new CanvasSource(canvas, {
    codec: opts.codec,
    bitrate: opts.bitrate,
    keyFrameInterval: 2,
    latencyMode: 'quality',
    hardwareAcceleration: 'prefer-hardware',
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  const hasAudio = seq.clips.some((c) => trackById(seq, c.track)?.kind === 'audio');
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
        await output.cancel();
        await file?.abort();
        return false;
      }
      const drawables = new Map<string, Drawable>();
      for (const clip of seq.clips) {
        const track = trackById(seq, clip.track);
        if (!track || track.kind !== 'video' || track.muted) continue;
        const active = clip.start <= frame && frame < clipEnd(clip);
        if (!active) {
          if (clipEnd(clip) <= frame && cursors.has(clip.id)) {
            await cursors.get(clip.id)!.close();
            cursors.delete(clip.id);
          }
          continue;
        }
        const item = media.get(clip.media);
        if (item?.image) {
          drawables.set(clip.id, item.image);
        } else if (item?.vSink) {
          const time = (frame - clip.start + clip.offset) / fps;
          let cursor = cursors.get(clip.id);
          if (!cursor) cursors.set(clip.id, (cursor = new FrameCursor(item.vSink, time)));
          const sample = await cursor.at(time);
          if (sample) drawables.set(clip.id, sample);
        }
      }
      composite(ctx, opts.width, opts.height, seq, frame, (clip) => drawables.get(clip.id) ?? null);
      await videoSource.add((frame - opts.from) / fps, 1 / fps);

      const time = (frame + 1) / fps;
      while (audioSource && audioDone < endTime && (time >= audioDone + AUDIO_CHUNK || frame === to - 1)) {
        const chunkEnd = Math.min(audioDone + AUDIO_CHUNK, endTime);
        await audioSource.add(await renderAudio(seq, audioDone, chunkEnd));
        audioDone = chunkEnd;
      }
      onProgress((frame - opts.from + 1) / total);
    }
    await closeCursors();
    await output.finalize();
    if (file) await file.finish();
    else downloadBlob(new Blob([(target as BufferTarget).buffer!], { type: 'video/mp4' }), opts.path);
    return true;
  } catch (e) {
    await closeCursors();
    if (output.state === 'started') await output.cancel().catch(() => {});
    await file?.abort().catch(() => {});
    throw e;
  }
}
