import { openAboutDialog, openExportDialog, openMarkerDialog, openProjectSettingsDialog, openSettingsDialog } from './dialogs';
import { t } from './i18n';
import { Command, register } from './keys';
import { luts } from './luts';
import { media } from './media';
import {
  Clip, Project, TrackKind, addTrack, carve, clipEnd, cloneClip, copyLook, editPoints, nestClips, nestUses, insertGap, keyFrames, neighbour, newProject, closeRange, isLocked, withGrouped, Track,
  normalizeProject, placeAdjustment, placeMedia, placeSubtitle, placeTitle, removeClips, rippleDelete, rippleRange, seqEnd, setReverse, splitAt, trackById,
  subtitles, uid,
  withLinked,
} from './model';
import {
  Picked, autosavePath, baseName, fileExists, isTauri, pickLut, pickMedia, pickProject, pickSavePath, pickSequenceFrame, pickTextFile,
  readText, removeFile, takeProject, writeText,
} from './platform';
import { player } from './player';
import { bin, inspector } from './panels';
import { scopes } from './scopes';
import { setSetting, settings } from './settings';
import { formatSrt, parseSrt } from './srt';
import { store } from './store';
import { timeline, toggleSnapping } from './timeline';
import { choiceDialog, toast } from './ui';

const AUTOSAVE_MS = 30_000;
let clipboard: Clip[] = [];

const selected = () => new Set(store.selection);

async function autosaveFile(): Promise<string | null> {
  if (!isTauri) return null;
  return store.path ? `${store.path}.autosave` : await autosavePath();
}

/** Autosaves this session wrote or restored. Any other one may be the only copy of someone's work. */
const ownAutosaves = new Set<string>();

async function removeAutosave(file: string | null): Promise<void> {
  if (file && ownAutosaves.delete(file)) await removeFile(file).catch(() => {});
}

let discardQuestion: Promise<boolean> | null = null;

/**
 * Asks what to do with unsaved changes. Returns true when the project may be closed. While the question is
 * open, asking again waits for the same answer instead of opening it a second time.
 */
function confirmDiscard(): Promise<boolean> {
  if (!store.dirty) return Promise.resolve(true);
  discardQuestion ??= (async () => {
    try {
      const answer = await choiceDialog(t('confirm.unsavedTitle'), t('confirm.unsaved'), [
        { id: 'cancel', label: t('common.cancel'), icon: 'close' },
        { id: 'discard', label: t('confirm.discard'), icon: 'trash' },
        { id: 'save', label: t('cmd.file.save'), icon: 'save', primary: true },
      ]);
      return answer === 'save' ? await saveProject() : answer === 'discard';
    } finally {
      discardQuestion = null;
    }
  })();
  return discardQuestion;
}

/** Offers an autosave left by a crash. Closing the question without an answer keeps the file for next time. */
function askRestore(file: string): Promise<'restore' | 'discard' | null> {
  ownAutosaves.delete(file);
  return choiceDialog(t('confirm.restoreTitle'), t('confirm.restore'), [
    { id: 'discard', label: t('confirm.restoreNo'), icon: 'trash' },
    { id: 'restore', label: t('confirm.restoreYes'), icon: 'check', primary: true },
  ]);
}

export function parseProject(text: string): Project {
  const data = JSON.parse(text) as Project;
  if (data?.app !== 'kesit' || !data.seq || !Array.isArray(data.media)) throw new Error(t('project.invalid'));
  return normalizeProject(data);
}

async function loadProject(text: string, path: string | null, dirty = false): Promise<void> {
  store.load(parseProject(text), path);
  if (dirty) {
    store.touch();
    const file = await autosaveFile();
    if (file) ownAutosaves.add(file);
  }
  if (path) setSetting('lastProject', path);
  await media.restore();
}

/** Opens a project file, offering its autosave when one is left over from a crash. */
export async function openProjectPath(path: string): Promise<void> {
  const backup = `${path}.autosave`;
  if (await fileExists(backup)) {
    const answer = await askRestore(backup);
    if (answer === 'restore') {
      await loadProject(await readText(backup), path, true);
      return;
    }
    if (answer === 'discard') await removeFile(backup).catch(() => {});
  }
  await loadProject(await readText(path), path);
}

let openingRequest = false;

/** Opens the project another start of the program handed over, after asking about unsaved changes. */
export async function openRequested(): Promise<void> {
  // The question about unsaved changes stays the only one; it leads to whichever project was asked for last.
  if (openingRequest) return;
  openingRequest = true;
  try {
    if (!(await confirmDiscard())) {
      await takeProject();
      return;
    }
    const path = await takeProject();
    if (path) await openProjectPath(path);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
  } finally {
    openingRequest = false;
  }
}

async function newProjectAction(): Promise<void> {
  if (!(await confirmDiscard())) return;
  store.load(newProject(), null);
  setSetting('lastProject', null);
  await media.restore();
}

async function openProjectAction(): Promise<void> {
  if (!(await confirmDiscard())) return;
  try {
    if (isTauri) {
      const picked = await pickProject(t('project.fileType'));
      if (picked?.path) await openProjectPath(picked.path);
    } else {
      const picked = await pickProject(t('project.fileType'));
      if (picked) await loadProject(picked.text, null);
    }
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
  }
}

export async function saveProject(saveAs = false): Promise<boolean> {
  try {
    let path = store.path;
    if (!path || saveAs) {
      path = await pickSavePath(path ? baseName(path) : `${t('top.untitled')}.kesit`, t('project.fileType'), 'kesit');
      if (!path) return false;
    }
    const old = await autosaveFile();
    await writeText(path, JSON.stringify(store.project));
    await removeAutosave(old);
    store.markSaved(isTauri ? path : null);
    if (isTauri) setSetting('lastProject', path);
    toast(t('project.saved'), 'info', { label: t('cmd.file.export'), icon: 'export', run: openExportDialog });
    return true;
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
    return false;
  }
}

async function autosave(): Promise<void> {
  if (!store.dirty) return;
  const file = await autosaveFile();
  if (!file) return;
  ownAutosaves.add(file);
  await writeText(file, JSON.stringify(store.project)).catch(() => {});
}

export async function importPicked(picked: Picked[]): Promise<void> {
  if (picked.length) await media.importPicked(picked);
}

async function importSequenceAction(): Promise<void> {
  if (!isTauri) {
    toast(t('media.sequenceDesktopOnly'), 'error');
    return;
  }
  const first = await pickSequenceFrame(t('media.imageType'));
  if (first) await media.importSequence(first, store.seq.fps);
}

function deleteSelection(ripple: boolean): void {
  const ids = selected();
  if (!ids.size) {
    if (timeline.gap) closeGap();
    return;
  }
  let blocked: Track | null = null;
  store.edit((s) => {
    if (ripple) blocked = rippleDelete(s, ids);
    else removeClips(s, ids);
  });
  if (blocked) toastBlocked(blocked);
}

const toastBlocked = (track: Track) => toast(t('gap.blocked', { track: timeline.trackLabel(track) }), 'error');

/** Closes the gap that was clicked, or else the one under the playhead on the lowest open video track. */
function closeGap(): void {
  const gap = timeline.gap ?? timeline.gapAt(store.seq.tracks.find((x) => x.kind === 'video' && !x.locked)?.id ?? '', player.frame);
  if (!gap) return;
  let blocked: Track | null = null;
  store.edit((s) => {
    blocked = closeRange(s, gap.a, gap.b);
  });
  if (blocked) toastBlocked(blocked);
  else timeline.gap = null;
  timeline.invalidate();
}

/** Cuts the selected clips under the playhead, or every clip under it when none of them is selected. */
function splitAtPlayhead(all = false): void {
  const frame = player.frame;
  store.edit((s) => {
    const under = s.clips.filter((c) => c.start < frame && frame < clipEnd(c));
    const picked = all ? [] : under.filter((c) => store.selection.has(c.id));
    splitAt(s, picked.length ? withLinked(s, picked.map((c) => c.id)) : under.map((c) => c.id), frame);
  });
}

/** Q and W: cut from the nearest edit to the playhead and close the gap. */
function rippleTrim(side: 'prev' | 'next'): void {
  const frame = player.frame;
  const under = store.seq.clips.filter((c) => c.start < frame && frame < clipEnd(c) && !isLocked(store.seq, c.track));
  if (!under.length) return;
  if (side === 'prev') {
    const from = Math.max(...under.map((c) => c.start));
    store.edit((s) => rippleRange(s, from, frame));
    player.seek(from);
  } else {
    const to = Math.min(...under.map(clipEnd));
    store.edit((s) => rippleRange(s, frame, to));
  }
}

function copySelection(cut: boolean): void {
  const ids = selected();
  if (!ids.size) return;
  clipboard = store.seq.clips.filter((c) => ids.has(c.id)).map((c) => cloneClip(c));
  if (cut) store.edit((s) => removeClips(s, ids));
}

/** Puts the copied clips at the playhead on their own tracks, over what is there or, as an insert, in front of it. */
function paste(insert = false): void {
  if (!clipboard.length) return;
  const frame = player.frame;
  const first = Math.min(...clipboard.map((c) => c.start));
  const relink = new Map<string, string>();
  let ids: string[] = [];
  let end = frame;
  store.edit((s) => {
    const fresh = clipboard
      .filter((c) => trackById(s, c.track) && !isLocked(s, c.track) && (c.media ? media.get(c.media) : !c.nest || store.nests[c.nest]))
      // A nested sequence cannot be put inside itself.
      .filter((c) => !c.nest || !store.openNests.some((open) => nestUses(store.nests, c.nest, open)))
      .map((c) => {
        if (c.link && !relink.has(c.link)) relink.set(c.link, uid());
        if (c.group && !relink.has(c.group)) relink.set(c.group, uid());
        return cloneClip(c, { id: uid(), start: c.start - first + frame, link: c.link ? relink.get(c.link)! : null, group: c.group ? relink.get(c.group)! : null });
      });
    if (!fresh.length) return;
    const keep = new Set(fresh.map((c) => c.id));
    end = Math.max(...fresh.map(clipEnd));
    if (insert) insertGap(s, frame, end - frame);
    for (const c of fresh) carve(s, c.track, c.start, clipEnd(c), keep);
    s.clips.push(...fresh);
    ids = [...keep];
  });
  if (!ids.length) return;
  store.select(ids);
  player.seek(end);
}

/** Gives the selected video clips the picture settings of the copied one. */
function pasteAttributes(): void {
  const from = clipboard.find((c) => trackById(store.seq, c.track)?.kind === 'video');
  const ids = selected();
  if (!from || !ids.size) return;
  store.edit((s) => {
    for (const c of s.clips) if (ids.has(c.id) && trackById(s, c.track)?.kind === 'video') copyLook(from, c);
  });
}

function toggleLink(): void {
  const ids = selected();
  if (!ids.size) return;
  store.edit((s) => {
    const clips = s.clips.filter((c) => ids.has(c.id));
    if (clips.some((c) => c.link)) {
      clips.forEach((c) => (c.link = null));
    } else if (clips.length > 1) {
      const link = uid();
      clips.forEach((c) => (c.link = link));
    }
  });
}

/** Holds the selected clips together, or lets them go when they are one group already. */
function toggleGroup(): void {
  const ids = selected();
  const clips = store.seq.clips.filter((c) => ids.has(c.id));
  if (!clips.length) return;
  const together = !!clips[0].group && clips.every((c) => c.group === clips[0].group);
  if (clips.length < 2 && !together) {
    toast(t('group.needTwo'), 'error');
    return;
  }
  const group = together ? null : uid();
  store.edit((s) => {
    for (const c of s.clips) if (ids.has(c.id)) c.group = group;
  });
  toast(t(together ? 'group.off' : 'group.on', { count: clips.length }));
}

/** Collapses every track, or opens them all when none is left to collapse. */
function toggleAllTracks(): void {
  const { tracks } = store.seq;
  store.collapse(tracks, tracks.some((x) => !x.collapsed));
}

function addSelectedMedia(insert = false): void {
  const item = bin.selected ? media.get(bin.selected) : undefined;
  if (!item || item.status !== 'ready') return;
  let ids: string[] = [];
  store.edit((s) => {
    ids = placeMedia(s, { media: item.ref, frame: player.frame, videoTrack: 0, audioTrack: 0, insert });
  });
  store.select(ids);
  const placed = store.seq.clips.find((c) => c.id === ids[0]);
  if (placed) player.seek(clipEnd(placed));
}

function addTitle(): void {
  let id = '';
  store.edit((s) => {
    id = placeTitle(s, player.frame, t('title.default'));
  });
  store.select([id]);
}

/** Puts the subtitles of SubRip text on the subtitle track. Returns how many there were. */
export function importSrtText(text: string): number {
  const cues = parseSrt(text);
  if (!cues.length) return 0;
  store.edit((s) => {
    cues.forEach((cue, i) => {
      const start = Math.round(cue.start * s.fps);
      // A subtitle ends where the next one starts at the latest.
      const end = Math.min(Math.round(cue.end * s.fps), cues[i + 1] ? Math.round(cues[i + 1].start * s.fps) : Infinity);
      if (end > start) placeSubtitle(s, { start, len: end - start, text: cue.text });
    });
  });
  return cues.length;
}

/** The subtitles of the sequence as SubRip text. */
export function srtText(): string {
  const { fps } = store.seq;
  return formatSrt(subtitles(store.seq).map((s) => ({ start: s.start / fps, end: (s.start + s.len) / fps, text: s.text })));
}

async function importSubtitles(): Promise<void> {
  const picked = await pickTextFile(t('subs.fileType'), 'srt');
  if (!picked) return;
  const count = importSrtText(picked.text);
  toast(count ? t('subs.imported', { count }) : t('subs.invalid'), count ? 'info' : 'error');
}

async function exportSubtitles(): Promise<void> {
  if (!subtitles(store.seq).length) {
    toast(t('subs.none'), 'error');
    return;
  }
  const name = `${store.path ? baseName(store.path).replace(/\.kesit$/i, '') : t('top.untitled')}.srt`;
  const path = await pickSavePath(name, t('subs.fileType'), 'srt');
  if (!path) return;
  try {
    await writeText(path, srtText());
    toast(t('subs.saved'));
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
  }
}

/** Adds a two-second subtitle at the playhead and puts the cursor in its text. */
function addSubtitle(): void {
  let id = '';
  store.edit((s) => {
    id = placeSubtitle(s, { start: player.frame, len: Math.round(2 * s.fps), text: t('subs.default') });
  });
  store.select([id]);
  inspector.focus('title', 'title.text');
}

/** Playhead positions to go back to, one per open nested sequence. */
const returnTo: number[] = [];

/** Puts the selected clips into a sequence of their own, shown by one clip in their place. */
function nestSelection(): void {
  const ids = withGrouped(store.seq, store.selection);
  if (!ids.size) return;
  let made: string[] = [];
  store.edit((s, root) => {
    made = nestClips(s, root, ids, t('nest.name', { n: Object.keys(root.nests ?? {}).length + 1 }));
  });
  store.select(made);
}

/** Opens the nested sequence of the selected clip, with the playhead on the same picture. */
function openNest(): void {
  const clip = store.seq.clips.find((c) => store.selection.has(c.id) && c.nest);
  if (!clip) return;
  const at = player.frame;
  if (!store.enter(clip.nest)) return;
  returnTo.length = store.openNests.length - 1;
  returnTo.push(at);
  player.seek(Math.max(0, Math.round(at - clip.start + clip.offset)));
}

function closeNest(): void {
  if (!store.leave()) return;
  player.seek(returnTo.pop() ?? 0);
}

function addAdjustment(): void {
  let id = '';
  store.edit((s) => {
    id = placeAdjustment(s, player.frame);
  });
  store.select([id]);
}

/** The selected clips of one kind, or the ones under the playhead when nothing of that kind is selected. */
function targets(kind: TrackKind): Clip[] {
  const seq = store.seq;
  const frame = player.frame;
  const ofKind = seq.clips.filter((c) => trackById(seq, c.track)?.kind === kind && !isLocked(seq, c.track));
  const picked = ofKind.filter((c) => store.selection.has(c.id));
  return picked.length ? picked : ofKind.filter((c) => c.start <= frame && frame <= clipEnd(c));
}

/** Puts the default transition on whichever end of each clip is closer to the playhead. */
function addTransition(kind: TrackKind): void {
  const ids = new Set(targets(kind).map((c) => c.id));
  const frame = player.frame;
  store.edit((s) => {
    const transition = () => ({ kind: kind === 'video' ? 'dissolve' as const : 'crossfade' as const, len: Math.round(s.fps) });
    for (const c of s.clips.filter((x) => ids.has(x.id))) {
      const next = neighbour(s, c, 1);
      if (frame - c.start <= clipEnd(c) - frame) c.transIn = transition();
      else if (next) next.transIn = transition();
      else c.transOut = transition();
    }
  });
}

function toggleReverse(): void {
  const ids = selected();
  store.edit((s) => {
    for (const c of s.clips) if (ids.has(c.id) && c.media) setReverse(c, !c.reverse);
  });
}

/** Holds the frame under the playhead for the rest of the clip. The sound plays on. */
function freezeFrame(): void {
  const frame = player.frame;
  const ids = new Set(targets('video').map((c) => c.id));
  store.edit((s) => {
    for (const c of s.clips) if (ids.has(c.id) && c.start === frame && c.media) c.freeze = true;
    for (const right of splitAt(s, ids, frame)) if (right.media) right.freeze = true;
  });
}

async function loadLut(): Promise<void> {
  const picked = await pickLut(t('colour.lutType'));
  if (!picked) return;
  try {
    luts.add(picked.key, picked.text);
  } catch {
    toast(t('colour.lutInvalid'), 'error');
    return;
  }
  const ids = new Set(targets('video').map((c) => c.id));
  store.edit((s) => {
    for (const c of s.clips) if (ids.has(c.id)) c.lut = picked.key;
  });
}

function gotoKey(direction: 1 | -1): void {
  const seq = store.seq;
  const frame = player.frame;
  const clips = store.selection.size ? seq.clips.filter((c) => store.selection.has(c.id)) : seq.clips;
  const frames = clips.flatMap((c) => keyFrames(c).filter((f) => f >= 0 && f < c.len).map((f) => c.start + f)).sort((p, q) => p - q);
  const next = direction > 0 ? frames.find((f) => f > frame) : frames.reverse().find((f) => f < frame);
  if (next !== undefined) player.seek(next);
}

function gotoEdit(direction: 1 | -1): void {
  const points = editPoints(store.seq);
  const frame = player.frame;
  const next = direction > 0 ? points.find((p) => p > frame) : [...points].reverse().find((p) => p < frame);
  if (next !== undefined) player.seek(next);
}

function step(frames: number): void {
  player.pause();
  player.seek(player.frame + frames);
}

/** Sets or clears the marked range. The out point is stored as the frame after the last one in the range. */
function mark(which: 'in' | 'out' | 'clear' | 'clearIn' | 'clearOut'): void {
  const frame = player.frame;
  store.edit((s) => {
    if (which !== 'in' && which !== 'out') {
      if (which !== 'clearOut') s.inPoint = null;
      if (which !== 'clearIn') s.outPoint = null;
    } else if (which === 'in') {
      s.inPoint = frame;
      if (s.outPoint !== null && s.outPoint <= frame) s.outPoint = null;
    } else {
      s.outPoint = frame + 1;
      if (s.inPoint !== null && s.inPoint > frame) s.inPoint = null;
    }
  });
}

/** Puts a marker at the playhead. On a frame that already has one it opens that marker instead. */
function addMarker(): void {
  const frame = player.frame;
  const there = store.seq.markers.find((m) => m.frame === frame);
  if (there) {
    openMarkerDialog(there.id);
    return;
  }
  store.edit((s) => {
    s.markers.push({ id: uid(), frame, name: '', color: 'green' });
    s.markers.sort((p, q) => p.frame - q.frame);
  });
}

function gotoMarker(direction: 1 | -1): void {
  const frames = store.seq.markers.map((m) => m.frame);
  const frame = player.frame;
  const next = direction > 0 ? frames.find((f) => f > frame) : frames.reverse().find((f) => f < frame);
  if (next !== undefined) player.seek(next);
}

function clearMarkers(all: boolean): void {
  const frame = player.frame;
  if (!store.seq.markers.some((m) => all || m.frame === frame)) return;
  store.edit((s) => {
    s.markers = all ? [] : s.markers.filter((m) => m.frame !== frame);
  });
}

function gotoMark(which: 'in' | 'out'): void {
  const { inPoint, outPoint } = store.seq;
  if (which === 'in' && inPoint !== null) player.seek(inPoint);
  if (which === 'out' && outPoint !== null) player.seek(outPoint - 1);
}

export function registerCommands(): void {
  const c = (id: string, group: Command['group'], icon: Command['icon'], keys: string, fn: () => unknown): Command =>
    ({ id, group, icon, keys, run: () => void fn() });
  register([
    c('file.new', 'file', 'new', 'Ctrl+KeyN', newProjectAction),
    c('file.open', 'file', 'open', 'Ctrl+KeyO', openProjectAction),
    c('file.save', 'file', 'save', 'Ctrl+KeyS', () => saveProject()),
    c('file.saveAs', 'file', 'saveAs', 'Ctrl+Shift+KeyS', () => saveProject(true)),
    c('file.import', 'file', 'import', 'Ctrl+KeyI', async () => importPicked(await pickMedia(t('media.fileType')))),
    c('file.importSequence', 'file', 'sequence', '', importSequenceAction),
    c('file.export', 'file', 'export', 'Ctrl+KeyM', openExportDialog),
    c('app.projectSettings', 'file', 'project', '', openProjectSettingsDialog),
    c('app.settings', 'file', 'settings', 'Ctrl+Comma', openSettingsDialog),
    c('app.about', 'file', 'info', '', openAboutDialog),

    c('edit.undo', 'edit', 'undo', 'Ctrl+KeyZ', () => store.undo()),
    c('edit.redo', 'edit', 'redo', 'Ctrl+Shift+KeyZ', () => store.redo()),
    c('edit.cut', 'edit', 'razor', 'Ctrl+KeyX', () => copySelection(true)),
    c('edit.copy', 'edit', 'copy', 'Ctrl+KeyC', () => copySelection(false)),
    c('edit.paste', 'edit', 'paste', 'Ctrl+KeyV', () => paste()),
    c('edit.pasteInsert', 'edit', 'pasteInsert', 'Ctrl+Shift+KeyV', () => paste(true)),
    c('edit.pasteAttributes', 'edit', 'pasteLook', 'Ctrl+Alt+KeyV', pasteAttributes),
    c('edit.delete', 'edit', 'trash', 'Delete', () => deleteSelection(false)),
    c('edit.rippleDelete', 'edit', 'trash', 'Shift+Delete', () => deleteSelection(true)),
    c('edit.selectAll', 'edit', 'check', 'Ctrl+KeyA', () => store.select(store.seq.clips.filter((x) => !isLocked(store.seq, x.track)).map((x) => x.id))),
    c('edit.deselect', 'edit', 'close', 'Ctrl+Shift+KeyA', () => store.select([])),
    c('edit.split', 'edit', 'split', 'Ctrl+KeyK', () => splitAtPlayhead()),
    c('edit.splitAll', 'edit', 'split', 'Ctrl+Shift+KeyK', () => splitAtPlayhead(true)),
    c('edit.rippleTrimPrev', 'edit', 'ripple', 'KeyQ', () => rippleTrim('prev')),
    c('edit.rippleTrimNext', 'edit', 'ripple', 'KeyW', () => rippleTrim('next')),
    c('edit.link', 'edit', 'link', 'Ctrl+KeyL', toggleLink),
    c('clip.group', 'edit', 'group', 'Ctrl+KeyG', toggleGroup),
    c('edit.closeGap', 'edit', 'ripple', '', closeGap),
    c('clip.addToTimeline', 'edit', 'addToTimeline', 'Period', () => addSelectedMedia()),
    c('clip.insertToTimeline', 'edit', 'insert', 'Comma', () => addSelectedMedia(true)),
    c('track.addVideo', 'edit', 'plus', '', () => store.edit((s) => void addTrack(s, 'video'))),
    c('track.addAudio', 'edit', 'plus', '', () => store.edit((s) => void addTrack(s, 'audio'))),

    c('clip.addTitle', 'clip', 'title', 'Ctrl+KeyT', addTitle),
    c('clip.addAdjustment', 'clip', 'adjust', '', addAdjustment),
    c('subs.add', 'clip', 'subtitles', 'Ctrl+Alt+KeyC', addSubtitle),
    c('clip.nest', 'clip', 'nest', '', nestSelection),
    c('clip.openNest', 'clip', 'open', '', openNest),
    c('seq.back', 'clip', 'back', '', closeNest),
    c('subs.import', 'file', 'subtitles', '', importSubtitles),
    c('subs.export', 'file', 'subtitles', '', exportSubtitles),
    c('clip.videoTransition', 'clip', 'transition', 'Ctrl+KeyD', () => addTransition('video')),
    c('clip.audioTransition', 'clip', 'crossfade', 'Ctrl+Shift+KeyD', () => addTransition('audio')),
    c('clip.speed', 'clip', 'speed', 'Ctrl+KeyR', () => inspector.focus('speed', 'speed')),
    c('clip.reverse', 'clip', 'reverse', '', toggleReverse),
    c('clip.freezeFrame', 'clip', 'freeze', 'Ctrl+Shift+KeyF', freezeFrame),
    c('clip.loadLut', 'clip', 'lut', '', loadLut),
    c('key.prev', 'clip', 'keyPrev', 'Alt+ArrowLeft', () => gotoKey(-1)),
    c('key.next', 'clip', 'keyNext', 'Alt+ArrowRight', () => gotoKey(1)),

    c('tool.select', 'tools', 'select', 'KeyV', () => store.setTool('select')),
    c('tool.razor', 'tools', 'razor', 'KeyC', () => store.setTool('razor')),
    c('tool.ripple', 'tools', 'ripple', 'KeyB', () => store.setTool('ripple')),
    c('tool.roll', 'tools', 'roll', 'KeyN', () => store.setTool('roll')),
    c('tool.slip', 'tools', 'slip', 'KeyY', () => store.setTool('slip')),

    c('view.snap', 'view', 'snap', 'KeyS', toggleSnapping),
    c('view.zoomIn', 'view', 'zoomIn', 'Equal', () => timeline.zoomBy(1.4)),
    c('view.zoomOut', 'view', 'zoomOut', 'Minus', () => timeline.zoomBy(1 / 1.4)),
    c('view.zoomFit', 'view', 'zoomFit', 'Backslash', () => timeline.zoomFit()),
    c('view.tracksTaller', 'view', 'taller', 'Shift+Equal', () => timeline.scaleTracks(1.25)),
    c('view.tracksShorter', 'view', 'shorter', 'Shift+Minus', () => timeline.scaleTracks(1 / 1.25)),
    c('view.tracksFit', 'view', 'tracksFit', 'Shift+Backslash', () => timeline.fitTracks()),
    c('view.tracksCollapse', 'view', 'collapseAll', 'Shift+KeyC', toggleAllTracks),
    c('view.scopes', 'view', 'scopes', '', () => {
      scopes.toggle();
      player.invalidate();
    }),

    c('play.toggle', 'playback', 'play', 'Space', () => player.toggle()),
    c('play.forward', 'playback', 'play', 'KeyL', () => player.shuttle(1)),
    c('play.reverse', 'playback', 'play', 'KeyJ', () => player.shuttle(-1)),
    c('play.stop', 'playback', 'pause', 'KeyK', () => player.pause()),
    c('play.stepBack', 'playback', 'stepBack', 'ArrowLeft', () => step(-1)),
    c('play.stepForward', 'playback', 'stepForward', 'ArrowRight', () => step(1)),
    c('play.jumpBack', 'playback', 'stepBack', 'Shift+ArrowLeft', () => step(-5)),
    c('play.jumpForward', 'playback', 'stepForward', 'Shift+ArrowRight', () => step(5)),
    c('play.start', 'playback', 'toStart', 'Home', () => player.seek(0)),
    c('play.end', 'playback', 'toEnd', 'End', () => player.seek(seqEnd(store.seq))),
    c('play.prevEdit', 'playback', 'toStart', 'ArrowUp', () => gotoEdit(-1)),
    c('play.nextEdit', 'playback', 'toEnd', 'ArrowDown', () => gotoEdit(1)),

    c('mark.in', 'marks', 'stepBack', 'KeyI', () => mark('in')),
    c('mark.out', 'marks', 'stepForward', 'KeyO', () => mark('out')),
    c('mark.gotoIn', 'marks', 'toStart', 'Shift+KeyI', () => gotoMark('in')),
    c('mark.gotoOut', 'marks', 'toEnd', 'Shift+KeyO', () => gotoMark('out')),
    c('mark.clearIn', 'marks', 'close', 'Ctrl+Shift+KeyI', () => mark('clearIn')),
    c('mark.clearOut', 'marks', 'close', 'Ctrl+Shift+KeyO', () => mark('clearOut')),
    c('mark.clear', 'marks', 'close', 'Ctrl+Shift+KeyX', () => mark('clear')),
    c('marker.add', 'marks', 'marker', 'KeyM', addMarker),
    c('marker.next', 'marks', 'keyNext', 'Shift+KeyM', () => gotoMarker(1)),
    c('marker.prev', 'marks', 'keyPrev', 'Ctrl+Shift+KeyM', () => gotoMarker(-1)),
    c('marker.clear', 'marks', 'trash', 'Ctrl+Alt+KeyM', () => clearMarkers(false)),
    c('marker.clearAll', 'marks', 'trash', 'Ctrl+Shift+Alt+KeyM', () => clearMarkers(true)),
  ]);
}

/** Reopens the last project, or an unsaved session left behind by a crash. */
export async function restoreSession(): Promise<void> {
  if (!isTauri) return;
  try {
    const asked = await takeProject();
    if (asked) {
      await openProjectPath(asked);
      return;
    }
    if (settings.lastProject && (await fileExists(settings.lastProject))) {
      await openProjectPath(settings.lastProject);
      return;
    }
    const backup = await autosavePath();
    if (backup && (await fileExists(backup))) {
      const answer = await askRestore(backup);
      if (answer === 'restore') await loadProject(await readText(backup), null, true);
      else if (answer === 'discard') await removeFile(backup).catch(() => {});
    }
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
  }
}

export function startAutosave(): void {
  setInterval(() => void autosave(), AUTOSAVE_MS);
}

/** Asked when the window is closing. Returns false to keep it open. */
export async function confirmClose(): Promise<boolean> {
  if (!(await confirmDiscard())) return false;
  await removeAutosave(await autosaveFile());
  return true;
}
