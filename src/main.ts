import { confirmClose, importPicked, importSrtText, openProjectPath, openRequested, registerCommands, restoreSession, srtText, startAutosave } from './actions';
import { t } from './i18n';
import { installKeyHandler, loadKeyboardLayout, run } from './keys';
import { exportRoute, exportVideo } from './exporter';
import { runExportJob } from './job';
import { luts } from './luts';
import { media } from './media';
import * as model from './model';
import { baseName, exportJob, isTauri, onCloseRequested, onFileDrop, onOpenRequest, setWindowTheme, setWindowTitle } from './platform';
import { player } from './player';
import { bin, inspector, preview, topbar } from './panels';
import { scopes } from './scopes';
import { onSettings, resolvedTheme, setSetting, settings } from './settings';
import { store } from './store';
import { timeline } from './timeline';
import { h } from './ui';

const MIN_TIMELINE = 160;
const MIN_WORKSPACE = 260;

function applyTheme(): void {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  setWindowTheme(theme);
  timeline.readColors();
}

function updateTitle(): void {
  const name = store.path ? baseName(store.path) : t('top.untitled');
  setWindowTitle(`${name}${store.dirty ? ' •' : ''} — Kesit`);
}

function mount(): void {
  document.documentElement.lang = settings.lang;
  const timelineEl = timeline.build();
  timelineEl.style.height = `${settings.timelineHeight}px`;
  const splitter = h('div', {
    class: 'splitter',
    onMousedown: (e: MouseEvent) => {
      e.preventDefault();
      const startY = e.clientY;
      const startHeight = timelineEl.offsetHeight;
      const move = (ev: MouseEvent) => {
        const height = Math.min(innerHeight - MIN_WORKSPACE, Math.max(MIN_TIMELINE, startHeight + startY - ev.clientY));
        timelineEl.style.height = `${height}px`;
      };
      const up = () => {
        removeEventListener('mousemove', move);
        removeEventListener('mouseup', up);
        setSetting('timelineHeight', timelineEl.offsetHeight);
      };
      addEventListener('mousemove', move);
      addEventListener('mouseup', up);
    },
  });
  document.getElementById('app')!.replaceChildren(
    topbar.build(),
    h('main', { class: 'workspace' }, bin.build(), preview.build(), inspector.build()),
    splitter,
    timelineEl);
  updateTitle();
}

async function start(): Promise<void> {
  const job = await exportJob();
  if (job) {
    await runExportJob(job);
    return;
  }
  registerCommands();
  installKeyHandler();
  await loadKeyboardLayout();
  applyTheme();
  mount();

  store.on('change', () => {
    topbar.update();
    inspector.update();
    preview.update();
  });
  store.on('selection', () => inspector.update());
  store.on('dirty', () => {
    topbar.update();
    updateTitle();
  });
  store.on('project', () => {
    topbar.update();
    updateTitle();
  });
  media.onChange(() => bin.update());
  player.onTime(() => {
    preview.update();
    inspector.onTime();
  });
  onSettings((key) => {
    if (key === 'theme') applyTheme();
    if (key === 'lang' || key === 'keys') mount();
  });
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);

  // Keep keyboard focus off toolbar buttons so Space and Enter stay editor shortcuts.
  addEventListener('mouseup', () => {
    const el = document.activeElement;
    if (el instanceof HTMLButtonElement && !el.closest('dialog')) el.blur();
  });
  addEventListener('contextmenu', (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });
  if (isTauri) {
    onFileDrop((paths) => void importPicked(paths.map((path) => ({ name: baseName(path), path }))));
    onCloseRequested(confirmClose);
  } else {
    addEventListener('dragover', (e) => e.preventDefault());
    addEventListener('drop', (e) => {
      e.preventDefault();
      void importPicked([...(e.dataTransfer?.files ?? [])].map((file) => ({ name: file.name, file })));
    });
  }
  startAutosave();
  await restoreSession();
  onOpenRequest(() => void openRequested());

  if (import.meta.env.DEV) Object.assign(window, { kesit: { store, player, media, luts, timeline, inspector, scopes, run, model, subs: { importText: importSrtText, exportText: srtText }, exportRoute, exportVideo, openProjectPath } });
}

void start();
