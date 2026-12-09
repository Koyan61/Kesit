import { t } from './i18n';
import { hint, run } from './keys';
import { MediaItem, media } from './media';
import { Clip, clipById, formatTimecode, seqEnd, trackById } from './model';
import { baseName } from './platform';
import { player } from './player';
import { setSetting, settings } from './settings';
import { store } from './store';
import { timeline } from './timeline';
import { IconName, button, field, h, icon, numberInput, select, showMenu } from './ui';

const cmdButton = (id: string, iconName: IconName, cls = '') => {
  const key = hint(id);
  return button({
    icon: iconName, label: t(`cmd.${id}`), title: key ? `${t(`cmd.${id}`)} (${key})` : t(`cmd.${id}`), class: cls,
    onClick: () => run(id),
  });
};

const menuItem = (id: string, iconName: IconName) => ({ icon: iconName, label: t(`cmd.${id}`), hint: hint(id), run: () => run(id) });

class Topbar {
  private title = h('span', { class: 'project-title' });
  private undo = h('span');
  private redo = h('span');

  build(): HTMLElement {
    const menu: HTMLButtonElement = button({
      icon: 'menu', label: t('top.menu'),
      onClick: () => showMenu(menu, [
        menuItem('file.new', 'new'), menuItem('file.open', 'open'), menuItem('file.save', 'save'),
        menuItem('file.saveAs', 'saveAs'), null,
        menuItem('file.import', 'import'), menuItem('file.importSequence', 'sequence'), menuItem('file.export', 'export'), null,
        menuItem('app.projectSettings', 'project'), menuItem('app.settings', 'settings'), menuItem('app.about', 'info'),
      ]),
    });
    this.title = h('span', { class: 'project-title' });
    this.undo = h('span');
    this.redo = h('span');
    this.update();
    return h('header', { class: 'topbar' },
      menu, cmdButton('file.import', 'import'), h('div', { class: 'sep' }), this.undo, this.redo,
      h('div', { class: 'spacer' }), this.title, h('div', { class: 'spacer' }),
      cmdButton('app.settings', 'settings'), cmdButton('file.export', 'export', 'primary'));
  }

  update(): void {
    const name = store.path ? baseName(store.path).replace(/\.kesit$/i, '') : t('top.untitled');
    this.title.textContent = `${name}${store.dirty ? ' •' : ''}`;
    const undo = cmdButton('edit.undo', 'undo');
    const redo = cmdButton('edit.redo', 'redo');
    undo.disabled = !store.canUndo;
    redo.disabled = !store.canRedo;
    this.undo.replaceChildren(undo);
    this.redo.replaceChildren(redo);
  }
}

class Bin {
  selected: string | null = null;
  private list = h('div');

  build(): HTMLElement {
    this.list = h('div', { class: 'bin-list' });
    this.update();
    return h('aside', { class: 'panel bin' },
      h('div', { class: 'panel-head' }, h('h3', null, t('bin.title')), cmdButton('file.import', 'import')),
      this.list);
  }

  update(): void {
    const items = media.list();
    if (!items.length) {
      this.list.replaceChildren(h('div', { class: 'empty' }, icon('film', 28), h('p', null, t('bin.empty'))));
      return;
    }
    this.list.replaceChildren(...items.map((item) => this.row(item)));
  }

  private describe(item: MediaItem): string {
    const { ref } = item;
    if (item.status === 'loading') return t('media.loading');
    if (item.status === 'converting') return t('media.converting', { percent: Math.round(item.progress * 100) });
    if (item.status === 'offline') return t('media.offline');
    if (item.status === 'error') return item.error ?? t('media.unsupported');
    const size = ref.hasVideo ? `${ref.width}×${ref.height}` : '';
    if (ref.kind === 'image') return size;
    const time = formatTimecode(Math.round(ref.duration * store.seq.fps), store.seq.fps);
    return [time, size, ref.hasVideo ? `${ref.fps} fps` : ''].filter(Boolean).join(' · ');
  }

  private row(item: MediaItem): HTMLElement {
    const { ref } = item;
    const thumb = h('div', { class: 'thumb' });
    if (item.thumb) {
      const img = h('canvas', { width: item.thumb.width, height: item.thumb.height });
      img.getContext('2d')!.drawImage(item.thumb, 0, 0);
      thumb.append(img);
    } else {
      thumb.append(icon(ref.kind === 'audio' ? 'music' : ref.kind === 'image' ? 'image' : 'film', 22));
    }
    const bad = item.status === 'error' || item.status === 'offline';
    const row = h('div', {
      class: `bin-item ${this.selected === ref.id ? 'selected' : ''} ${bad ? 'bad' : ''}`, title: ref.path,
      onMousedown: (e: MouseEvent) => this.startDrag(e, item),
      onDblclick: () => {
        this.selected = ref.id;
        run('clip.addToTimeline');
      },
      onContextmenu: (e: MouseEvent) => {
        e.preventDefault();
        this.selected = ref.id;
        this.update();
        showMenu(row, [
          { icon: 'addToTimeline', label: t('cmd.clip.addToTimeline'), hint: hint('clip.addToTimeline'), run: () => run('clip.addToTimeline') },
          { icon: 'trash', label: t('bin.remove'), run: () => media.remove(ref.id) },
        ]);
      },
    }, thumb, h('div', { class: 'bin-text' }, h('div', { class: 'bin-name' }, ref.name), h('div', { class: 'bin-sub' }, this.describe(item))));
    return row;
  }

  /** Drags a media item onto the timeline. */
  private startDrag(e: MouseEvent, item: MediaItem): void {
    if (e.button !== 0) return;
    this.selected = item.ref.id;
    this.list.querySelectorAll('.bin-item').forEach((el) => el.classList.remove('selected'));
    (e.currentTarget as HTMLElement).classList.add('selected');
    if (item.status !== 'ready') return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let chip: HTMLElement | null = null;
    const move = (ev: MouseEvent) => {
      if (!chip) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        chip = h('div', { class: 'drag-chip' }, icon('film'), h('span', null, item.ref.name));
        document.body.append(chip);
      }
      chip.style.left = `${ev.clientX + 12}px`;
      chip.style.top = `${ev.clientY + 12}px`;
      timeline.mediaDragOver(ev.clientX, ev.clientY, item.ref);
    };
    const up = (ev: MouseEvent) => {
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', up);
      if (!chip) return;
      chip.remove();
      timeline.mediaDrop(ev.clientX, ev.clientY, item.ref);
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  }
}

class Preview {
  private canvas = document.createElement('canvas');
  private time = h('span');
  private playSlot = h('span');
  private wasPlaying: boolean | null = null;

  build(): HTMLElement {
    this.canvas = h('canvas', { class: 'preview-canvas' });
    player.attach(this.canvas);
    this.time = h('span', { class: 'timecode' });
    this.playSlot = h('span');
    this.wasPlaying = null;
    this.update();
    const quality = select(String(settings.previewScale), [['1', t('preview.full')], ['0.5', '1/2'], ['0.25', '1/4']], (v) => {
      setSetting('previewScale', Number(v));
      player.invalidate();
    });
    quality.title = t('preview.quality');
    return h('section', { class: 'preview' },
      h('div', { class: 'preview-stage' }, this.canvas),
      h('div', { class: 'transport' },
        this.time, h('div', { class: 'spacer' }),
        cmdButton('play.start', 'toStart'), cmdButton('play.stepBack', 'stepBack'), this.playSlot,
        cmdButton('play.stepForward', 'stepForward'), cmdButton('play.end', 'toEnd'),
        h('div', { class: 'spacer' }), field(t('preview.quality'), quality)));
  }

  update(): void {
    const { fps } = store.seq;
    this.time.textContent = `${formatTimecode(player.frame, fps)} / ${formatTimecode(seqEnd(store.seq), fps)}`;
    if (this.wasPlaying !== player.playing) {
      this.wasPlaying = player.playing;
      this.playSlot.replaceChildren(button({
        icon: player.playing ? 'pause' : 'play', label: t(player.playing ? 'preview.pause' : 'preview.play'),
        title: `${t('cmd.play.toggle')} (${hint('play.toggle')})`, class: 'primary', onClick: () => run('play.toggle'),
      }));
    }
  }
}

class Inspector {
  private body = h('div');

  build(): HTMLElement {
    this.body = h('div', { class: 'inspector-body' });
    this.update();
    return h('aside', { class: 'panel inspector' }, h('div', { class: 'panel-head' }, h('h3', null, t('inspector.title'))), this.body);
  }

  update(): void {
    const seq = store.seq;
    const clips = [...store.selection].map((id) => clipById(seq, id)).filter((c): c is Clip => !!c);
    if (!clips.length) {
      this.body.replaceChildren(
        h('h4', null, t('inspector.sequence')),
        h('dl', null,
          h('dt', null, t('inspector.size')), h('dd', null, `${seq.width}×${seq.height}`),
          h('dt', null, t('inspector.rate')), h('dd', null, `${seq.fps} fps`),
          h('dt', null, t('inspector.duration')), h('dd', null, formatTimecode(seqEnd(seq), seq.fps))),
        button({ icon: 'project', label: t('cmd.app.projectSettings'), onClick: () => run('app.projectSettings') }),
        h('p', { class: 'hint' }, t('inspector.hint')));
      return;
    }
    const video = clips.filter((c) => trackById(seq, c.track)?.kind === 'video');
    const audio = clips.filter((c) => trackById(seq, c.track)?.kind === 'audio');
    const first = clips[0];
    const set = (list: Clip[], key: 'scale' | 'x' | 'y' | 'opacity' | 'gain') => (v: number) => {
      const ids = new Set(list.map((c) => c.id));
      store.edit((s) => s.clips.forEach((c) => ids.has(c.id) && (c[key] = v)));
    };
    const parts: (Node | null)[] = [
      h('h4', null, clips.length > 2 ? t('inspector.clips', { count: clips.length }) : media.get(first.media)?.ref.name ?? ''),
      h('dl', null,
        h('dt', null, t('inspector.start')), h('dd', null, formatTimecode(first.start, seq.fps)),
        h('dt', null, t('inspector.duration')), h('dd', null, formatTimecode(first.len, seq.fps))),
    ];
    if (video.length) {
      parts.push(h('h4', null, t('inspector.video')),
        field(t('inspector.scale'), numberInput(video[0].scale, { min: 1, max: 1000, onChange: set(video, 'scale') })),
        field(t('inspector.x'), numberInput(video[0].x, { onChange: set(video, 'x') })),
        field(t('inspector.y'), numberInput(video[0].y, { onChange: set(video, 'y') })),
        field(t('inspector.opacity'), numberInput(video[0].opacity, { min: 0, max: 100, onChange: set(video, 'opacity') })));
    }
    if (audio.length) {
      parts.push(h('h4', null, t('inspector.audio')),
        field(t('inspector.volume'), numberInput(audio[0].gain, { min: -60, max: 12, step: 0.5, onChange: set(audio, 'gain') })));
    }
    parts.push(button({
      icon: 'reset', label: t('inspector.reset'),
      onClick: () => {
        const ids = new Set(clips.map((c) => c.id));
        store.edit((s) => s.clips.forEach((c) => ids.has(c.id) && Object.assign(c, { scale: 100, x: 0, y: 0, opacity: 100, gain: 0 })));
      },
    }));
    this.body.replaceChildren(...parts.filter((p): p is Node => !!p));
  }
}

export const topbar = new Topbar();
export const bin = new Bin();
export const preview = new Preview();
export const inspector = new Inspector();
