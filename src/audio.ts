import type { SoundSource } from './media';
import { Clip, Sequence, audioRange, envelope, stepOf } from './model';
import { compressCurve, duckCurve } from './dynamics';
import { stretch } from './stretch';

const CURVE_RATE = 100;
const REVERSE_WINDOW = 1;
/** Seconds of source that are pitch-corrected in one piece. */
const STRETCH_SECONDS = 5;
const STRETCH_KEEP = 24;
export const EQ_LOW_HZ = 150;
export const EQ_HIGH_HZ = 6000;

export const hasEq = (c: Clip) => c.eqLow !== 0 || c.eqMid !== 0 || c.eqHigh !== 0;

export interface AudioJob {
  ctx: BaseAudioContext;
  seq: Sequence;
  clip: Clip;
  sink: SoundSource;
  /** Timeline window in seconds. */
  from: number;
  to: number;
  /** Timeline seconds per second of playback; negative plays backward. Normal speed when left out. */
  rate?: number;
  /** Context time of a timeline time. */
  at: (time: number) => number;
  alive: () => boolean;
  /** Awaited after each scheduled piece so a live player does not decode far ahead. */
  pace?: (when: number) => Promise<void>;
  onNode?: (node: AudioBufferSourceNode) => void;
  /** Extra gain by timeline frame, on top of the clip's own volume. */
  scale?: ((frame: number) => number) | null;
}

/** The source audio between two times as one buffer, silent where the file has nothing. */
async function collect(sink: SoundSource, lo: number, hi: number): Promise<AudioBuffer | null> {
  let out: AudioBuffer | null = null;
  for await (const { buffer, timestamp } of sink.buffers(lo, hi)) {
    out ??= new AudioBuffer({
      numberOfChannels: buffer.numberOfChannels, length: Math.max(1, Math.round((hi - lo) * buffer.sampleRate)), sampleRate: buffer.sampleRate,
    });
    const pos = Math.round((timestamp - lo) * buffer.sampleRate);
    const i0 = Math.max(0, -pos);
    const i1 = Math.min(buffer.length, out.length - pos);
    if (i1 <= i0) continue;
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      out.getChannelData(ch).set(buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1)).subarray(i0, i1), pos + i0);
    }
  }
  return out;
}

/** A stretch of a buffer, turned back to front. */
function reversedPart(buffer: AudioBuffer, offset: number, length: number): AudioBuffer {
  const i0 = Math.max(0, Math.min(buffer.length - 1, Math.round(offset * buffer.sampleRate)));
  const n = Math.max(1, Math.min(buffer.length - i0, Math.round(length * buffer.sampleRate)));
  const out = new AudioBuffer({ numberOfChannels: buffer.numberOfChannels, length: n, sampleRate: buffer.sampleRate });
  for (let ch = 0; ch < out.numberOfChannels; ch++) out.getChannelData(ch).set(buffer.getChannelData(ch).slice(i0, i0 + n).reverse());
  return out;
}

const stretched = new Map<string, Promise<AudioBuffer | null>>();

/** One fixed piece of a source at a changed speed with its pitch kept. Pieces are remembered, newest last. */
function stretchedPiece(sink: SoundSource, mediaId: string, index: number, speed: number): Promise<AudioBuffer | null> {
  const key = `${mediaId}:${index}:${speed}`;
  let piece = stretched.get(key);
  stretched.delete(key);
  piece ??= (async () => {
    const source = await collect(sink, index * STRETCH_SECONDS, (index + 1) * STRETCH_SECONDS);
    if (!source) return null;
    const channels = Array.from({ length: source.numberOfChannels }, (_, ch) => source.getChannelData(ch));
    const data = await stretch(channels, source.sampleRate, speed);
    const out = new AudioBuffer({ numberOfChannels: data.length, length: data[0].length, sampleRate: source.sampleRate });
    data.forEach((d, ch) => out.getChannelData(ch).set(d));
    return out;
  })();
  stretched.set(key, piece);
  for (const old of stretched.keys()) {
    if (stretched.size <= STRETCH_KEEP) break;
    stretched.delete(old);
  }
  return piece;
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
  const shuttle = job.rate ?? 1;
  const [first, last] = audioRange(seq, clip);
  const a = Math.max(job.from, first / fps);
  const b = Math.min(job.to, last / fps);
  if (b <= a) return;

  // The volume curve runs in playback order: from b down to a when the timeline plays backward.
  const gain = ctx.createGain();
  const level = envelope(seq, clip);
  const squeeze = compressCurve(seq, clip);
  const duck = duckCurve(seq, clip);
  const points = Math.max(2, Math.ceil((b - a) * CURVE_RATE) + 1);
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const p = i / (points - 1);
    const frame = (shuttle > 0 ? a + (b - a) * p : b - (b - a) * p) * fps;
    curve[i] = level(frame) * (squeeze?.(frame) ?? 1) * (duck?.(frame) ?? 1) * (job.scale?.(frame) ?? 1);
  }
  gain.gain.setValueCurveAtTime(curve, Math.max(at(shuttle > 0 ? a : b), ctx.currentTime), (b - a) / Math.abs(shuttle));
  // Equaliser: a shelf for the lows, a band in the middle, a shelf for the highs.
  let out: AudioNode = gain;
  const bands: [BiquadFilterType, number, number][] = [['lowshelf', EQ_LOW_HZ, clip.eqLow], ['peaking', clip.eqMidFreq, clip.eqMid], ['highshelf', EQ_HIGH_HZ, clip.eqHigh]];
  for (const [type, frequency, db] of bands) {
    if (db === 0) continue;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.gain.value = db;
    filter.Q.value = 1;
    out.connect(filter);
    out = filter;
  }
  out.connect(ctx.destination);

  const speed = Math.abs(step);
  const keepPitch = clip.keepPitch && speed !== 1;
  // With the pitch kept, the speed change is already in the buffers and only the shuttle speed is left.
  const rate = (keepPitch ? 1 : speed) * Math.abs(shuttle);
  const ascending = step * shuttle > 0;
  const sourceTime = (t: number) => (clip.offset + (t * fps - clip.start) * step) / fps;
  const timelineTime = (s: number) => (clip.start + (s * fps - clip.offset) / step) / fps;
  const lo = Math.max(0, Math.min(sourceTime(a), sourceTime(b)));
  const hi = Math.max(sourceTime(a), sourceTime(b));

  /** Plays part of a buffer; `start` is the timeline time at which its first sample sounds. */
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

  if (keepPitch) {
    const firstPiece = Math.floor(lo / STRETCH_SECONDS);
    const lastPiece = Math.ceil(hi / STRETCH_SECONDS) - 1;
    for (let n = 0; n <= lastPiece - firstPiece && alive(); n++) {
      const index = ascending ? firstPiece + n : lastPiece - n;
      const buffer = await stretchedPiece(sink, clip.media, index, speed);
      if (!buffer || !alive()) continue;
      const s0 = Math.max(lo, index * STRETCH_SECONDS);
      const s1 = Math.min(hi, (index + 1) * STRETCH_SECONDS);
      const offset = (s0 - index * STRETCH_SECONDS) / speed;
      const length = (s1 - s0) / speed;
      if (length <= 0) continue;
      if (ascending) await emit(buffer, offset, length, timelineTime(s0));
      else await emit(reversedPart(buffer, offset, length), 0, length, timelineTime(s1));
    }
  } else if (ascending) {
    for await (const { buffer, timestamp } of sink.buffers(lo, hi)) {
      if (!alive()) break;
      const s0 = Math.max(timestamp, lo);
      const s1 = Math.min(timestamp + buffer.duration, hi);
      if (s1 > s0) await emit(buffer, s0 - timestamp, s1 - s0, timelineTime(s0));
    }
  } else {
    for (let top = hi; top > lo && alive(); top -= REVERSE_WINDOW) {
      const bottom = Math.max(lo, top - REVERSE_WINDOW);
      const buffer = await collect(sink, bottom, top);
      if (buffer && alive()) await emit(reversedPart(buffer, 0, buffer.duration), 0, buffer.duration, timelineTime(top));
    }
  }
}
