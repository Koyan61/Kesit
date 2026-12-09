import type { AudioBufferSink } from 'mediabunny';
import { Clip, Sequence, audioRange, envelope, stepOf } from './model';

const CURVE_RATE = 100;
const REVERSE_WINDOW = 1;

export interface AudioJob {
  ctx: BaseAudioContext;
  seq: Sequence;
  clip: Clip;
  sink: AudioBufferSink;
  /** Timeline window in seconds. */
  from: number;
  to: number;
  /** Context time of a timeline time. */
  at: (time: number) => number;
  alive: () => boolean;
  /** Awaited after each scheduled piece so a live player does not decode far ahead. */
  pace?: (when: number) => Promise<void>;
  onNode?: (node: AudioBufferSourceNode) => void;
}

/** One second of source audio, turned back to front. */
async function reversed(ctx: BaseAudioContext, sink: AudioBufferSink, lo: number, hi: number): Promise<AudioBuffer | null> {
  let out: AudioBuffer | null = null;
  for await (const { buffer, timestamp } of sink.buffers(lo, hi)) {
    out ??= ctx.createBuffer(buffer.numberOfChannels, Math.max(1, Math.round((hi - lo) * buffer.sampleRate)), buffer.sampleRate);
    const pos = Math.round((timestamp - lo) * buffer.sampleRate);
    const i0 = Math.max(0, -pos);
    const i1 = Math.min(buffer.length, out.length - pos);
    if (i1 <= i0) continue;
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      out.getChannelData(ch).set(buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1)).subarray(i0, i1), pos + i0);
    }
  }
  if (out) for (let ch = 0; ch < out.numberOfChannels; ch++) out.getChannelData(ch).reverse();
  return out;
}

/**
 * Schedules the sound of one clip on an audio context. The preview and the export both go through here,
 * so volume keys, fades, crossfades, speed and reverse sound the same in both.
 */
export async function playClip(job: AudioJob): Promise<void> {
  const { ctx, seq, clip, sink, at, alive } = job;
  const { fps } = seq;
  const step = stepOf(clip);
  if (step === 0) return;
  const [first, last] = audioRange(seq, clip);
  const a = Math.max(job.from, first / fps);
  const b = Math.min(job.to, last / fps);
  if (b <= a) return;

  const gain = ctx.createGain();
  const level = envelope(seq, clip);
  const points = Math.max(2, Math.ceil((b - a) * CURVE_RATE) + 1);
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) curve[i] = level((a + ((b - a) * i) / (points - 1)) * fps);
  gain.gain.setValueCurveAtTime(curve, Math.max(at(a), ctx.currentTime), b - a);
  gain.connect(ctx.destination);

  const rate = Math.abs(step);
  const sourceTime = (t: number) => (clip.offset + (t * fps - clip.start) * step) / fps;
  const timelineTime = (s: number) => (clip.start + (s * fps - clip.offset) / step) / fps;

  const emit = async (buffer: AudioBuffer, offset: number, length: number, start: number) => {
    let when = at(start);
    const late = ctx.currentTime - when;
    if (late > 0) {
      offset += late * rate;
      length -= late * rate;
      when = ctx.currentTime;
    }
    if (length > 0) {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.playbackRate.value = rate;
      node.connect(gain);
      node.start(when, offset, length);
      job.onNode?.(node);
    }
    await job.pace?.(when);
  };

  if (step > 0) {
    const lo = Math.max(0, sourceTime(a));
    const hi = sourceTime(b);
    for await (const { buffer, timestamp } of sink.buffers(lo, hi)) {
      if (!alive()) break;
      const s0 = Math.max(timestamp, lo);
      const s1 = Math.min(timestamp + buffer.duration, hi);
      if (s1 > s0) await emit(buffer, s0 - timestamp, s1 - s0, timelineTime(s0));
    }
  } else {
    const bottom = Math.max(0, sourceTime(b));
    for (let hi = sourceTime(a); hi > bottom && alive(); hi -= REVERSE_WINDOW) {
      const lo = Math.max(bottom, hi - REVERSE_WINDOW);
      const buffer = await reversed(ctx, sink, lo, hi);
      if (buffer && alive()) await emit(buffer, 0, buffer.duration, timelineTime(hi));
    }
  }
}
