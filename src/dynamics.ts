import { PEAKS_PER_SEC, media } from './media';
import { Clip, Sequence, audioRange, dbToGain, envelope, sourceAt, stepOf, valueAt } from './model';

/** Steps per second at which the compressor follows the level. */
const RATE = 100;
const ATTACK = 0.01;
const RELEASE = 0.2;
/** Below this peak level a clip counts as silent for ducking. */
const SPEECH_FLOOR = 0.03;
/** Pauses shorter than this many seconds do not bring the music back. */
const HOLD = 0.5;

type Curve = (frame: number) => number;

/** Peak level of the clip's source under a timeline frame, 0 to 1, before the clip's own volume. */
function sourceLevel(clip: Clip, fps: number): Curve | null {
  const peaks = media.get(clip.media)?.peaks;
  if (!peaks || stepOf(clip) === 0) return null;
  return (frame) => {
    const p = (sourceAt(clip, frame) / fps) * PEAKS_PER_SEC;
    const q = (sourceAt(clip, frame + 1) / fps) * PEAKS_PER_SEC;
    const i0 = Math.max(0, Math.floor(Math.min(p, q)));
    const i1 = Math.min(peaks.length - 1, Math.max(i0, Math.ceil(Math.max(p, q)) - 1));
    let top = 0;
    for (let i = i0; i <= i1; i++) if (peaks[i] > top) top = peaks[i];
    return top;
  };
}

/**
 * The gain a compressor gives the clip over time. It works from the measured peaks of the file, not from the
 * samples as they play, so it is the same wherever playback or an export chunk starts.
 */
export function compressCurve(seq: Sequence, clip: Clip): Curve | null {
  if (!clip.comp) return null;
  const makeup = dbToGain(clip.compMakeup);
  const level = sourceLevel(clip, seq.fps);
  if (!level) return () => makeup;
  const [first, last] = audioRange(seq, clip);
  const count = Math.max(1, Math.ceil(((last - first) / seq.fps) * RATE));
  const gains = new Float32Array(count + 1);
  const slope = 1 - 1 / Math.max(1, clip.compRatio);
  const attack = 1 - Math.exp(-1 / (RATE * ATTACK));
  const release = 1 - Math.exp(-1 / (RATE * RELEASE));
  let cut = 0;
  for (let i = 0; i <= count; i++) {
    const frame = first + (i / RATE) * seq.fps;
    const loud = 20 * Math.log10(Math.max(1e-5, level(frame) * dbToGain(valueAt(clip, 'gain', frame - clip.start))));
    const want = Math.max(0, loud - clip.compThreshold) * slope;
    cut += (want - cut) * (want > cut ? attack : release);
    gains[i] = dbToGain(-cut) * makeup;
  }
  return (frame) => {
    const p = Math.min(count, Math.max(0, ((frame - first) / seq.fps) * RATE));
    const i = Math.floor(p);
    return gains[i] + (gains[Math.min(count, i + 1)] - gains[i]) * (p - i);
  };
}

/** The gain that turns the clip down while the clips on its ducking track are sounding. */
export function duckCurve(seq: Sequence, clip: Clip): Curve | null {
  if (!clip.duckTrack || clip.duckAmount <= 0) return null;
  const spans: [number, number][] = [];
  for (const voice of seq.clips) {
    if (voice.track !== clip.duckTrack || voice === clip || stepOf(voice) === 0) continue;
    const level = sourceLevel(voice, seq.fps);
    const volume = envelope(seq, voice);
    const [first, last] = audioRange(seq, voice);
    let open = -1;
    for (let f = first; f < last; f++) {
      const loud = (level ? level(f) : 1) * volume(f) > SPEECH_FLOOR;
      if (loud && open < 0) open = f;
      if (!loud && open >= 0) {
        spans.push([open, f]);
        open = -1;
      }
    }
    if (open >= 0) spans.push([open, last]);
  }
  if (!spans.length) return null;
  spans.sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const span of spans) {
    const prev = merged[merged.length - 1];
    if (prev && span[0] - prev[1] <= HOLD * seq.fps) prev[1] = Math.max(prev[1], span[1]);
    else merged.push([span[0], span[1]]);
  }
  const fade = Math.max(1, clip.duckFade);
  // The volume is already down when the speech starts and comes back after it ends.
  return (frame) => {
    let depth = 0;
    for (const [a, b] of merged) {
      const d = frame < a ? 1 - (a - frame) / fade : frame > b ? 1 - (frame - b) / fade : 1;
      if (d > depth) depth = d;
    }
    return dbToGain(-clip.duckAmount * depth);
  };
}

/** Files whose peaks these curves read; an export waits for them to be measured. */
export function measuredMedia(seq: Sequence): Promise<unknown> {
  const ducking = new Set(seq.clips.map((c) => c.duckTrack).filter(Boolean));
  const need = seq.clips.filter((c) => c.comp || ducking.has(c.track));
  return Promise.all(need.map((c) => media.get(c.media)?.measured));
}
