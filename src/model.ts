export type TrackKind = 'video' | 'audio';
export type MediaKind = 'video' | 'audio' | 'image';

export interface Track {
  id: string;
  kind: TrackKind;
  /** Audio tracks are silenced, video tracks are hidden. */
  muted: boolean;
}

/** All times are in frames at the sequence frame rate. */
export interface Clip {
  id: string;
  track: string;
  media: string;
  start: number;
  len: number;
  /** In-point inside the source. */
  offset: number;
  link: string | null;
  scale: number;
  x: number;
  y: number;
  opacity: number;
  /** Volume in dB. */
  gain: number;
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

export interface Sequence {
  width: number;
  height: number;
  fps: number;
  /** True until the first clip decides the frame size and rate. */
  autoSize: boolean;
  tracks: Track[];
  clips: Clip[];
  inPoint: number | null;
  outPoint: number | null;
}

export interface Project {
  app: 'kesit';
  format: 1;
  seq: Sequence;
  media: MediaRef[];
}

export const STILL_SECONDS = 5;

export const uid = () => Math.random().toString(36).slice(2, 10);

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
    },
  };
}

export const clipEnd = (c: Clip) => c.start + c.len;

export const seqEnd = (s: Sequence) => s.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);

export const tracksOf = (s: Sequence, kind: TrackKind) => s.tracks.filter((t) => t.kind === kind);

export const trackById = (s: Sequence, id: string) => s.tracks.find((t) => t.id === id);

export const clipById = (s: Sequence, id: string) => s.clips.find((c) => c.id === id);

/** Number of source frames a clip of this media can use. */
export function mediaFrames(m: MediaRef | undefined, fps: number): number {
  if (!m || m.kind === 'image') return Infinity;
  return Math.max(1, Math.floor(m.duration * fps + 1e-6));
}

export function withLinked(s: Sequence, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  const links = new Set<string>();
  for (const c of s.clips) if (out.has(c.id) && c.link) links.add(c.link);
  for (const c of s.clips) if (c.link && links.has(c.link)) out.add(c.id);
  return out;
}

/** Clears [a, b) on a track, trimming or splitting whatever is in the way. */
export function carve(s: Sequence, trackId: string, a: number, b: number, keep: Set<string>): void {
  if (b <= a) return;
  for (const c of [...s.clips]) {
    if (c.track !== trackId || keep.has(c.id)) continue;
    const ce = clipEnd(c);
    if (ce <= a || c.start >= b) continue;
    if (c.start >= a && ce <= b) {
      s.clips.splice(s.clips.indexOf(c), 1);
    } else if (c.start < a && ce > b) {
      s.clips.push({ ...c, id: uid(), link: null, start: b, len: ce - b, offset: c.offset + (b - c.start) });
      c.len = a - c.start;
    } else if (c.start < a) {
      c.len = a - c.start;
    } else {
      const d = b - c.start;
      c.start = b;
      c.offset += d;
      c.len -= d;
    }
  }
}

/** Cuts every listed clip that spans the frame. Returns the new right-hand clips. */
export function splitAt(s: Sequence, ids: Iterable<string>, frame: number): Clip[] {
  const relink = new Map<string, string>();
  const made: Clip[] = [];
  for (const id of ids) {
    const c = clipById(s, id);
    if (!c || frame <= c.start || frame >= clipEnd(c)) continue;
    let link: string | null = null;
    if (c.link) {
      link = relink.get(c.link) ?? uid();
      relink.set(c.link, link);
    }
    const right: Clip = { ...c, id: uid(), link, start: frame, len: clipEnd(c) - frame, offset: c.offset + (frame - c.start) };
    c.len = frame - c.start;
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
  for (const c of s.clips) if (c.start >= frame && !skip?.has(c.id)) c.start += delta;
}

/** Removes the clips and closes each gap that no other clip overlaps. */
export function rippleDelete(s: Sequence, ids: Set<string>): void {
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
  for (const [a, b] of merged.reverse()) {
    const blocked = s.clips.some((c) => c.start < b && clipEnd(c) > a);
    if (!blocked) shiftFrom(s, b, a - b);
  }
}

/** Removes [a, b) from every track and pulls later clips back. */
export function rippleRange(s: Sequence, a: number, b: number): void {
  if (b <= a) return;
  const none = new Set<string>();
  for (const t of s.tracks) carve(s, t.id, a, b, none);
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

export function addTrack(s: Sequence, kind: TrackKind): Track {
  const t: Track = { id: uid(), kind, muted: false };
  if (kind === 'video') {
    const lastVideo = s.tracks.map((x) => x.kind).lastIndexOf('video');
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

export interface Placement {
  media: MediaRef;
  frame: number;
  videoTrack: number;
  audioTrack: number;
}

/** Overwrites a media item onto the timeline. Returns the ids of the new clips. */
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
  const put = (kind: TrackKind, index: number) => {
    let tracks = tracksOf(s, kind);
    while (tracks.length <= index) {
      addTrack(s, kind);
      tracks = tracksOf(s, kind);
    }
    const track = tracks[Math.max(0, index)];
    const clip: Clip = {
      id: uid(), track: track.id, media: media.id, start: frame, len, offset: 0, link,
      scale: 100, x: 0, y: 0, opacity: 100, gain: 0,
    };
    carve(s, track.id, frame, frame + len, new Set());
    s.clips.push(clip);
    ids.push(clip.id);
  };
  if (media.hasVideo) put('video', p.videoTrack);
  if (media.hasAudio) put('audio', p.audioTrack);
  return ids;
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
