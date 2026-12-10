import { openMarkerDialog } from './dialogs';
import { t } from './i18n';
import { hint, run } from './keys';
import { PEAKS_PER_SEC, media } from './media';
import {
  Clip, MediaRef, STILL_SECONDS, Sequence, Track, carve, clipById, clipEnd, envelope, formatTimecode, headSpan, keyFrames,
  mediaFrames, neighbour, placeMedia, rippleRoom, seqEnd, shiftFrom, splitAt, stepOf, tailSpan, trackById, tracksOf,
  trimHead, trimRoom, withLinked, MARKER_COLOURS,
} from './model';
import { player } from './player';
import { setSetting, settings } from './settings';
import { Tool, store } from './store';
import { IconName, button, h, icon } from './ui';

const RULER_H = 26;
const MARKER_W = 6;
const TRACK_H = 54;
const EDGE_PX = 7;
const SNAP_PX = 9;
const DRAG_START_PX = 3;
const FADE_HANDLE_Y = 6;
const FADE_HANDLE_PX = 7;
const FADE_MIN_CLIP_PX = 24;
const MIN_PPF = 0.02;
const MAX_PPF = 40;

type Drag =
  | { kind: 'scrub' }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; add: boolean }
  | { kind: 'move'; ids: Set<string>; grab: string; x0: number; y0: number; moved: boolean }
  | { kind: 'trim'; ids: Set<string>; grab: string; edge: 'l' | 'r'; mode: 'plain' | 'ripple' | 'roll'; x0: number }
  | { kind: 'slip'; ids: Set<string>; x0: number }
  | { kind: 'fade'; id: string; side: 'in' | 'out'; x0: number };

interface Ghost {
  frame: number;
  len: number;
  rows: number[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

class Timeline {
  pxPerFrame = 4;
  scrollX = 0;

  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private headers: HTMLElement = document.createElement('div');
  private toolbar: HTMLElement = document.createElement('div');
  private timecode: HTMLElement = document.createElement('span');
  private width = 0;
  private height = 0;
  private drag: Drag | null = null;
  private snapLine: number | null = null;
  private ghost: Ghost | null = null;
  private dirty = false;
  private colors: Record<string, string> = {};

  constructor() {
    const c = this.canvas;
    c.className = 'timeline-canvas';
    c.addEventListener('mousedown', (e) => this.onDown(e));
    c.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    c.addEventListener('mousemove', (e) => !this.drag && this.updateCursor(e));
    c.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    addEventListener('mousemove', (e) => this.drag && this.onDrag(e));
    addEventListener('mouseup', (e) => this.drag && this.onUp(e));
    new ResizeObserver(() => this.resize()).observe(c);
    store.on('change', () => {
      this.renderHeaders();
      this.invalidate();
    });
    store.on('selection', () => this.invalidate());
    store.on('tool', () => this.renderToolbar());
    store.on('project', () => {
      this.renderToolbar();
      this.scrollX = 0;
      this.zoomFit();
    });
    media.onChange(() => this.invalidate());
    media.onData(() => this.invalidate());
    player.onTime(() => {
      this.follow();
      this.timecode.textContent = formatTimecode(player.frame, store.seq.fps);
      this.invalidate();
    });
  }

  build(): HTMLElement {
    this.toolbar = h('div', { class: 'timeline-toolbar' });
    this.headers = h('div', { class: 'track-headers' });
    this.timecode = h('span', { class: 'timecode' }, formatTimecode(player.frame, store.seq.fps));
    this.renderToolbar();
    this.renderHeaders();
    this.readColors();
    return h('section', { class: 'timeline' }, this.toolbar,
      h('div', { class: 'timeline-body' }, this.headers, this.canvas));
  }

  readColors(): void {
    const style = getComputedStyle(document.documentElement);
    for (const name of ['bg', 'panel', 'panel-2', 'border', 'text', 'muted', 'accent', 'clip-video', 'clip-audio', 'clip-image', 'clip-title', 'clip-adjust', 'clip-nest', 'danger']) {
      this.colors[name] = style.getPropertyValue(`--${name}`).trim();
    }
    this.invalidate();
  }

  private renderToolbar(): void {
    const tool = (id: Tool, iconName: IconName) => button({
      icon: iconName, label: t(`cmd.tool.${id}`), title: `${t(`cmd.tool.${id}`)} (${hint(`tool.${id}`)})`,
      class: store.tool === id ? 'active' : '', onClick: () => store.setTool(id),
    });
    const cmd = (id: string, iconName: IconName, cls = '') => button({
      icon: iconName, label: t(`cmd.${id}`), title: `${t(`cmd.${id}`)} (${hint(id)})`, class: cls, onClick: () => run(id),
    });
    const inside = store.openNests.length > 0;
    this.toolbar.replaceChildren(
      this.timecode,
      ...(inside ? [h('div', { class: 'group' }, cmd('seq.back', 'back'), h('span', { class: 'nest-name' }, store.seq.name ?? ''))] : []),
      h('div', { class: 'group' }, tool('select', 'select'), tool('razor', 'razor'), tool('ripple', 'ripple'), tool('roll', 'roll'), tool('slip', 'slip')),
      h('div', { class: 'group' }, cmd('view.snap', 'snap', settings.snapping ? 'active' : ''), cmd('edit.split', 'split'), cmd('marker.add', 'marker')),
      h('div', { class: 'group' }, cmd('clip.addTitle', 'title'), cmd('subs.add', 'subtitles'), cmd('clip.addAdjustment', 'adjust'), cmd('clip.nest', 'nest'), cmd('clip.videoTransition', 'transition')),
      h('div', { class: 'spacer' }),
      h('div', { class: 'group' },
        button({ icon: 'plus', label: t('timeline.addVideo'), onClick: () => run('track.addVideo') }),
        button({ icon: 'plus', label: t('timeline.addAudio'), onClick: () => run('track.addAudio') })),
      h('div', { class: 'group' }, cmd('view.zoomOut', 'zoomOut'), cmd('view.zoomIn', 'zoomIn'), cmd('view.zoomFit', 'zoomFit')),
    );
  }

  refreshToolbar(): void {
    this.renderToolbar();
  }

  /** Rows from top to bottom: video tracks with the highest on top, then audio tracks. */
  private rows(seq: Sequence = store.seq): Track[] {
    return [...tracksOf(seq, 'video').reverse(), ...tracksOf(seq, 'audio')];
  }

  private trackLabel(track: Track): string {
    if (track.subs) return t('track.subs');
    const list = tracksOf(store.seq, track.kind);
    return `${track.kind === 'video' ? 'V' : 'A'}${list.indexOf(track) + 1}`;
  }

  private renderHeaders(): void {
    const rows = this.rows();
    this.headers.replaceChildren(h('div', { class: 'ruler-corner' }), ...rows.map((track) => {
      const video = track.kind === 'video';
      const name = video ? (track.muted ? 'eyeOff' : 'eye') : track.muted ? 'volumeOff' : 'volume';
      const title = t(video ? (track.muted ? 'track.show' : 'track.hide') : track.muted ? 'track.unmute' : 'track.mute');
      return h('div', { class: `track-header ${track.muted ? 'off' : ''}` },
        h('button', {
          class: 'btn', type: 'button', title,
          onClick: () => store.edit((s) => {
            const tr = trackById(s, track.id);
            if (tr) tr.muted = !tr.muted;
          }),
        }, icon(name), h('span', null, this.trackLabel(track))));
    }));
    this.resize();
  }

  private resize(): void {
    const rows = this.rows().length;
    const height = RULER_H + rows * TRACK_H;
    const width = this.canvas.clientWidth;
    const dpr = devicePixelRatio || 1;
    this.canvas.style.height = `${height}px`;
    if (this.width !== width || this.height !== height || this.canvas.width !== Math.round(width * dpr)) {
      this.width = width;
      this.height = height;
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }
    this.invalidate();
  }

  invalidate(): void {
    if (this.dirty) return;
    this.dirty = true;
    requestAnimationFrame(() => {
      this.dirty = false;
      this.draw();
    });
  }

  /** Zooms around a point of the view: the mouse when given, else the playhead, else the middle. */
  zoomBy(factor: number, anchorX?: number): void {
    if (anchorX === undefined) {
      const playhead = player.frame * this.pxPerFrame - this.scrollX;
      anchorX = playhead >= 0 && playhead <= this.width ? playhead : this.width / 2;
    }
    const frame = (anchorX + this.scrollX) / this.pxPerFrame;
    this.pxPerFrame = clamp(this.pxPerFrame * factor, MIN_PPF, MAX_PPF);
    this.scrollX = Math.max(0, frame * this.pxPerFrame - anchorX);
    this.invalidate();
  }

  zoomFit(): void {
    const frames = Math.max(seqEnd(store.seq), store.seq.fps * 10);
    this.pxPerFrame = clamp((Math.max(200, this.width) - 60) / frames, MIN_PPF, MAX_PPF);
    this.scrollX = 0;
    this.invalidate();
  }

  private follow(): void {
    const x = player.frame * this.pxPerFrame - this.scrollX;
    if (player.playing && x > this.width - 20) this.scrollX += this.width * 0.85;
    else if (x < 0 || (!player.playing && x > this.width)) this.scrollX = Math.max(0, player.frame * this.pxPerFrame - this.width * 0.3);
  }

  private frameAt(x: number): number {
    return (x + this.scrollX) / this.pxPerFrame;
  }

  private pos(e: MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private rowAt(y: number): number {
    return Math.floor((y - RULER_H) / TRACK_H);
  }

  private hit(x: number, y: number): { clip: Clip; edge: 'l' | 'r' | null; fade?: 'in' | 'out' } | null {
    const track = this.rows()[this.rowAt(y)];
    if (!track || y < RULER_H) return null;
    const frame = this.frameAt(x);
    const slack = EDGE_PX / this.pxPerFrame;
    const onTrack = store.seq.clips.filter((c) => c.track === track.id);
    // A clip under the pointer wins; just outside a clip still grabs its edge.
    const best =
      onTrack.find((c) => frame >= c.start && frame < clipEnd(c)) ??
      onTrack.find((c) => frame >= c.start - slack / 2 && frame < clipEnd(c) + slack / 2);
    if (!best) return null;
    const x0 = best.start * this.pxPerFrame - this.scrollX;
    const x1 = clipEnd(best) * this.pxPerFrame - this.scrollX;
    if (track.kind === 'audio' && x1 - x0 >= FADE_MIN_CLIP_PX) {
      const dy = y - (RULER_H + this.rowAt(y) * TRACK_H + 3 + FADE_HANDLE_Y);
      const near = (hx: number) => Math.hypot(x - hx, dy) <= FADE_HANDLE_PX;
      if (near(x1 - best.fadeOut * this.pxPerFrame)) return { clip: best, edge: null, fade: 'out' };
      if (near(x0 + best.fadeIn * this.pxPerFrame)) return { clip: best, edge: null, fade: 'in' };
    }
    const edgeZone = Math.min(EDGE_PX, (x1 - x0) / 3);
    const edge = x - x0 < edgeZone ? 'l' : x1 - x < edgeZone ? 'r' : null;
    return { clip: best, edge };
  }

  private updateCursor(e: MouseEvent): void {
    const { x, y } = this.pos(e);
    const hit = this.hit(x, y);
    let cursor = 'default';
    if (hit) {
      if (store.tool === 'razor') cursor = 'crosshair';
      else if (hit.fade) cursor = 'pointer';
      else if (store.tool === 'slip') cursor = 'grab';
      else if (hit.edge) cursor = store.tool === 'roll' ? 'col-resize' : 'ew-resize';
    }
    this.canvas.style.cursor = cursor;
  }

  /** Snaps a frame to nearby clip edges, the playhead and the in/out marks. */
  private snapFrame(frame: number, seq: Sequence, exclude: Set<string>, usePlayhead = true): number {
    this.snapLine = null;
    if (!settings.snapping) return frame;
    const targets = [0];
    if (usePlayhead) targets.push(player.frame);
    if (seq.inPoint !== null) targets.push(seq.inPoint);
    if (seq.outPoint !== null) targets.push(seq.outPoint);
    for (const m of seq.markers) targets.push(m.frame);
    for (const c of seq.clips) if (!exclude.has(c.id)) targets.push(c.start, clipEnd(c));
    let best = frame;
    let bestDist = SNAP_PX / this.pxPerFrame;
    for (const target of targets) {
      const d = Math.abs(target - frame);
      if (d <= bestDist) {
        bestDist = d;
        best = target;
        this.snapLine = target;
      }
    }
    return best;
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.ctrlKey || e.altKey) {
      this.zoomBy(Math.exp(-e.deltaY * 0.0015), this.pos(e).x);
    } else if (e.shiftKey) {
      // Up and down through the tracks when they do not all fit.
      this.canvas.parentElement!.scrollTop += e.deltaY || e.deltaX;
    } else {
      this.scrollX = Math.max(0, this.scrollX + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY));
      this.invalidate();
    }
  }

  /** A double click opens a marker in the ruler, or the nested sequence of a clip. */
  private onDoubleClick(e: MouseEvent): void {
    const { x, y } = this.pos(e);
    if (y >= RULER_H) {
      const nest = this.hit(x, y)?.clip;
      if (nest?.nest) {
        store.select([nest.id]);
        run('clip.openNest');
      }
      return;
    }
    const marker = store.seq.markers.find((m) => Math.abs((m.frame + 0.5) * this.pxPerFrame - this.scrollX - x) <= MARKER_W);
    if (marker) openMarkerDialog(marker.id);
  }

  private onDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    const { x, y } = this.pos(e);
    const seq = store.seq;
    if (y < RULER_H) {
      this.drag = { kind: 'scrub' };
      this.onDrag(e);
      return;
    }
    const hit = this.hit(x, y);
    if (!hit) {
      if (!e.shiftKey) store.select([]);
      this.drag = { kind: 'marquee', x0: x, y0: y, x1: x, y1: y, add: e.shiftKey };
      return;
    }
    const { clip } = hit;
    const group = e.altKey ? new Set([clip.id]) : withLinked(seq, [clip.id]);

    if (store.tool === 'razor') {
      const frame = this.snapFrame(Math.round(this.frameAt(x)), seq, new Set());
      this.snapLine = null;
      store.edit((s) => splitAt(s, e.shiftKey ? s.clips.map((c) => c.id) : group, frame));
      return;
    }
    if (hit.fade) {
      store.begin();
      this.drag = { kind: 'fade', id: clip.id, side: hit.fade, x0: x };
      return;
    }
    if (store.tool === 'slip') {
      store.select(group);
      store.begin();
      this.drag = { kind: 'slip', ids: group, x0: x };
      return;
    }
    if (hit.edge) {
      if (!store.selection.has(clip.id)) store.select(group);
      store.begin();
      const roll = store.tool === 'roll' || (store.tool === 'ripple' && e.ctrlKey);
      const mode = roll ? 'roll' : store.tool === 'ripple' || e.ctrlKey ? 'ripple' : 'plain';
      this.drag = { kind: 'trim', ids: group, grab: clip.id, edge: hit.edge, mode, x0: x };
      return;
    }
    if (e.shiftKey) {
      store.toggle(group);
      return;
    }
    if (!store.selection.has(clip.id)) store.select(group);
    store.begin();
    this.drag = { kind: 'move', ids: new Set(store.selection), grab: clip.id, x0: x, y0: y, moved: false };
  }

  private onDrag(e: MouseEvent): void {
    const d = this.drag!;
    const { x, y } = this.pos(e);
    if (d.kind === 'scrub') {
      let frame = Math.round(this.frameAt(x));
      if (e.shiftKey) frame = this.snapFrame(frame, store.seq, new Set(), false);
      else this.snapLine = null;
      player.seek(frame);
    } else if (d.kind === 'marquee') {
      d.x1 = x;
      d.y1 = y;
      this.selectMarquee(d);
    } else if (d.kind === 'move') {
      if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < DRAG_START_PX) return;
      d.moved = true;
      store.preview((s) => this.applyMove(s, d, x - d.x0, y - d.y0, false));
    } else if (d.kind === 'trim') {
      store.preview((s) => this.applyTrim(s, d, x - d.x0));
    } else if (d.kind === 'fade') {
      store.preview((s) => {
        const c = clipById(s, d.id);
        if (!c) return;
        const df = Math.round((x - d.x0) / this.pxPerFrame);
        if (d.side === 'in') c.fadeIn = clamp(c.fadeIn + df, 0, c.len - c.fadeOut);
        else c.fadeOut = clamp(c.fadeOut - df, 0, c.len - c.fadeIn);
      });
    } else {
      store.preview((s) => this.applySlip(s, d.ids, x - d.x0));
    }
    this.invalidate();
  }

  private onUp(e: MouseEvent): void {
    const d = this.drag!;
    const { x, y } = this.pos(e);
    this.drag = null;
    this.snapLine = null;
    if (d.kind === 'move') {
      if (d.moved) {
        store.preview((s) => this.applyMove(s, d, x - d.x0, y - d.y0, true));
        store.commit();
      } else {
        store.cancel();
        if (d.ids.size > 1) store.select(e.altKey ? [d.grab] : withLinked(store.seq, [d.grab]));
      }
    } else if (d.kind === 'trim' || d.kind === 'slip' || d.kind === 'fade') {
      store.commit();
    }
    this.invalidate();
  }

  private selectMarquee(d: Extract<Drag, { kind: 'marquee' }>): void {
    const rows = this.rows();
    const f0 = this.frameAt(Math.min(d.x0, d.x1));
    const f1 = this.frameAt(Math.max(d.x0, d.x1));
    const r0 = this.rowAt(Math.min(d.y0, d.y1));
    const r1 = this.rowAt(Math.max(d.y0, d.y1));
    const ids = store.seq.clips
      .filter((c) => {
        const row = rows.findIndex((tr) => tr.id === c.track);
        return row >= r0 && row <= r1 && c.start < f1 && clipEnd(c) > f0;
      })
      .map((c) => c.id);
    store.select(withLinked(store.seq, ids), d.add);
  }

  private applyMove(s: Sequence, d: Extract<Drag, { kind: 'move' }>, dx: number, dy: number, final: boolean): void {
    const moving = s.clips.filter((c) => d.ids.has(c.id));
    const grab = clipById(s, d.grab);
    if (!grab || !moving.length) return;
    let df = Math.round(dx / this.pxPerFrame);
    if (settings.snapping) {
      let best: number | null = null;
      let line: number | null = null;
      for (const c of moving) {
        for (const edge of [c.start, clipEnd(c)]) {
          const snapped = this.snapFrame(edge + df, s, d.ids);
          const fix = snapped - (edge + df);
          if (this.snapLine !== null && (best === null || Math.abs(fix) < Math.abs(best))) {
            best = fix;
            line = snapped;
          }
        }
      }
      df += best ?? 0;
      this.snapLine = line;
    }
    df = Math.max(df, -Math.min(...moving.map((c) => c.start)));

    const kind = trackById(s, grab.track)!.kind;
    const lanes = tracksOf(s, kind);
    const sameKind = moving.filter((c) => trackById(s, c.track)?.kind === kind);
    const index = (c: Clip) => lanes.findIndex((tr) => tr.id === c.track);
    let dt = Math.round((kind === 'video' ? -dy : dy) / TRACK_H);
    dt = clamp(dt, -Math.min(...sameKind.map(index)), lanes.length - 1 - Math.max(...sameKind.map(index)));
    const target = new Map(sameKind.map((c) => [c.id, lanes[index(c) + dt].id]));
    for (const c of moving) {
      c.start += df;
      c.track = target.get(c.id) ?? c.track;
    }
    if (final) for (const c of moving) carve(s, c.track, c.start, clipEnd(c), d.ids);
  }

  private applyTrim(s: Sequence, d: Extract<Drag, { kind: 'trim' }>, dx: number): void {
    const clips = s.clips.filter((c) => d.ids.has(c.id));
    const grab = clipById(s, d.grab);
    if (!grab) return;
    const left = d.edge === 'l';
    const edge = left ? grab.start : clipEnd(grab);
    const room = (c: Clip) => trimRoom(c, mediaFrames(mediaRef(c.media), s.fps));
    // A roll moves the cut itself: the clip on the other side of it gives or takes the same frames.
    const partner = (c: Clip) => {
      const other = d.mode === 'roll' ? neighbour(s, c, left ? -1 : 1) : undefined;
      return other && !d.ids.has(other.id) ? other : undefined;
    };
    let df = this.snapFrame(edge + Math.round(dx / this.pxPerFrame), s, d.ids) - edge;
    let lo = -Infinity;
    let hi = Infinity;
    for (const c of clips) {
      const others = s.clips.filter((o) => o.track === c.track && !d.ids.has(o.id));
      const own = room(c);
      const other = partner(c);
      if (left) {
        lo = Math.max(lo, -own.head);
        hi = Math.min(hi, c.len - 1);
        if (other) {
          lo = Math.max(lo, 1 - other.len);
          hi = Math.min(hi, room(other).tail);
        } else if (d.mode !== 'ripple') {
          const prevEnd = Math.max(0, ...others.filter((o) => clipEnd(o) <= c.start).map(clipEnd));
          lo = Math.max(lo, prevEnd - c.start);
        }
      } else {
        lo = Math.max(lo, 1 - c.len);
        hi = Math.min(hi, own.tail);
        if (other) {
          lo = Math.max(lo, -room(other).head);
          hi = Math.min(hi, other.len - 1);
        } else if (d.mode !== 'ripple') {
          const nextStart = Math.min(Infinity, ...others.filter((o) => o.start >= clipEnd(c)).map((o) => o.start));
          hi = Math.min(hi, nextStart - clipEnd(c));
        }
      }
    }
    const oldEnd = clipEnd(grab);
    if (d.mode === 'ripple') {
      // Later clips follow the trimmed end; the trim stops where they would run into a clip that stays.
      const shift = rippleRoom(s, d.ids, oldEnd);
      lo = Math.max(lo, left ? -shift.max : shift.min);
      hi = Math.min(hi, left ? -shift.min : shift.max);
    }
    df = clamp(df, lo, Math.max(lo, hi));
    const fitFades = (c: Clip) => {
      c.fadeIn = Math.min(c.fadeIn, c.len);
      c.fadeOut = Math.min(c.fadeOut, c.len - c.fadeIn);
    };
    for (const c of clips) {
      const other = partner(c);
      if (left) trimHead(c, df, d.mode !== 'ripple');
      else c.len += df;
      fitFades(c);
      if (!other) continue;
      if (left) other.len += df;
      else trimHead(other, df, true);
      fitFades(other);
    }
    if (d.mode === 'ripple') shiftFrom(s, oldEnd, left ? -df : df, d.ids);
  }

  private applySlip(s: Sequence, ids: Set<string>, dx: number): void {
    const df = Math.round(dx / this.pxPerFrame);
    for (const c of s.clips) {
      if (!ids.has(c.id)) continue;
      const frames = mediaFrames(mediaRef(c.media), s.fps);
      if (!Number.isFinite(frames)) continue;
      const step = stepOf(c);
      const used = (c.len - 1) * Math.abs(step);
      const lo = step < 0 ? used : 0;
      const hi = step < 0 ? frames - 1 : frames - 1 - used;
      c.offset = clamp(c.offset - df * (step || 1), lo, Math.max(lo, hi));
    }
  }

  /** Where a media item dragged from the bin would land. */
  private dropTarget(clientX: number, clientY: number, ref: MediaRef): (Ghost & { video: number; audio: number }) | null {
    const r = this.canvas.getBoundingClientRect();
    if (clientX < r.left || clientX > r.right || clientY < r.top - 40 || clientY > r.bottom + 40) return null;
    const seq = store.seq;
    const rows = this.rows();
    const row = rows[clamp(this.rowAt(clientY - r.top), 0, rows.length - 1)];
    const lane = tracksOf(seq, row.kind).indexOf(row);
    const video = row.kind === 'video' ? lane : 0;
    const audio = row.kind === 'audio' ? lane : Math.min(lane, tracksOf(seq, 'audio').length - 1);
    const fps = seq.clips.length === 0 && seq.autoSize && ref.kind === 'video' && ref.fps ? ref.fps : seq.fps;
    const len = ref.kind === 'image' ? Math.round(STILL_SECONDS * fps) : mediaFrames(ref, fps);
    let frame = Math.max(0, Math.round(this.frameAt(clientX - r.left)));
    const none = new Set<string>();
    const byStart = this.snapFrame(frame, seq, none);
    if (this.snapLine !== null) {
      frame = byStart;
    } else if (Number.isFinite(len)) {
      const byEnd = this.snapFrame(frame + len, seq, none);
      if (this.snapLine !== null) frame = Math.max(0, byEnd - len);
    }
    const ghostRows: number[] = [];
    if (ref.hasVideo) ghostRows.push(rows.indexOf(tracksOf(seq, 'video')[video]));
    if (ref.hasAudio) ghostRows.push(rows.indexOf(tracksOf(seq, 'audio')[Math.max(0, audio)]));
    return { frame, len, rows: ghostRows, video, audio: Math.max(0, audio) };
  }

  mediaDragOver(clientX: number, clientY: number, ref: MediaRef): void {
    this.ghost = this.dropTarget(clientX, clientY, ref);
    this.invalidate();
  }

  mediaDrop(clientX: number, clientY: number, ref: MediaRef, insert = false): boolean {
    const target = this.dropTarget(clientX, clientY, ref);
    this.ghost = null;
    this.snapLine = null;
    this.invalidate();
    if (!target) return false;
    let ids: string[] = [];
    store.edit((s) => {
      ids = placeMedia(s, { media: ref, frame: target.frame, videoTrack: target.video, audioTrack: target.audio, insert });
    });
    store.select(ids);
    return true;
  }

  private draw(): void {
    const { ctx, width: w, height: hgt } = this;
    const seq = store.seq;
    const col = this.colors;
    const dpr = devicePixelRatio || 1;
    const ppf = this.pxPerFrame;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, w, hgt);

    const rows = this.rows(seq);
    rows.forEach((track, i) => {
      const y = RULER_H + i * TRACK_H;
      ctx.fillStyle = i % 2 ? col.panel : col['panel-2'];
      ctx.fillRect(0, y, w, TRACK_H);
      ctx.fillStyle = col.border;
      ctx.fillRect(0, y + TRACK_H - 1, w, track.kind === 'video' && rows[i + 1]?.kind === 'audio' ? 2 : 1);
    });

    this.drawRuler(seq);

    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const clip of seq.clips) {
      const row = rows.findIndex((tr) => tr.id === clip.track);
      if (row < 0) continue;
      const x = clip.start * ppf - this.scrollX;
      const cw = clip.len * ppf;
      if (x > w || x + cw < 0) continue;
      this.drawClip(clip, rows[row], x, RULER_H + row * TRACK_H + 3, cw, TRACK_H - 7);
    }

    if (this.ghost) {
      ctx.fillStyle = col.accent;
      ctx.globalAlpha = 0.35;
      for (const row of this.ghost.rows) {
        ctx.fillRect(this.ghost.frame * ppf - this.scrollX, RULER_H + row * TRACK_H + 3, this.ghost.len * ppf, TRACK_H - 7);
      }
      ctx.globalAlpha = 1;
    }
    const d = this.drag;
    if (d?.kind === 'marquee') {
      ctx.strokeStyle = col.accent;
      ctx.fillStyle = col.accent;
      ctx.globalAlpha = 0.15;
      ctx.fillRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
      ctx.globalAlpha = 1;
      ctx.strokeRect(d.x0 + 0.5, d.y0 + 0.5, d.x1 - d.x0, d.y1 - d.y0);
    }
    if (this.snapLine !== null) {
      const x = Math.round(this.snapLine * ppf - this.scrollX) + 0.5;
      ctx.strokeStyle = col.text;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, RULER_H);
      ctx.lineTo(x, hgt);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const px = Math.round(player.frame * ppf - this.scrollX) + 0.5;
    ctx.strokeStyle = col.accent;
    ctx.fillStyle = col.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, hgt);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px - 6, 0);
    ctx.lineTo(px + 6, 0);
    ctx.lineTo(px + 6, 8);
    ctx.lineTo(px, 14);
    ctx.lineTo(px - 6, 8);
    ctx.closePath();
    ctx.fill();
  }

  private drawRuler(seq: Sequence): void {
    const { ctx, width: w } = this;
    const col = this.colors;
    const ppf = this.pxPerFrame;
    ctx.fillStyle = col.panel;
    ctx.fillRect(0, 0, w, RULER_H);
    if (seq.inPoint !== null || seq.outPoint !== null) {
      const a = (seq.inPoint ?? 0) * ppf - this.scrollX;
      const b = (seq.outPoint ?? seqEnd(seq)) * ppf - this.scrollX;
      ctx.fillStyle = col.accent;
      ctx.globalAlpha = 0.28;
      ctx.fillRect(a, 0, b - a, RULER_H);
      ctx.globalAlpha = 1;
    }
    const fps = Math.max(1, Math.round(seq.fps));
    const steps = [1, 2, 5, 10, fps, fps * 2, fps * 5, fps * 10, fps * 30, fps * 60, fps * 120, fps * 300, fps * 600, fps * 1800, fps * 3600];
    const step = steps.find((s) => s * ppf >= 90) ?? steps[steps.length - 1];
    const minor = step / (step % 5 === 0 ? 5 : step % 2 === 0 ? 2 : 1);
    ctx.font = '10px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillStyle = col.muted;
    ctx.strokeStyle = col.border;
    const first = Math.floor(this.scrollX / ppf / minor) * minor;
    ctx.beginPath();
    for (let f = first; f * ppf - this.scrollX < w; f += minor) {
      const x = Math.round(f * ppf - this.scrollX) + 0.5;
      const major = f % step === 0;
      ctx.moveTo(x, major ? 4 : RULER_H - 6);
      ctx.lineTo(x, RULER_H);
      if (major) ctx.fillText(formatTimecode(f, seq.fps), x + 4, 4);
    }
    ctx.stroke();
    for (const m of seq.markers) {
      const x = (m.frame + 0.5) * ppf - this.scrollX;
      if (x < -80 || x > w + MARKER_W) continue;
      ctx.fillStyle = MARKER_COLOURS[m.color];
      ctx.beginPath();
      ctx.moveTo(x - MARKER_W, RULER_H - 15);
      ctx.lineTo(x + MARKER_W, RULER_H - 15);
      ctx.lineTo(x + MARKER_W, RULER_H - 8);
      ctx.lineTo(x, RULER_H - 1);
      ctx.lineTo(x - MARKER_W, RULER_H - 8);
      ctx.closePath();
      ctx.fill();
      if (m.name) ctx.fillText(m.name, x + MARKER_W + 3, RULER_H - 15);
    }
    ctx.fillStyle = col.border;
    ctx.fillRect(0, RULER_H - 1, w, 1);
  }

  private drawClip(clip: Clip, track: Track, x: number, y: number, w: number, hgt: number): void {
    const { ctx } = this;
    const col = this.colors;
    const seq = store.seq;
    const ppf = this.pxPerFrame;
    const item = media.get(clip.media);
    const kind = clip.title ? 'title' : clip.adjust ? 'adjust' : clip.nest && track.kind === 'video' ? 'nest' : track.kind === 'audio' ? 'audio' : item?.ref.kind === 'image' ? 'image' : 'video';
    const selected = store.selection.has(clip.id);
    const broken = clip.nest ? !store.nests[clip.nest] : !!clip.media && (!item || item.status === 'error' || item.status === 'offline');
    const x0 = Math.max(x, -4);
    const x1 = Math.min(x + w, this.width + 4);
    const step = stepOf(clip);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y, Math.max(1, w - 1), hgt, 4);
    ctx.fillStyle = broken ? col.danger : col[`clip-${kind}`];
    ctx.globalAlpha = track.muted ? 0.4 : selected ? 1 : 0.82;
    ctx.fill();
    ctx.clip();

    let textX = x0 + 6;
    if (kind !== 'audio' && item?.thumb && w > 30) {
      const tw = (hgt * item.thumb.width) / item.thumb.height;
      ctx.drawImage(item.thumb, x, y, tw, hgt);
      if (x + tw > x0) textX = Math.max(textX, x + tw + 6);
    }
    if (kind === 'audio' && item?.peaks && step !== 0) {
      const peaks = item.peaks;
      const mid = y + hgt / 2;
      const level = envelope(seq, clip);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.globalAlpha = track.muted ? 0.4 : 1;
      ctx.beginPath();
      const frameAt = (px: number) => (px + this.scrollX) / ppf;
      const bucketAt = (px: number) => Math.floor((((frameAt(px) - clip.start) * step + clip.offset) / seq.fps) * PEAKS_PER_SEC);
      for (let px = Math.floor(x0); px < x1; px++) {
        const p = bucketAt(px);
        const q = bucketAt(px + 1);
        const b0 = Math.min(p, q);
        const b1 = Math.max(b0 + 1, Math.max(p, q));
        let peak = 0;
        const stride = Math.max(1, Math.floor((b1 - b0) / 32));
        for (let b = b0; b < b1; b += stride) if (peaks[b] > peak) peak = peaks[b];
        const v = Math.max(0.5, peak * (hgt / 2 - 2) * Math.min(1.5, level(frameAt(px))));
        ctx.moveTo(px + 0.5, mid - v);
        ctx.lineTo(px + 0.5, mid + v);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (w > 40) {
      let label = clip.title ? clip.title.text.split('\n')[0] : clip.adjust ? t('adjust.name')
        : clip.nest ? store.nests[clip.nest]?.name ?? t('media.missing') : item?.ref.name ?? t('media.missing');
      if (clip.freeze) label += ` · ${t('inspector.freeze')}`;
      else if (clip.speed !== 100 || clip.reverse) label += ` · ${clip.reverse ? '-' : ''}${clip.speed}%`;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(textX - 4, y + 2, Math.min(ctx.measureText(label).width + 8, x1 - textX + 2), 15);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, textX, y + 10);
    }
    ctx.fillStyle = '#fff';
    for (const f of keyFrames(clip)) {
      if (f < 0 || f >= clip.len) continue;
      const kx = x + (f + 0.5) * ppf;
      const ky = y + hgt - 6;
      ctx.beginPath();
      ctx.moveTo(kx, ky - 4);
      ctx.lineTo(kx + 4, ky);
      ctx.lineTo(kx, ky + 4);
      ctx.lineTo(kx - 4, ky);
      ctx.fill();
    }
    ctx.restore();

    // Transitions: a ramp from where the blend starts to where it ends.
    const ramp = (a: number, b: number, rising: boolean) => {
      const xa = a * ppf - this.scrollX;
      const xb = b * ppf - this.scrollX;
      ctx.fillStyle = 'rgba(255,255,255,0.32)';
      ctx.beginPath();
      ctx.moveTo(xa, y + hgt);
      ctx.lineTo(xb, y + hgt);
      ctx.lineTo(rising ? xb : xa, y + hgt - 14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.beginPath();
      ctx.moveTo(xa, rising ? y + hgt : y + hgt - 14);
      ctx.lineTo(xb, rising ? y + hgt - 14 : y + hgt);
      ctx.stroke();
    };
    const head = headSpan(seq, clip);
    const tail = tailSpan(seq, clip);
    if (head) ramp(head.a, head.b, true);
    if (tail && !tail.other) ramp(tail.a, tail.b, false);

    if (kind === 'audio' && w >= FADE_MIN_CLIP_PX) {
      const xi = x + clip.fadeIn * ppf;
      const xo = x + w - clip.fadeOut * ppf;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      if (clip.fadeIn > 0) {
        ctx.moveTo(x, y + hgt);
        ctx.lineTo(xi, y + FADE_HANDLE_Y);
      }
      if (clip.fadeOut > 0) {
        ctx.moveTo(xo, y + FADE_HANDLE_Y);
        ctx.lineTo(x + w, y + hgt);
      }
      ctx.stroke();
      ctx.fillStyle = '#fff';
      for (const hx of [xi, xo]) {
        ctx.beginPath();
        ctx.arc(hx, y + FADE_HANDLE_Y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    if (selected) {
      ctx.strokeStyle = col.text;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, Math.max(1, w - 2), hgt - 2, 4);
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  }
}

function mediaRef(id: string): MediaRef | undefined {
  return media.get(id)?.ref;
}

export const timeline = new Timeline();

export function toggleSnapping(): void {
  setSetting('snapping', !settings.snapping);
  timeline.refreshToolbar();
}
