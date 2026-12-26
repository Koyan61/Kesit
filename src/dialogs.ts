import { EXPORT_PRESETS, LOW_BITRATE_SHARE, ExportCodec, SubtitleMode, exportRoute, exportVideo, suggestMbps } from './exporter';
import { t } from './i18n';
import { Command, allCommands, bindingOf, comboFromEvent, comboLabel, findByBinding, resetBindings, setBinding } from './keys';
import { MARKER_COLOURS, MarkerColour, clipEnd, formatTimecode, seqEnd, subtitles } from './model';
import { appVersion, baseName, ffmpegVersion, folderOf, isTauri, pickSavePath, reveal } from './platform';
import { player } from './player';
import { Lang, Theme, setSetting, settings } from './settings';
import { store } from './store';
import { button, confirmDialog, field, h, numberInput, openDialog, select, textInput, toast } from './ui';

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Name and colour of one marker. */
export function openMarkerDialog(id: string): void {
  const marker = store.seq.markers.find((m) => m.id === id);
  if (!marker || document.querySelector('dialog[open]')) return;
  const state = { name: marker.name, color: marker.color };
  const name = textInput(state.name, { onInput: (v) => (state.name = v), onChange: (v) => (state.name = v) });
  const save = () => {
    dlg.close();
    if (state.name === marker.name && state.color === marker.color) return;
    store.edit((s) => {
      const m = s.markers.find((x) => x.id === id);
      if (m) Object.assign(m, state);
    });
  };
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save();
  });
  const dlg = openDialog(t('marker.title'), h('div', { class: 'form' },
    field(t('marker.time'), h('span', null, formatTimecode(marker.frame, store.seq.fps))),
    field(t('marker.name'), name),
    field(t('marker.color'), select<MarkerColour>(state.color, (Object.keys(MARKER_COLOURS) as MarkerColour[]).map((c) => [c, t(`marker.color.${c}`)] as [MarkerColour, string]),
      (v) => (state.color = v)))), [
    button({
      icon: 'trash', label: t('marker.delete'),
      onClick: () => {
        dlg.close();
        store.edit((s) => {
          s.markers = s.markers.filter((m) => m.id !== id);
        });
      },
    }),
    button({ icon: 'check', label: t('common.done'), class: 'primary', onClick: save }),
  ]);
  name.focus();
  name.select();
}

/** Name of one track. An empty name brings back V1, A1 and so on. */
export function openTrackDialog(id: string): void {
  const track = store.seq.tracks.find((x) => x.id === id);
  if (!track || document.querySelector('dialog[open]')) return;
  let value = track.name ?? '';
  const name = textInput(value, { onInput: (v) => (value = v), onChange: (v) => (value = v) });
  const save = () => {
    dlg.close();
    store.edit((s) => {
      const x = s.tracks.find((y) => y.id === id);
      if (x && value.trim() !== (x.name ?? '')) x.name = value.trim();
    });
  };
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save();
  });
  const dlg = openDialog(t('track.rename'), h('div', { class: 'form' }, field(t('marker.name'), name), h('p', { class: 'hint' }, t('track.renameHint'))), [
    button({ icon: 'close', label: t('common.cancel'), onClick: () => dlg.close() }),
    button({ icon: 'check', label: t('common.done'), class: 'primary', onClick: save }),
  ]);
  name.focus();
  name.select();
}

export function openExportDialog(): void {
  if (document.querySelector('dialog[open]')) return;
  const seq = store.seq;
  const end = seqEnd(seq);
  if (!end) {
    toast(t('export.empty'), 'error');
    return;
  }
  const hasMarks = seq.inPoint !== null || seq.outPoint !== null;
  const state = {
    preset: 'match',
    width: seq.width,
    height: seq.height,
    mbps: suggestMbps(seq.width, seq.height, seq.fps),
    codec: 'avc' as ExportCodec,
    range: hasMarks ? 'marks' : 'all',
    subtitles: 'burn' as SubtitleMode,
  };
  const hasSubtitles = subtitles(seq).length > 0;
  const form = h('div', { class: 'form' });
  const render = () => {
    const custom = () => {
      state.preset = 'custom';
      render();
    };
    form.replaceChildren(
      field(t('export.preset'), select(state.preset, [
        ['match', t('export.preset.match')],
        ...EXPORT_PRESETS.map((p) => [p.id, t(`export.preset.${p.id}`)] as [string, string]),
        ['custom', t('export.preset.custom')],
      ], (id) => {
        state.preset = id;
        const preset = EXPORT_PRESETS.find((p) => p.id === id);
        if (preset) Object.assign(state, { width: preset.width, height: preset.height, mbps: preset.mbps[seq.fps > 30 ? 1 : 0] });
        else if (id === 'match') Object.assign(state, { width: seq.width, height: seq.height, mbps: suggestMbps(seq.width, seq.height, seq.fps) });
        render();
      })),
      field(t('export.width'), numberInput(state.width, { min: 16, max: 7680, onChange: (v) => { state.width = v; custom(); } })),
      field(t('export.height'), numberInput(state.height, { min: 16, max: 4320, onChange: (v) => { state.height = v; custom(); } })),
      field(t('export.bitrate'), numberInput(state.mbps, { min: 1, max: 300, onChange: (v) => { state.mbps = v; custom(); } })),
      field(t('export.codec'), select(state.codec, [['avc', 'H.264'], ['hevc', 'H.265 (HEVC)']], (v) => (state.codec = v))),
      field(t('export.range'), select(state.range, [
        ['all', t('export.range.all')],
        ...(hasMarks ? [['marks', t('export.range.marks')] as [string, string]] : []),
      ], (v) => (state.range = v))),
      ...(hasSubtitles ? [field(t('export.subtitles'), select<SubtitleMode>(state.subtitles, [
        ['burn', t('export.subtitles.burn')], ['file', t('export.subtitles.file')], ['none', t('export.subtitles.none')],
      ], (v) => (state.subtitles = v)))] : []),
      h('p', { class: 'hint' }, t('export.note', { fps: seq.fps })));
  };
  render();

  const dlg = openDialog(t('export.title'), form, [
    button({ icon: 'close', label: t('common.cancel'), onClick: () => dlg.close() }),
    button({
      icon: 'export', label: t('cmd.file.export'), class: 'primary',
      onClick: async () => {
        const width = even(state.width);
        const height = even(state.height);
        const bitrate = state.mbps * 1_000_000;
        if (!(await exportRoute(state.codec, width, height, bitrate))) {
          toast(t('export.unsupported'), 'error');
          return;
        }
        const name = store.path ? `${folderOf(store.path)}${baseName(store.path).replace(/\.kesit$/i, '')}.mp4` : 'kesit.mp4';
        const path = await pickSavePath(name, t('export.fileType'), 'mp4');
        if (!path) return;
        dlg.close();
        const from = state.range === 'marks' ? seq.inPoint ?? 0 : 0;
        const to = state.range === 'marks' ? seq.outPoint ?? end : end;
        void runExport({ path, width, height, bitrate, codec: state.codec, from, to, subtitles: state.subtitles });
      },
    }),
  ]);
}

async function runExport(opts: Parameters<typeof exportVideo>[1]): Promise<void> {
  player.pause();
  let cancelled = false;
  let finished = false;
  let got = opts.bitrate;
  const bar = h('progress', { max: 1, value: 0 });
  const label = h('span', null, '0%');
  const started = performance.now();
  const dlg = openDialog(t('export.progress'), h('div', { class: 'form' }, bar, label), [
    button({ icon: 'close', label: t('common.cancel'), onClick: () => dlg.close() }),
  ], () => {
    if (!finished) cancelled = true;
  });
  try {
    const seq = structuredClone(store.view);
    const result = await exportVideo(seq, opts, (done, stage) => {
      bar.value = done;
      if (stage === 'convert') {
        label.textContent = `${t('export.converting')} ${Math.round(done * 100)}%`;
        return;
      }
      const left = done > 0.02 ? Math.round(((performance.now() - started) / 1000) * (1 / done - 1)) : null;
      label.textContent = `${Math.round(done * 100)}%${left !== null ? ` · ${t('export.remaining', { seconds: left })}` : ''}`;
    }, () => cancelled, (bits) => (got = bits));
    finished = true;
    dlg.close();
    const message = t(result === 'kept-h264' ? 'export.keptH264' : 'export.done');
    if (result !== 'cancelled' && got < opts.bitrate * LOW_BITRATE_SHARE) {
      toast(t('export.lowBitrate', { got: (got / 1e6).toFixed(1), asked: Math.round(opts.bitrate / 1e6) }), 'error');
    }
    if (result === 'cancelled') toast(t('export.cancelled'));
    else if (isTauri) toast(message, 'info', { label: t('export.reveal'), icon: 'reveal', run: () => void reveal(opts.path) });
    else toast(message);
  } catch (e) {
    finished = true;
    dlg.close();
    toast(`${t('export.failed')}: ${e instanceof Error ? e.message : String(e)}`, 'error');
  }
}

export function openSettingsDialog(): void {
  const keysBox = h('div', { class: 'keys' });

  let stopCapture: (() => void) | null = null;
  const capture = (command: Command, target: HTMLButtonElement) => {
    // Only one key waits for a press: asking for another drops the first.
    stopCapture?.();
    renderKeys();
    target = keysBox.querySelector<HTMLButtonElement>(`[data-command="${command.id}"]`)!;
    target.classList.add('active');
    target.querySelector('span')!.textContent = t('settings.pressKey');
    const onKey = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const combo = e.code === 'Escape' ? null : e.code === 'Backspace' ? '' : comboFromEvent(e);
      if (combo === null && e.code !== 'Escape') return;
      stopCapture?.();
      if (combo !== null) {
        const clash = findByBinding(combo, command.id);
        if (clash) {
          const ok = await confirmDialog(t('settings.clashTitle'),
            t('settings.clash', { key: comboLabel(combo), command: t(`cmd.${clash.id}`) }), t('settings.reassign'), t('common.cancel'));
          if (!ok) return renderKeys();
          setBinding(clash.id, '');
        }
        setBinding(command.id, combo);
      }
      renderKeys();
    };
    addEventListener('keydown', onKey, true);
    stopCapture = () => {
      removeEventListener('keydown', onKey, true);
      stopCapture = null;
    };
  };

  const renderKeys = () => {
    const groups = ['file', 'edit', 'clip', 'tools', 'view', 'playback', 'marks'] as const;
    keysBox.replaceChildren(...groups.flatMap((group) => [
      h('h4', null, t(`group.${group}`)),
      ...allCommands().filter((c) => c.group === group).map((command) => {
        const binding = bindingOf(command.id);
        const keyButton: HTMLButtonElement = button({
          icon: 'keyboard', label: comboLabel(binding) || t('settings.noKey'), title: t('settings.change'),
          onClick: () => capture(command, keyButton),
        });
        keyButton.dataset.command = command.id;
        const changed = binding !== command.keys;
        return h('div', { class: 'key-row' },
          h('span', { class: 'key-name' }, t(`cmd.${command.id}`)), keyButton,
          changed ? button({
            icon: 'reset', label: t('settings.reset'),
            onClick: () => {
              const clash = findByBinding(command.keys, command.id);
              if (clash) setBinding(clash.id, '');
              setBinding(command.id, command.keys);
              renderKeys();
            },
          }) : h('span', { class: 'key-pad' }));
      }),
    ]));
  };
  renderKeys();

  const body = h('div', { class: 'form settings' },
    h('h3', null, t('settings.general')),
    field(t('settings.language'), select<Lang>(settings.lang, [['en', 'English'], ['tr', 'Türkçe']], (v) => {
      setSetting('lang', v);
      dlg.close();
      openSettingsDialog();
    })),
    field(t('settings.theme'), select<Theme>(settings.theme, [
      ['dark', t('settings.theme.dark')], ['light', t('settings.theme.light')], ['system', t('settings.theme.system')],
    ], (v) => setSetting('theme', v))),
    h('h3', null, t('settings.shortcuts')),
    h('p', { class: 'hint' }, t('settings.keysHint')),
    keysBox);

  const dlg = openDialog(t('cmd.app.settings'), body, [
    button({
      icon: 'reset', label: t('settings.resetAll'),
      onClick: () => {
        resetBindings();
        renderKeys();
      },
    }),
    button({ icon: 'check', label: t('common.done'), class: 'primary', onClick: () => dlg.close() }),
  ], () => stopCapture?.());
  dlg.el.classList.add('wide');
}

const RATES = ['23.976', '24', '25', '29.97', '30', '50', '59.94', '60'];

export function openProjectSettingsDialog(): void {
  const seq = store.seq;
  const state = { width: seq.width, height: seq.height, fps: String(seq.fps) };
  const rates = RATES.includes(state.fps) ? RATES : [...RATES, state.fps];
  const body = h('div', { class: 'form' },
    field(t('export.width'), numberInput(state.width, { min: 16, max: 7680, onChange: (v) => (state.width = v) })),
    field(t('export.height'), numberInput(state.height, { min: 16, max: 4320, onChange: (v) => (state.height = v) })),
    field(t('inspector.rate'), select(state.fps, rates.map((r) => [r, `${r} fps`] as [string, string]), (v) => (state.fps = v))),
    h('p', { class: 'hint' }, t('project.rateNote')));
  const dlg = openDialog(t('cmd.app.projectSettings'), body, [
    button({ icon: 'close', label: t('common.cancel'), onClick: () => dlg.close() }),
    button({
      icon: 'check', label: t('common.apply'), class: 'primary',
      onClick: () => {
        const fps = Number(state.fps);
        store.edit((s) => {
          const k = fps / s.fps;
          if (k !== 1) {
            for (const c of s.clips) {
              const stop = Math.round(clipEnd(c) * k);
              c.start = Math.round(c.start * k);
              c.len = Math.max(1, stop - c.start);
              c.offset = Math.round(c.offset * k);
              c.fadeIn = Math.round(c.fadeIn * k);
              c.fadeOut = Math.round(c.fadeOut * k);
              for (const tr of [c.transIn, c.transOut]) if (tr) tr.len = Math.max(1, Math.round(tr.len * k));
              for (const keys of Object.values(c.keys)) for (const key of keys) key.f = Math.round(key.f * k);
            }
            if (s.inPoint !== null) s.inPoint = Math.round(s.inPoint * k);
            if (s.outPoint !== null) s.outPoint = Math.round(s.outPoint * k);
          }
          Object.assign(s, { width: even(state.width), height: even(state.height), fps, autoSize: false });
        });
        dlg.close();
      },
    }),
  ]);
}

let aboutOpen = false;

export async function openAboutDialog(): Promise<void> {
  if (aboutOpen) return;
  aboutOpen = true;
  const [version, ffmpeg] = await Promise.all([appVersion(), ffmpegVersion()]).catch(() => ['', null] as [string, string | null]);
  const body = h('div', { class: 'about' },
    h('h3', null, `Kesit ${version}`),
    h('p', null, t('about.tagline')),
    h('p', null, t('about.madeBy', { name: 'BAKKAL' })),
    h('h4', null, t('about.ffmpeg')),
    h('p', null, isTauri ? ffmpeg ?? t('about.ffmpegMissing') : t('about.ffmpegBrowser')),
    h('h4', null, t('about.credits')),
    h('ul', null,
      h('li', null, 'Tauri — MIT / Apache-2.0'),
      h('li', null, 'Mediabunny — MPL-2.0'),
      h('li', null, 'Lucide icons — ISC'),
      h('li', null, 'FFmpeg — LGPL / GPL')));
  const dlg = openDialog(t('cmd.app.about'), body, [
    button({ icon: 'check', label: t('common.done'), class: 'primary', onClick: () => dlg.close() }),
  ], () => (aboutOpen = false));
}
