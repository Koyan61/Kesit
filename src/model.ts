export type TrackKind = 'video' | 'audio';
export type MediaKind = 'video' | 'audio' | 'image';

export interface Track {
  id: string;
  kind: TrackKind;
  /** Audio tracks are silenced, video tracks are hidden. */
  muted: boolean;
  /** A video track that holds subtitles. It stays above the other video tracks. */
  subs?: boolean;
  /** Shown instead of V1, A1 and so on. */
  name?: string;
  /** Nothing on the track can be picked or changed, and edits on other tracks leave it alone. */
  locked?: boolean;
  /** While a track is solo, the other tracks of its kind are off. */
  solo?: boolean;
  /** Drawn as a thin row. */
  collapsed?: boolean;
}

export type Ease = 'linear' | 'ease' | 'hold';
export type KeyProp = 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'gain';
export type TransitionKind = 'dissolve' | 'dip' | 'crossfade';
export type Align = 'left' | 'center' | 'right';
export const BLEND_MODES = ['normal', 'darken', 'multiply', 'lighten', 'screen', 'add', 'overlay', 'softLight', 'hardLight', 'difference'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
export type MaskShape = 'none' | 'rect' | 'ellipse';
export type CurveChannel = 'm' | 'r' | 'g' | 'b';
/** Points of a tone curve, both axes from 0 to 1, in order of x. */
export type CurvePoints = [number, number][];
export type Curves = Record<CurveChannel, CurvePoints>;
export type Wheel = 'lift' | 'gamma' | 'gain';

export interface Key {
  /** Frames from the start of the clip; may lie outside the clip after a trim or split. */
  f: number;
  v: number;
  /** How the value moves from this key to the next one. */
  ease: Ease;
}

export interface Transition {
  kind: TransitionKind;
  len: number;
}

export interface Title {
  text: string;
  font: string;
  /** Sizes are in sequence pixels. */
  size: number;
  color: string;
  align: Align;
  outline: number;
  outlineColor: string;
  shadow: number;
  shadowColor: string;
  /** Breaks lines that are wider than the frame. */
  wrap?: boolean;
}

/** All times are in frames at the sequence frame rate. */
export interface Clip {
  id: string;
  track: string;
  /** Media id; empty for a title. */
  media: string;
  start: number;
  len: number;
  /** Source frame shown on the first frame of the clip. */
  offset: number;
  link: string | null;
  /** Clips with the same group are picked, moved and deleted together. */
  group?: string | null;
  scale: number;
  x: number;
  y: number;
  /** Degrees, clockwise. */
  rotation: number;
  opacity: number;
  /** How the picture is combined with the tracks below it. */
  blend: BlendMode;
  /** Makes one colour of the picture see-through. Tolerance, softness and spill are in percent. */
  key: boolean;
  keyColor: string;
  keyTolerance: number;
  keySoftness: number;
  keySpill: number;
  /** Shows the picture only inside a shape. Centre and size are in percent of the picture. */
  mask: MaskShape;
  maskX: number;
  maskY: number;
  maskW: number;
  maskH: number;
  /** Width of the soft edge in sequence pixels at 100% scale. */
  maskFeather: number;
  maskInvert: boolean;
  /** Volume in dB. */
  gain: number;
  /** Playback rate in percent. */
  speed: number;
  reverse: boolean;
  /** Holds the frame at `offset` for the whole clip. */
  freeze: boolean;
  /** Keeps the pitch of the sound when the speed is not 100%. */
  keepPitch: boolean;
  fadeIn: number;
  fadeOut: number;
  /** Equaliser: gain in dB for the lows, a band around `eqMidFreq` Hz, and the highs. */
  eqLow: number;
  eqMid: number;
  eqMidFreq: number;
  eqHigh: number;
  /** Compressor: turns down what is louder than the threshold (dB) by the ratio, then adds the make-up gain (dB). */
  comp: boolean;
  compThreshold: number;
  compRatio: number;
  compMakeup: number;
  /** Ducking: while the clips on this track sound, this clip is turned down by `duckAmount` dB. */
  duckTrack: string;
  duckAmount: number;
  /** Frames the volume takes to go down and to come back. */
  duckFade: number;
  transIn: Transition | null;
  transOut: Transition | null;
  /** Stops. */
  exposure: number;
  contrast: number;
  saturation: number;
  temperature: number;
  /** Green to magenta, -100 to 100. */
  tint: number;
  /** Tone ranges, -100 to 100. */
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  vibrance: number;
  /** Degrees. */
  hue: number;
  sharpen: number;
  /** Colour wheels: the direction of the tint in degrees (red at 0), its strength and a level, each in percent. */
  liftHue: number;
  liftAmount: number;
  liftLevel: number;
  gammaHue: number;
  gammaAmount: number;
  gammaLevel: number;
  gainHue: number;
  gainAmount: number;
  gainLevel: number;
  curves: Curves | null;
  /** Changes one colour range only. Range and softness are degrees of hue. */
  pick: boolean;
  pickColor: string;
  pickRange: number;
  pickSoft: number;
  pickHue: number;
  pickSat: number;
  pickLight: number;
  /** Negative darkens the corners, positive lightens them. */
  vigAmount: number;
  vigSize: number;
  vigFeather: number;
  /** Path of a .cube file, or empty. */
  lut: string;
  /** How much of the LUT is mixed in, in percent. */
  lutMix: number;
  /** Crop in percent of the source. */
  cropL: number;
  cropT: number;
  cropR: number;
  cropB: number;
  /** Blur sigma in sequence pixels at 100% scale. */
  blur: number;
  keys: Partial<Record<KeyProp, Key[]>>;
  title: Title | null;
  /** An adjustment layer: it has no picture of its own, its colour, LUT and blur change what is under it. */
  adjust: boolean;
  /** Id of the nested sequence this clip shows, or empty. */
  nest: string;
}

export interface MediaRef {
  id: string;
  name: string;
  path: string;
  kind: MediaKind;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasVideo: boolean;
  hasAudio: boolean;
  /** Set when the entry is a numbered image sequence. */
  sequenceFps?: number;
}

export const MARKER_COLOURS = {
  green: '#4caf50', red: '#e5484d', purple: '#a06cd5', orange: '#f08c2e', yellow: '#e6c229', white: '#e8e8e8', blue: '#4a90e2', cyan: '#3cc8c8',
} as const;
export type MarkerColour = keyof typeof MARKER_COLOURS;

/** A named point on the timeline. */
export interface Marker {
  id: string;
  frame: number;
  name: string;
  color: MarkerColour;
}

export type Nests = Record<string, Sequence>;

export interface Sequence {
  /** Set on nested sequences. */
  name?: string;
  width: number;
  height: number;
  fps: number;
  /** True until the first clip decides the frame size and rate. */
  autoSize: boolean;
  tracks: Track[];
  clips: Clip[];
  inPoint: number | null;
  outPoint: number | null;
  /** In order of time. */
  markers: Marker[];
  /** The nested sequences of the project, by id. Only the main sequence holds them. */
  nests?: Nests;
}

export interface Project {
  app: 'kesit';
  format: 1;
  seq: Sequence;
  media: MediaRef[];
}

export const STILL_SECONDS = 5;

export const uid = () => Math.random().toString(36).slice(2, 10);

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));

const CLIP_LOOK = {
  scale: 100, x: 0, y: 0, rotation: 0, opacity: 100, blend: 'normal' as BlendMode, gain: 0,
  speed: 100, reverse: false, freeze: false, fadeIn: 0, fadeOut: 0,
  eqLow: 0, eqMid: 0, eqMidFreq: 1000, eqHigh: 0, comp: false, compThreshold: -24, compRatio: 4, compMakeup: 0,
  duckTrack: '', duckAmount: 12, duckFade: 10,
  exposure: 0, contrast: 0, saturation: 100, temperature: 0, lut: '',
  cropL: 0, cropT: 0, cropR: 0, cropB: 0, blur: 0,
  key: false, keyColor: '#00ff00', keyTolerance: 30, keySoftness: 10, keySpill: 50,
  tint: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, vibrance: 0, hue: 0, sharpen: 0, lutMix: 100,
  liftHue: 0, liftAmount: 0, liftLevel: 0, gammaHue: 0, gammaAmount: 0, gammaLevel: 0, gainHue: 0, gainAmount: 0, gainLevel: 0,
  curves: null as Curves | null,
  pick: false, pickColor: '#ff0000', pickRange: 30, pickSoft: 15, pickHue: 0, pickSat: 100, pickLight: 0,
  vigAmount: 0, vigSize: 50, vigFeather: 50,
  mask: 'none' as MaskShape, maskX: 50, maskY: 50, maskW: 50, maskH: 50, maskFeather: 0, maskInvert: false,
};

type ClipCore = Pick<Clip, 'track' | 'media' | 'start' | 'len'> & Partial<Clip>;

export function makeClip(core: ClipCore): Clip {
  return { id: uid(), offset: 0, link: null, ...CLIP_LOOK, keepPitch: true, transIn: null, transOut: null, keys: {}, title: null, adjust: false, nest: '', ...core };
}

export const cloneClip = (c: Clip, patch: Partial<Clip> = {}): Clip => ({ ...structuredClone(c), ...patch });

const NOT_LOOK = ['speed', 'reverse', 'freeze', 'gain', 'fadeIn', 'fadeOut', 'eqLow', 'eqMid', 'eqMidFreq', 'eqHigh', 'comp', 'compThreshold',
  'compRatio', 'compMakeup', 'duckTrack', 'duckAmount', 'duckFade'];

/** Gives a clip the picture settings of another one: place, colour, key, mask and the rest. */
export function copyLook(from: Clip, to: Clip): void {
  const src = from as unknown as Record<string, unknown>;
  const dst = to as unknown as Record<string, unknown>;
  for (const k of Object.keys(CLIP_LOOK)) if (!NOT_LOOK.includes(k)) dst[k] = structuredClone(src[k]);
  for (const p of ['x', 'y', 'scale', 'rotation', 'opacity'] as KeyProp[]) {
    if (from.keys[p]) to.keys[p] = structuredClone(from.keys[p]);
    else delete to.keys[p];
  }
}

export const flatCurves = (): Curves => ({ m: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] });

/** The height of a tone curve at x: a smooth line through the points that never overshoots them. */
export function curveValue(pts: CurvePoints, x: number): number {
  const n = pts.length;
  if (n === 0) return x;
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[n - 1][0]) return pts[n - 1][1];
  let i = 1;
  while (pts[i][0] < x) i++;
  const slope = (k: number) => (pts[k + 1][1] - pts[k][1]) / (pts[k + 1][0] - pts[k][0]);
  const tangent = (k: number) => {
    if (k === 0) return slope(0);
    if (k === n - 1) return slope(n - 2);
    const a = slope(k - 1);
    const b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const [x0, y0] = pts[i - 1];
  const [x1, y1] = pts[i];
  const w = x1 - x0;
  const p = (x - x0) / w;
  const p2 = p * p;
  const p3 = p2 * p;
  return clamp01((2 * p3 - 3 * p2 + 1) * y0 + (p3 - 2 * p2 + p) * tangent(i - 1) * w + (3 * p2 - 2 * p3) * y1 + (p3 - p2) * tangent(i) * w);
}

/** The three channel offsets of a colour wheel position; they add up to zero. */
export function wheelTint(hue: number, amount: number): [number, number, number] {
  const h = (hue * Math.PI) / 180;
  const third = (2 * Math.PI) / 3;
  return [Math.cos(h) * amount, Math.cos(h - third) * amount, Math.cos(h - 2 * third) * amount];
}

/** Everything the inspector's reset button puts back. */
export function resetLook(c: Clip): void {
  Object.assign(c, CLIP_LOOK, { speed: c.speed, reverse: c.reverse, freeze: c.freeze, keys: {} });
}

/** Fills in whatever a project saved by an older version lacks. */
export function normalizeProject(p: Project): Project {
  const nests = p.seq.nests ?? {};
  // Nested sequences that no clip shows any more are dropped.
  const used = new Set<string>();
  const mark = (s: Sequence) => {
    for (const c of s.clips) {
      if (!c.nest || used.has(c.nest) || !nests[c.nest]) continue;
      used.add(c.nest);
      mark(nests[c.nest]);
    }
  };
  mark(p.seq);
  for (const id of Object.keys(nests)) if (!used.has(id)) delete nests[id];
  for (const s of [p.seq, ...Object.values(nests)]) {
    s.clips = s.clips.map((c) => makeClip(c));
    s.markers ??= [];
    // A frame hold belongs to pictures only.
    for (const c of s.clips) if (trackById(s, c.track)?.kind === 'audio') c.freeze = false;
  }
  return p;
}

export function defaultTitle(text: string, seqHeight: number): Title {
  return {
    text, font: 'Segoe UI', size: Math.round(seqHeight / 9), color: '#ffffff', align: 'center',
    outline: 0, outlineColor: '#000000', shadow: 0, shadowColor: '#000000',
  };
}

export function newProject(): Project {
  return {
    app: 'kesit',
    format: 1,
    media: [],
    seq: {
      width: 1920,
      height: 1080,
      fps: 30,
      autoSize: true,
      tracks: [
        { id: uid(), kind: 'video', muted: false },
        { id: uid(), kind: 'video', muted: false },
        { id: uid(), kind: 'audio', muted: false },
        { id: uid(), kind: 'audio', muted: false },
      ],
      clips: [],
      inPoint: null,
      outPoint: null,
      markers: [],
    },
  };
}

export const clipEnd = (c: Clip) => c.start + c.len;

export const seqEnd = (s: Sequence) => s.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);

export const tracksOf = (s: Sequence, kind: TrackKind) => s.tracks.filter((t) => t.kind === kind);

export const trackById = (s: Sequence, id: string) => s.tracks.find((t) => t.id === id);

export const isLocked = (s: Sequence, trackId: string) => !!trackById(s, trackId)?.locked;

/** Whether a track adds nothing to the picture or the sound: switched off, or another track of its kind is solo. */
export const isOff = (s: Sequence, track: Track) => track.muted || (!track.solo && s.tracks.some((t) => t.kind === track.kind && t.solo));

export const clipById = (s: Sequence, id: string) => s.clips.find((c) => c.id === id);

/** Number of source frames a clip of this media can use. */
export function mediaFrames(m: MediaRef | undefined, fps: number): number {
  if (!m || m.kind === 'image') return Infinity;
  return Math.max(1, Math.floor(m.duration * fps + 1e-6));
}

/** Source frames per timeline frame; negative when reversed, zero when frozen. */
export const stepOf = (c: Clip) => (c.freeze ? 0 : ((c.reverse ? -1 : 1) * c.speed) / 100);

/** Source frame shown at a timeline frame. It can fall outside the media. */
export const sourceAt = (c: Clip, frame: number) => c.offset + (frame - c.start) * stepOf(c);

/** How many frames the clip can still grow at its head and tail before the source runs out. */
export function trimRoom(c: Clip, frames: number): { head: number; tail: number } {
  const step = stepOf(c);
  if (step === 0 || !Number.isFinite(frames)) return { head: Infinity, tail: Infinity };
  const e = 1e-6;
  if (step > 0) return { head: Math.floor(c.offset / step + e), tail: Math.floor((frames - c.offset) / step + e) - c.len };
  return { head: Math.floor((frames - 1 - c.offset) / -step + e), tail: Math.floor(c.offset / -step + e) + 1 - c.len };
}

/** Shortens the clip when it asks for more source than there is. */
export function fitToSource(c: Clip, frames: number): void {
  const { tail } = trimRoom(c, frames);
  if (tail < 0) c.len = Math.max(1, c.len + tail);
}

export function valueAt(c: Clip, prop: KeyProp, local: number): number {
  const keys = c.keys[prop];
  if (!keys?.length) return c[prop];
  if (local <= keys[0].f) return keys[0].v;
  const last = keys[keys.length - 1];
  if (local >= last.f) return last.v;
  let i = 1;
  while (keys[i].f < local) i++;
  const a = keys[i - 1];
  const b = keys[i];
  if (a.ease === 'hold') return a.v;
  let p = (local - a.f) / (b.f - a.f);
  if (a.ease === 'ease') p = p * p * (3 - 2 * p);
  return a.v + (b.v - a.v) * p;
}

export const keyAt = (c: Clip, prop: KeyProp, local: number) => c.keys[prop]?.find((k) => k.f === local);

export function setKey(c: Clip, prop: KeyProp, local: number, v: number, ease: Ease): void {
  const keys = (c.keys[prop] ??= []);
  const old = keys.find((k) => k.f === local);
  if (old) {
    old.v = v;
    return;
  }
  keys.push({ f: local, v, ease });
  keys.sort((p, q) => p.f - q.f);
}

/** Removes a key; the last one leaves its value behind as the fixed value. */
export function removeKey(c: Clip, prop: KeyProp, local: number): void {
  const keys = c.keys[prop];
  const key = keys?.find((k) => k.f === local);
  if (!keys || !key) return;
  if (keys.length === 1) {
    c[prop] = key.v;
    delete c.keys[prop];
  } else {
    keys.splice(keys.indexOf(key), 1);
  }
}

function mapKeys(c: Clip, fn: (f: number) => number): void {
  for (const keys of Object.values(c.keys)) for (const k of keys) k.f = fn(k.f);
}

/** Every frame of the clip that carries a key, in order. */
export function keyFrames(c: Clip): number[] {
  const out = new Set<number>();
  for (const keys of Object.values(c.keys)) for (const k of keys) out.add(k.f);
  return [...out].sort((p, q) => p - q);
}

/** Drops the first frames of a clip, keeping what is left in place on the timeline. */
function cutHead(c: Clip, frames: number): void {
  c.offset += frames * stepOf(c);
  c.start += frames;
  c.len -= frames;
  mapKeys(c, (f) => f - frames);
  c.transIn = null;
  c.fadeIn = 0;
}

function cutTail(c: Clip, len: number): void {
  c.len = len;
  c.transOut = null;
  c.fadeOut = 0;
}

/** Moves the head of a clip the way a trim does: transitions and fades stay. */
export function trimHead(c: Clip, frames: number, moveStart: boolean): void {
  c.offset += frames * stepOf(c);
  c.len -= frames;
  if (moveStart) c.start += frames;
  mapKeys(c, (f) => f - frames);
}

/** Changes the playback rate while keeping the same stretch of source. */
export function setSpeed(s: Sequence, c: Clip, speed: number): void {
  if (!c.freeze) {
    const room = Math.min(Infinity, ...s.clips.filter((o) => o.track === c.track && o.start >= clipEnd(c)).map((o) => o.start)) - c.start;
    const len = Math.max(1, Math.min(room, Math.round((c.len * c.speed) / speed)));
    mapKeys(c, (f) => Math.round((f * len) / c.len));
    c.fadeIn = Math.min(c.fadeIn, len);
    c.fadeOut = Math.min(c.fadeOut, len);
    c.len = len;
  }
  c.speed = speed;
}

/** Plays the same stretch of source the other way round. */
export function setReverse(c: Clip, reverse: boolean): void {
  if (c.reverse === reverse) return;
  if (!c.freeze) c.offset += (c.len - 1) * stepOf(c);
  c.reverse = reverse;
}

export interface Span {
  kind: TransitionKind;
  /** Frame range [a, b) the transition covers. */
  a: number;
  b: number;
  /** The clip on the other side of the cut; null when the transition fades from or to nothing. */
  other: Clip | null;
}

/** The clip that touches this one on the same track, before (-1) or after (1) it. */
export function neighbour(s: Sequence, c: Clip, side: -1 | 1): Clip | undefined {
  const at = side < 0 ? c.start : clipEnd(c);
  return s.clips.find((o) => o.track === c.track && o !== c && (side < 0 ? clipEnd(o) : o.start) === at);
}

/** The transition at the head of a clip. Between two touching clips it is centred on the cut. */
export function headSpan(s: Sequence, c: Clip): Span | null {
  const prev = neighbour(s, c, -1);
  const tr = c.transIn ?? prev?.transOut ?? null;
  if (!tr || tr.len < 1) return null;
  if (!prev) return { kind: tr.kind, a: c.start, b: c.start + Math.min(tr.len, c.len), other: null };
  const len = Math.max(2, Math.min(tr.len, 2 * Math.min(prev.len, c.len)));
  const a = c.start - Math.floor(len / 2);
  return { kind: tr.kind, a, b: a + len, other: prev };
}

export function tailSpan(s: Sequence, c: Clip): Span | null {
  const next = neighbour(s, c, 1);
  if (next) {
    const span = headSpan(s, next);
    return span && { ...span, other: next };
  }
  const tr = c.transOut;
  if (!tr || tr.len < 1) return null;
  return { kind: tr.kind, a: clipEnd(c) - Math.min(tr.len, c.len), b: clipEnd(c), other: null };
}

export interface Layer {
  clip: Clip;
  alpha: number;
  /** 0 turns the picture black, 1 leaves it alone. */
  black: number;
}

export interface TrackFrame {
  layers: Layer[];
  /** Set during a cross dissolve: how far the picture is from layers[0] to layers[1]. */
  mix: number | null;
}

/** What a video track shows at a frame, with its transitions worked out. */
export function videoAt(s: Sequence, trackId: string, frame: number): TrackFrame | null {
  const cur = s.clips.find((c) => c.track === trackId && c.start <= frame && frame < clipEnd(c));
  if (!cur) return null;
  const one = (clip: Clip, alpha = 1, black = 1): TrackFrame => ({ layers: [{ clip, alpha, black }], mix: null });
  const head = headSpan(s, cur);
  const incoming = !!head && frame < head.b;
  const tail = incoming ? null : tailSpan(s, cur);
  const span = incoming ? head : tail && frame >= tail.a ? tail : null;
  if (!span) return one(cur);
  const p = (frame - span.a + 0.5) / (span.b - span.a);
  if (!span.other) {
    const v = incoming ? p : 1 - p;
    return span.kind === 'dip' ? one(cur, 1, v) : one(cur, v, 1);
  }
  const from = incoming ? span.other : cur;
  const to = incoming ? cur : span.other;
  if (span.kind === 'dip') return p < 0.5 ? one(from, 1, 1 - 2 * p) : one(to, 1, 2 * p - 1);
  return { layers: [{ clip: from, alpha: 1, black: 1 }, { clip: to, alpha: 1, black: 1 }], mix: p };
}

/** Every video clip that contributes to the picture at a frame. */
export function visibleClips(s: Sequence, frame: number): Clip[] {
  const out: Clip[] = [];
  for (const track of s.tracks) {
    if (track.kind !== 'video' || isOff(s, track)) continue;
    for (const layer of videoAt(s, track.id, frame)?.layers ?? []) out.push(layer.clip);
  }
  return out;
}

/** How deep nested sequences may sit inside each other. */
export const NEST_DEPTH = 6;

/** One clip that puts a picture of its own on screen, found through any nests above it. */
export interface Leaf {
  /** The ids of the nest clips that lead to it and its own id, joined with slashes. */
  key: string;
  clip: Clip;
  /** Frame of the sequence the clip is in. */
  frame: number;
}

export function visibleLeaves(s: Sequence, frame: number, nests: Nests, prefix = '', depth = 0): Leaf[] {
  const out: Leaf[] = [];
  for (const clip of visibleClips(s, frame)) {
    const inner = clip.nest ? nests[clip.nest] : undefined;
    if (!inner) out.push({ key: prefix + clip.id, clip, frame });
    else if (depth < NEST_DEPTH) out.push(...visibleLeaves(inner, Math.round(sourceAt(clip, frame)), nests, `${prefix}${clip.id}/`, depth + 1));
  }
  return out;
}

/** Whether showing nested sequence `id` would also show `target`. */
export function nestUses(nests: Nests, id: string, target: string, depth = 0): boolean {
  if (id === target) return true;
  if (depth > NEST_DEPTH) return false;
  return (nests[id]?.clips ?? []).some((c) => !!c.nest && nestUses(nests, c.nest, target, depth + 1));
}

/**
 * Moves the listed clips into a sequence of their own and puts a clip that shows it where they were: one on
 * the lowest video track they used and, when they had sound, one on the lowest audio track. Returns the new ids.
 */
export function nestClips(s: Sequence, root: Sequence, ids: Set<string>, name: string): string[] {
  const picked = s.clips.filter((c) => ids.has(c.id));
  if (!picked.length) return [];
  const start = Math.min(...picked.map((c) => c.start));
  const end = Math.max(...picked.map(clipEnd));
  const id = uid();
  (root.nests ??= {})[id] = {
    name, width: s.width, height: s.height, fps: s.fps, autoSize: false,
    tracks: s.tracks.map((t) => ({ ...t })),
    clips: picked.map((c) => cloneClip(c, { start: c.start - start })),
    inPoint: null, outPoint: null, markers: [],
  };
  removeClips(s, ids);
  const made: Clip[] = [];
  for (const kind of ['video', 'audio'] as TrackKind[]) {
    const track = tracksOf(s, kind).find((t) => picked.some((c) => c.track === t.id));
    if (!track) continue;
    const clip = makeClip({ track: track.id, media: '', nest: id, start, len: end - start });
    carve(s, track.id, start, end, new Set());
    s.clips.push(clip);
    made.push(clip);
  }
  if (made.length === 2) made[0].link = made[1].link = uid();
  return made.map((c) => c.id);
}

/** An audio clip to play, with the sequence it is timed in. */
export interface Sounding {
  seq: Sequence;
  clip: Clip;
  /** Extra gain by timeline frame: the volume of the nest clips above it. */
  scale: ((frame: number) => number) | null;
}

/** Every audio clip that sounds, with the sound of nested sequences laid out on this timeline. */
export function soundingClips(s: Sequence, nests: Nests, depth = 0): Sounding[] {
  const out: Sounding[] = [];
  for (const clip of s.clips) {
    const track = trackById(s, clip.track);
    if (!track || track.kind !== 'audio' || isOff(s, track)) continue;
    const inner = clip.nest ? nests[clip.nest] : undefined;
    if (!clip.nest) out.push({ seq: s, clip, scale: null });
    if (!inner || depth >= NEST_DEPTH) continue;
    // The nested clips as they fall on this timeline, cut to the part the nest clip shows.
    const shift = clip.start - clip.offset;
    const laid: Sequence = {
      ...inner,
      tracks: inner.tracks.map((t) => ({ ...t, id: `${clip.id}/${t.id}` })),
      clips: inner.clips.map((c) => cloneClip(c, { track: `${clip.id}/${c.track}`, start: c.start + shift, duckTrack: c.duckTrack && `${clip.id}/${c.duckTrack}` })),
    };
    const none = new Set<string>();
    for (const t of laid.tracks) {
      carve(laid, t.id, -1e9, clip.start, none);
      carve(laid, t.id, clipEnd(clip), 1e9, none);
    }
    const level = envelope(s, clip);
    for (const item of soundingClips(laid, nests, depth + 1)) {
      const below = item.scale;
      out.push({ ...item, scale: below ? (f) => below(f) * level(f) : level });
    }
  }
  return out;
}

/** Frames in which an audio clip sounds; a crossfade lets it run past its own edges. */
export function audioRange(s: Sequence, c: Clip): [number, number] {
  const head = headSpan(s, c);
  const tail = tailSpan(s, c);
  return [head?.other ? head.a : c.start, tail?.other ? tail.b : clipEnd(c)];
}

/** Returns the gain of an audio clip at a timeline frame: volume, fades and crossfades together. */
export function envelope(s: Sequence, c: Clip): (frame: number) => number {
  const head = headSpan(s, c);
  const tail = tailSpan(s, c);
  return (frame) => {
    const local = frame - c.start;
    let g = dbToGain(valueAt(c, 'gain', local));
    if (head && frame < head.b) g *= Math.sin((clamp01((frame - head.a) / (head.b - head.a)) * Math.PI) / 2);
    if (tail && frame >= tail.a) g *= Math.cos((clamp01((frame - tail.a) / (tail.b - tail.a)) * Math.PI) / 2);
    if (c.fadeIn > 0 && local < c.fadeIn) g *= clamp01(local / c.fadeIn);
    if (c.fadeOut > 0 && local > c.len - c.fadeOut) g *= clamp01((c.len - local) / c.fadeOut);
    return g;
  };
}

export function withLinked(s: Sequence, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  const links = new Set<string>();
  for (const c of s.clips) if (out.has(c.id) && c.link) links.add(c.link);
  for (const c of s.clips) if (c.link && links.has(c.link)) out.add(c.id);
  for (const c of s.clips) if (isLocked(s, c.track)) out.delete(c.id);
  return out;
}

/** The clips together with everything linked to them or in a group with them. */
export function withGrouped(s: Sequence, ids: Iterable<string>): Set<string> {
  let out = withLinked(s, ids);
  for (;;) {
    const groups = new Set(s.clips.filter((c) => c.group && out.has(c.id)).map((c) => c.group));
    const next = withLinked(s, [...out, ...s.clips.filter((c) => c.group && groups.has(c.group)).map((c) => c.id)]);
    if (next.size === out.size) return out;
    out = next;
  }
}

/** Clears [a, b) on a track, trimming or splitting whatever is in the way. */
export function carve(s: Sequence, trackId: string, a: number, b: number, keep: Set<string>): void {
  if (b <= a || isLocked(s, trackId)) return;
  for (const c of [...s.clips]) {
    if (c.track !== trackId || keep.has(c.id)) continue;
    const ce = clipEnd(c);
    if (ce <= a || c.start >= b) continue;
    if (c.start >= a && ce <= b) {
      s.clips.splice(s.clips.indexOf(c), 1);
    } else if (c.start < a && ce > b) {
      const right = cloneClip(c, { id: uid(), link: null });
      cutHead(right, b - c.start);
      s.clips.push(right);
      cutTail(c, a - c.start);
    } else if (c.start < a) {
      cutTail(c, a - c.start);
    } else {
      cutHead(c, b - c.start);
    }
  }
}

/** Cuts every listed clip that spans the frame. Returns the new right-hand clips. */
export function splitAt(s: Sequence, ids: Iterable<string>, frame: number): Clip[] {
  const relink = new Map<string, string>();
  const made: Clip[] = [];
  for (const id of ids) {
    const c = clipById(s, id);
    if (!c || frame <= c.start || frame >= clipEnd(c) || isLocked(s, c.track)) continue;
    let link: string | null = null;
    if (c.link) {
      link = relink.get(c.link) ?? uid();
      relink.set(c.link, link);
    }
    const right = cloneClip(c, { id: uid(), link });
    cutHead(right, frame - c.start);
    cutTail(c, frame - c.start);
    s.clips.push(right);
    made.push(right);
  }
  return made;
}

export function removeClips(s: Sequence, ids: Set<string>): void {
  s.clips = s.clips.filter((c) => !ids.has(c.id));
}

/** Moves every clip that starts at or after the frame. */
export function shiftFrom(s: Sequence, frame: number, delta: number, skip?: Set<string>): void {
  for (const c of s.clips) if (c.start >= frame && !skip?.has(c.id) && !isLocked(s, c.track)) c.start += delta;
}

/**
 * How far a ripple at a frame may move the later clips without two clips colliding. The listed clips are the
 * ones being trimmed: their ends move by the same amount. Negative numbers move earlier.
 */
export function rippleRoom(s: Sequence, ids: Set<string>, frame: number): { min: number; max: number } {
  let min = -Infinity;
  let max = Infinity;
  for (const track of s.tracks) {
    if (track.locked) continue;
    const on = s.clips.filter((c) => c.track === track.id);
    const staying = on.filter((c) => !ids.has(c.id) && c.start < frame);
    const moving = on.filter((c) => !ids.has(c.id) && c.start >= frame);
    if (staying.length && moving.length) min = Math.max(min, Math.max(...staying.map(clipEnd)) - Math.min(...moving.map((c) => c.start)));
    for (const c of on) {
      if (!ids.has(c.id)) continue;
      for (const o of staying) if (o.start >= clipEnd(c)) max = Math.min(max, o.start - clipEnd(c));
    }
  }
  return { min, max };
}

/** Opens a gap on every track: clips under the frame are cut, everything from there on moves later. */
export function insertGap(s: Sequence, frame: number, len: number): void {
  if (len <= 0) return;
  splitAt(s, s.clips.map((c) => c.id), frame);
  shiftFrom(s, frame, len);
}

/**
 * Moves everything after [a, b) up to a. Clips that reach into the range stay where they are, whole. Returns the
 * track on which that would put two clips over each other, and changes nothing then.
 */
export function closeRange(s: Sequence, a: number, b: number): Track | null {
  for (const track of s.tracks) {
    if (track.locked) continue;
    const on = s.clips.filter((c) => c.track === track.id);
    const later = Math.min(...on.filter((c) => c.start >= b).map((c) => c.start));
    const staying = Math.max(...on.filter((c) => c.start < b).map(clipEnd));
    if (staying > later - (b - a)) return track;
  }
  shiftFrom(s, b, a - b);
  return null;
}

/** Removes the clips and closes the gaps they leave. Returns the first track that kept a gap from closing. */
export function rippleDelete(s: Sequence, ids: Set<string>): Track | null {
  const ranges = s.clips
    .filter((c) => ids.has(c.id))
    .map((c) => [c.start, clipEnd(c)] as [number, number])
    .sort((p, q) => p[0] - q[0]);
  removeClips(s, ids);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  let blocked: Track | null = null;
  for (const [a, b] of merged.reverse()) blocked = closeRange(s, a, b) ?? blocked;
  return blocked;
}

/**
 * Removes [a, b) from every track and pulls later clips back. A sound that runs on past both ends with nothing
 * after it on its track stays whole: that is music or background, not part of what is cut.
 */
export function rippleRange(s: Sequence, a: number, b: number): void {
  if (b <= a) return;
  const none = new Set<string>();
  for (const t of s.tracks) {
    const on = s.clips.filter((c) => c.track === t.id);
    const bed = t.kind === 'audio' && on.some((c) => c.start < a && clipEnd(c) > b) && !on.some((c) => c.start >= b);
    if (!bed) carve(s, t.id, a, b, none);
  }
  shiftFrom(s, b, a - b);
}

export function editPoints(s: Sequence): number[] {
  const pts = new Set<number>([0]);
  for (const c of s.clips) {
    pts.add(c.start);
    pts.add(clipEnd(c));
  }
  return [...pts].sort((p, q) => p - q);
}

export function addTrack(s: Sequence, kind: TrackKind, subs = false): Track {
  const t: Track = { id: uid(), kind, muted: false };
  if (subs) t.subs = true;
  if (kind === 'video') {
    const lastVideo = s.tracks.map((x) => (subs || !x.subs ? x.kind : '')).lastIndexOf('video');
    s.tracks.splice(lastVideo + 1, 0, t);
  } else {
    s.tracks.push(t);
  }
  return t;
}

export function removeTrack(s: Sequence, id: string): void {
  s.clips = s.clips.filter((c) => c.track !== id);
  s.tracks = s.tracks.filter((t) => t.id !== id);
}

/** Moves a track one place up or down among the tracks of its kind, as they are shown. */
export function moveTrack(s: Sequence, id: string, up: boolean): void {
  const track = trackById(s, id);
  if (!track || track.subs) return;
  // Video tracks are kept from the bottom up, audio tracks from the top down.
  const step = (track.kind === 'video') === up ? 1 : -1;
  const from = s.tracks.indexOf(track);
  let to = from + step;
  while (s.tracks[to] && s.tracks[to].kind !== track.kind) to += step;
  if (!s.tracks[to] || s.tracks[to].subs) return;
  [s.tracks[from], s.tracks[to]] = [s.tracks[to], s.tracks[from]];
}

export interface Placement {
  media: MediaRef;
  frame: number;
  videoTrack: number;
  audioTrack: number;
  /** Makes room first instead of overwriting what is there. */
  insert?: boolean;
}

/** Puts a media item on the timeline, overwriting what is there unless it is an insert. Returns the ids of the new clips. */
export function placeMedia(s: Sequence, p: Placement): string[] {
  const { media } = p;
  if (s.autoSize && s.clips.length === 0 && media.hasVideo && media.width > 0) {
    s.width = media.width;
    s.height = media.height;
    if (media.kind === 'video' && media.fps > 0) s.fps = media.fps;
  }
  s.autoSize = false;
  const len = media.kind === 'image' ? Math.round(STILL_SECONDS * s.fps) : mediaFrames(media, s.fps);
  const frame = Math.max(0, Math.round(p.frame));
  const link = media.hasVideo && media.hasAudio ? uid() : null;
  const ids: string[] = [];
  if (p.insert) insertGap(s, frame, len);
  const put = (kind: TrackKind, index: number) => {
    let tracks = tracksOf(s, kind);
    while (tracks.length <= index) {
      addTrack(s, kind);
      tracks = tracksOf(s, kind);
    }
    // A locked track passes the clip on to the next open one.
    const track = tracks.slice(Math.max(0, index)).find((t) => !t.locked && !t.subs) ?? addTrack(s, kind);
    const clip = makeClip({ track: track.id, media: media.id, start: frame, len, link });
    carve(s, track.id, frame, frame + len, new Set());
    s.clips.push(clip);
    ids.push(clip.id);
  };
  if (media.hasVideo) put('video', p.videoTrack);
  if (media.hasAudio) put('audio', p.audioTrack);
  return ids;
}

/** Puts a title above everything that plays during its time. Returns the id of the new clip. */
export function placeTitle(s: Sequence, frame: number, text: string): string {
  return placeAbove(s, frame, { title: defaultTitle(text, s.height) });
}

export function placeAdjustment(s: Sequence, frame: number): string {
  return placeAbove(s, frame, { adjust: true });
}

/** Puts a five-second clip without media on the lowest track that has nothing at or above it during that time. */
function placeAbove(s: Sequence, frame: number, what: Partial<Clip>): string {
  const len = Math.round(STILL_SECONDS * s.fps);
  const free = () => tracksOf(s, 'video').filter((t) => !t.subs);
  let lanes = free();
  const busy = (t: Track) => !!t.locked || s.clips.some((c) => c.track === t.id && c.start < frame + len && clipEnd(c) > frame);
  const index = lanes.reduce((top, t, i) => (busy(t) ? i + 1 : top), 0);
  if (index >= lanes.length) {
    addTrack(s, 'video');
    lanes = free();
  }
  s.autoSize = false;
  const clip = makeClip({ track: lanes[index].id, media: '', start: frame, len, ...what });
  s.clips.push(clip);
  return clip.id;
}

export interface Subtitle {
  start: number;
  len: number;
  text: string;
}

/** Puts a subtitle on the subtitle track, making that track when there is none. Returns the id of the new clip. */
export function placeSubtitle(s: Sequence, sub: Subtitle): string {
  const track = s.tracks.find((t) => t.subs && !t.locked) ?? addTrack(s, 'video', true);
  const title: Title = { ...defaultTitle(sub.text, s.height), size: Math.round(s.height / 20), outline: Math.max(1, Math.round(s.height / 270)), wrap: true };
  const clip = makeClip({ track: track.id, media: '', start: sub.start, len: Math.max(1, sub.len), title, y: Math.round(s.height * 0.38) });
  carve(s, track.id, clip.start, clipEnd(clip), new Set());
  s.clips.push(clip);
  s.autoSize = false;
  return clip.id;
}

/** Every subtitle of the sequence in order of time. */
export function subtitles(s: Sequence): Subtitle[] {
  const tracks = new Set(s.tracks.filter((t) => t.subs).map((t) => t.id));
  return s.clips
    .filter((c) => tracks.has(c.track) && c.title?.text.trim())
    .map((c) => ({ start: c.start, len: c.len, text: c.title!.text }))
    .sort((p, q) => p.start - q.start);
}

export function formatTimecode(frame: number, fps: number): string {
  const base = Math.max(1, Math.round(fps));
  const f = Math.max(0, Math.round(frame));
  const ff = f % base;
  const total = Math.floor(f / base);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(total / 3600))}:${p(Math.floor(total / 60) % 60)}:${p(total % 60)}:${p(ff)}`;
}

const COMMON_RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];

export function snapRate(fps: number): number {
  for (const r of COMMON_RATES) if (Math.abs(r - fps) < 0.012) return r;
  return Math.round(fps * 1000) / 1000;
}
