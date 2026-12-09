import { openAboutDialog, openExportDialog, openProjectSettingsDialog, openSettingsDialog } from './dialogs';
import { t } from './i18n';
import { Command, register } from './keys';
import { media } from './media';
import {
  Clip, Project, addTrack, carve, clipEnd, editPoints, newProject, placeMedia, removeClips, rippleDelete, rippleRange,
  splitAt, trackById, uid, withLinked,
} from './model';
import {
  Picked, autosavePath, baseName, fileExists, isTauri, pickMedia, pickProject, pickSavePath, pickSequenceFrame, readText,
  removeFile, writeText,
} from './platform';
import { player } from './player';
import { bin } from './panels';
import { setSetting, settings } from './settings';
import { store } from './store';
import { timeline, toggleSnapping } from './timeline';
import { confirmDialog, toast } from './ui';

const AUTOSAVE_MS = 30_000;
let clipboard: Clip[] = [];

const selected = () => new Set(store.selection);

async function autosaveFile(): Promise<string | null> {
  if (!isTauri) return null;
  return store.path ? `${store.path}.autosave` : await autosavePath();
}

async function confirmDiscard(): Promise<boolean> {
  if (!store.dirty) return true;
  return confirmDialog(t('confirm.unsavedTitle'), t('confirm.unsaved'), t('confirm.discard'), t('confirm.cancel'), 'trash');
}

function parseProject(text: string): Project {
  const data = JSON.parse(text) as Project;
  if (data?.app !== 'kesit' || !data.seq || !Array.isArray(data.media)) throw new Error(t('project.invalid'));
  return data;
}

async function loadProject(text: string, path: string | null, dirty = false): Promise<void> {
  store.load(parseProject(text), path);
  if (dirty) store.touch();
  if (path) setSetting('lastProject', path);
  await media.restore();
}

/** Opens a project file, offering its autosave when one is left over from a crash. */
export async function openProjectPath(path: string): Promise<void> {
  const backup = `${path}.autosave`;
  if (await fileExists(backup)) {
    const restore = await confirmDialog(t('confirm.restoreTitle'), t('confirm.restore'), t('confirm.restoreYes'), t('confirm.restoreNo'));
    if (restore) {
      await loadProject(await readText(backup), path, true);
      return;
    }
    await removeFile(backup).catch(() => {});
  }
  await loadProject(await readText(path), path);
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
    if (old) await removeFile(old).catch(() => {});
    store.markSaved(isTauri ? path : null);
    if (isTauri) setSetting('lastProject', path);
    toast(t('project.saved'));
    return true;
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
    return false;
  }
}

async function autosave(): Promise<void> {
  if (!store.dirty) return;
  const file = await autosaveFile();
  if (file) await writeText(file, JSON.stringify(store.project)).catch(() => {});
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
  if (!ids.size) return;
  store.edit((s) => (ripple ? rippleDelete(s, ids) : removeClips(s, ids)));
}

function splitAtPlayhead(): void {
  const frame = player.frame;
  store.edit((s) => splitAt(s, store.selection.size ? withLinked(s, store.selection) : s.clips.map((c) => c.id), frame));
}

/** Q and W: cut from the nearest edit to the playhead and close the gap. */
function rippleTrim(side: 'prev' | 'next'): void {
  const frame = player.frame;
  const under = store.seq.clips.filter((c) => c.start < frame && frame < clipEnd(c));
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
  clipboard = store.seq.clips.filter((c) => ids.has(c.id)).map((c) => ({ ...c }));
  if (cut) store.edit((s) => removeClips(s, ids));
}

function paste(): void {
  if (!clipboard.length) return;
  const frame = player.frame;
  const first = Math.min(...clipboard.map((c) => c.start));
  const relink = new Map<string, string>();
  let ids: string[] = [];
  store.edit((s) => {
    const fresh = clipboard
      .filter((c) => trackById(s, c.track) && media.get(c.media))
      .map((c) => {
        if (c.link && !relink.has(c.link)) relink.set(c.link, uid());
        return { ...c, id: uid(), start: c.start - first + frame, link: c.link ? relink.get(c.link)! : null };
      });
    const keep = new Set(fresh.map((c) => c.id));
    for (const c of fresh) carve(s, c.track, c.start, clipEnd(c), keep);
    s.clips.push(...fresh);
    ids = [...keep];
  });
  store.select(ids);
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

function addSelectedMedia(): void {
  const item = bin.selected ? media.get(bin.selected) : undefined;
  if (!item || item.status !== 'ready') return;
  let ids: string[] = [];
  store.edit((s) => {
    ids = placeMedia(s, { media: item.ref, frame: player.frame, videoTrack: 0, audioTrack: 0 });
  });
  store.select(ids);
  const placed = store.seq.clips.find((c) => c.id === ids[0]);
  if (placed) player.seek(clipEnd(placed));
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

function mark(which: 'in' | 'out' | 'clear'): void {
  const frame = player.frame;
  store.edit((s) => {
    if (which === 'clear') {
      s.inPoint = s.outPoint = null;
    } else if (which === 'in') {
      s.inPoint = frame;
      if (s.outPoint !== null && s.outPoint <= frame) s.outPoint = null;
    } else {
      s.outPoint = frame;
      if (s.inPoint !== null && s.inPoint >= frame) s.inPoint = null;
    }
  });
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
    c('edit.paste', 'edit', 'paste', 'Ctrl+KeyV', paste),
    c('edit.delete', 'edit', 'trash', 'Delete', () => deleteSelection(false)),
    c('edit.rippleDelete', 'edit', 'trash', 'Shift+Delete', () => deleteSelection(true)),
    c('edit.selectAll', 'edit', 'check', 'Ctrl+KeyA', () => store.select(store.seq.clips.map((x) => x.id))),
    c('edit.deselect', 'edit', 'close', 'Ctrl+Shift+KeyA', () => store.select([])),
    c('edit.split', 'edit', 'split', 'Ctrl+KeyK', splitAtPlayhead),
    c('edit.rippleTrimPrev', 'edit', 'ripple', 'KeyQ', () => rippleTrim('prev')),
    c('edit.rippleTrimNext', 'edit', 'ripple', 'KeyW', () => rippleTrim('next')),
    c('edit.link', 'edit', 'link', 'Ctrl+KeyL', toggleLink),
    c('clip.addToTimeline', 'edit', 'addToTimeline', 'Period', addSelectedMedia),
    c('track.addVideo', 'edit', 'plus', '', () => store.edit((s) => void addTrack(s, 'video'))),
    c('track.addAudio', 'edit', 'plus', '', () => store.edit((s) => void addTrack(s, 'audio'))),

    c('tool.select', 'tools', 'select', 'KeyV', () => store.setTool('select')),
    c('tool.razor', 'tools', 'razor', 'KeyC', () => store.setTool('razor')),
    c('tool.ripple', 'tools', 'ripple', 'KeyB', () => store.setTool('ripple')),
    c('tool.slip', 'tools', 'slip', 'KeyY', () => store.setTool('slip')),

    c('view.snap', 'view', 'snap', 'KeyS', toggleSnapping),
    c('view.zoomIn', 'view', 'zoomIn', 'Equal', () => timeline.zoomBy(1.4)),
    c('view.zoomOut', 'view', 'zoomOut', 'Minus', () => timeline.zoomBy(1 / 1.4)),
    c('view.zoomFit', 'view', 'zoomFit', 'Backslash', () => timeline.zoomFit()),

    c('play.toggle', 'playback', 'play', 'Space', () => player.toggle()),
    c('play.forward', 'playback', 'play', 'KeyL', () => player.shuttle(1)),
    c('play.reverse', 'playback', 'play', 'KeyJ', () => player.shuttle(-1)),
    c('play.stop', 'playback', 'pause', 'KeyK', () => player.pause()),
    c('play.stepBack', 'playback', 'stepBack', 'ArrowLeft', () => step(-1)),
    c('play.stepForward', 'playback', 'stepForward', 'ArrowRight', () => step(1)),
    c('play.jumpBack', 'playback', 'stepBack', 'Shift+ArrowLeft', () => step(-5)),
    c('play.jumpForward', 'playback', 'stepForward', 'Shift+ArrowRight', () => step(5)),
    c('play.start', 'playback', 'toStart', 'Home', () => player.seek(0)),
    c('play.end', 'playback', 'toEnd', 'End', () => player.seek(Infinity)),
    c('play.prevEdit', 'playback', 'toStart', 'ArrowUp', () => gotoEdit(-1)),
    c('play.nextEdit', 'playback', 'toEnd', 'ArrowDown', () => gotoEdit(1)),

    c('mark.in', 'marks', 'stepBack', 'KeyI', () => mark('in')),
    c('mark.out', 'marks', 'stepForward', 'KeyO', () => mark('out')),
    c('mark.clear', 'marks', 'close', 'Ctrl+Shift+KeyX', () => mark('clear')),
  ]);
}

/** Reopens the last project, or an unsaved session left behind by a crash. */
export async function restoreSession(): Promise<void> {
  if (!isTauri) return;
  try {
    if (settings.lastProject && (await fileExists(settings.lastProject))) {
      await openProjectPath(settings.lastProject);
      return;
    }
    const backup = await autosavePath();
    if (backup && (await fileExists(backup))) {
      const restore = await confirmDialog(t('confirm.restoreTitle'), t('confirm.restore'), t('confirm.restoreYes'), t('confirm.restoreNo'));
      if (restore) await loadProject(await readText(backup), null, true);
      else await removeFile(backup).catch(() => {});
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
  const file = await autosaveFile();
  if (file) await removeFile(file).catch(() => {});
  return true;
}
