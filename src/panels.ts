import { t } from './i18n';
import { hint, run } from './keys';
import { luts } from './luts';
import { MediaItem, media } from './media';
import {
  Align, BLEND_MODES, BlendMode, Clip, CurveChannel, CurvePoints, Ease, KeyProp, MaskShape, Wheel, flatCurves, Sequence, Transition, TransitionKind, clipById, fitToSource, formatTimecode, keyAt,
  mediaFrames, removeKey, resetLook, seqEnd, setKey, setReverse, setSpeed, trackById, tracksOf, valueAt,
} from './model';
import { baseName } from './platform';
import { player } from './player';
import { scopes } from './scopes';
import { setSetting, settings } from './settings';
import { store } from './store';
import { timeline } from './timeline';
import {
  IconName, NumberOptions, button, checkbox, colorInput, colorWheel, curveEditor, field, h, icon, numberInput, select, showMenu,
  slider, textArea, textInput,
} from './ui';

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
        menuItem('file.import', 'import'), menuItem('file.importSequence', 'sequence'), menuItem('subs.import', 'subtitles'), null,
        menuItem('file.export', 'export'), menuItem('subs.export', 'subtitles'), null,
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
          menuItem('clip.addToTimeline', 'addToTimeline'), menuItem('clip.insertToTimeline', 'insert'),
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
      timeline.mediaDrop(ev.clientX, ev.clientY, item.ref, ev.ctrlKey);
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
      h('div', { class: 'preview-stage' }, this.canvas, scopes.build()),
      h('div', { class: 'transport' },
        this.time, h('div', { class: 'spacer' }),
        cmdButton('play.start', 'toStart'), cmdButton('play.stepBack', 'stepBack'), this.playSlot,
        cmdButton('play.stepForward', 'stepForward'), cmdButton('play.end', 'toEnd'),
        h('div', { class: 'spacer' }), cmdButton('view.scopes', 'scopes'), field(t('preview.quality'), quality)));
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

const FONTS = [
  'Segoe UI', 'Arial', 'Arial Black', 'Bahnschrift', 'Impact', 'Georgia', 'Times New Roman', 'Trebuchet MS', 'Verdana',
  'Consolas', 'Courier New', 'Comic Sans MS',
];
const round2 = (v: number) => Math.round(v * 100) / 100;
const CURVE_COLOURS: Record<CurveChannel, string> = { m: '#c8c8c8', r: '#ff5a5a', g: '#4fd26b', b: '#5a8cff' };

type Change = (c: Clip, s: Sequence) => void;

class Inspector {
  private body = h('div');
  private open = new Set(['title', 'transform', 'audio']);
  /** Interpolation given to new keys. */
  private ease: Ease = 'linear';
  private curveChannel: CurveChannel = 'm';
  private busy = false;
  private timer = 0;

  build(): HTMLElement {
    this.body = h('div', { class: 'inspector-body' });
    this.render();
    return h('aside', { class: 'panel inspector' }, h('div', { class: 'panel-head' }, h('h3', null, t('inspector.title'))), this.body);
  }

  /** Rebuilds the panel. While one of its fields has focus the rebuild waits, so focus can move on first. */
  update(): void {
    if (this.busy) return;
    clearTimeout(this.timer);
    if (this.body.contains(document.activeElement)) this.timer = window.setTimeout(() => this.render(), 0);
    else this.render();
  }

  /** The playhead moved: keyed values under it may have changed. */
  onTime(): void {
    if (player.playing || this.body.contains(document.activeElement)) return;
    if (this.selected().some((c) => Object.keys(c.keys).length)) this.render();
  }

  /** Opens a section and puts the cursor in one of its fields. */
  focus(section: string, key: string): void {
    this.open.add(section);
    this.render();
    const el = this.body.querySelector<HTMLInputElement>(`[data-k="${key}"]`);
    el?.focus();
    el?.select();
  }

  private selected(): Clip[] {
    return [...store.selection].map((id) => clipById(store.seq, id)).filter((c): c is Clip => !!c);
  }

  /** Shows a change while a control is still moving. */
  private live(fn: (s: Sequence) => void): void {
    if (!store.previewing) store.begin();
    this.busy = true;
    store.preview(fn);
    this.busy = false;
  }

  /** Makes the change one undo step. */
  private commit(fn: (s: Sequence) => void): void {
    if (!store.previewing) {
      store.edit(fn);
      return;
    }
    this.busy = true;
    store.preview(fn);
    this.busy = false;
    store.commit();
  }

  private render(): void {
    const active = document.activeElement as HTMLElement | null;
    const focused = active && this.body.contains(active) && /^(number|text|textarea)$/.test((active as HTMLInputElement).type)
      ? active.dataset.k : undefined;
    this.body.replaceChildren(...this.parts());
    if (focused) {
      const el = this.body.querySelector<HTMLInputElement>(`[data-k="${focused}"]`);
      el?.focus();
      if (el?.type === 'number') el.select();
    }
  }

  private parts(): Node[] {
    const seq = store.seq;
    const clips = this.selected();
    if (!clips.length) {
      return [
        h('h4', null, seq.name ?? t('inspector.sequence')),
        h('dl', null,
          h('dt', null, t('inspector.size')), h('dd', null, `${seq.width}×${seq.height}`),
          h('dt', null, t('inspector.rate')), h('dd', null, `${seq.fps} fps`),
          h('dt', null, t('inspector.duration')), h('dd', null, formatTimecode(seqEnd(seq), seq.fps))),
        button({ icon: 'project', label: t('cmd.app.projectSettings'), onClick: () => run('app.projectSettings') }),
        ...(store.openNests.length ? [cmdButton('seq.back', 'back')] : []),
        h('p', { class: 'hint' }, t('inspector.hint')),
      ];
    }
    const video = clips.filter((c) => trackById(seq, c.track)?.kind === 'video');
    const audio = clips.filter((c) => trackById(seq, c.track)?.kind === 'audio');
    const titles = video.filter((c) => c.title);
    const timed = clips.filter((c) => c.media && media.get(c.media)?.ref.kind !== 'image');
    const first = clips[0];
    const localOf = (c: Clip) => Math.min(Math.max(0, player.frame - c.start), c.len - 1);

    const each = (list: Clip[], fn: Change) => {
      const ids = new Set(list.map((c) => c.id));
      return (s: Sequence) => {
        for (const c of s.clips) if (ids.has(c.id)) fn(c, s);
      };
    };
    const keyed = <T extends HTMLElement>(el: T, key: string): T => {
      el.dataset.k = key;
      el.addEventListener('blur', () => store.previewing && store.commit());
      return el;
    };
    const bound = (list: Clip[], set: (c: Clip, v: number, s: Sequence) => void, o: Omit<NumberOptions, 'onChange'>): NumberOptions => ({
      ...o,
      onInput: (v) => this.live(each(list, (c, s) => set(c, v, s))),
      onChange: (v) => this.commit(each(list, (c, s) => set(c, v, s))),
    });
    const text = (list: Clip[], set: (c: Clip, v: string) => void) => ({
      onInput: (v: string) => this.live(each(list, (c) => set(c, v))),
      onChange: (v: string) => this.commit(each(list, (c) => set(c, v))),
    });
    const num = (key: string, label: string, value: number, list: Clip[], o: Omit<NumberOptions, 'onChange'>,
      set: (c: Clip, v: number, s: Sequence) => void, extra?: Node) => {
      const row = field(label, keyed(numberInput(round2(value), bound(list, set, o)), key));
      if (extra) {
        row.classList.add('with-extra');
        row.append(extra);
      }
      return row;
    };
    const slide = (key: string, label: string, value: number, list: Clip[], o: { min: number; max: number; step?: number },
      set: (c: Clip, v: number) => void) => {
      const el = slider(value, bound(list, set, o) as NumberOptions & { min: number; max: number });
      keyed(el.querySelector<HTMLInputElement>('input[type=number]')!, key);
      return field(label, el);
    };
    /** A value that can carry keys: typing sets a key at the playhead once the value has any. */
    const anim = (prop: KeyProp, label: string, list: Clip[], o: Omit<NumberOptions, 'onChange'>) => {
      const c0 = list[0];
      const on = !!keyAt(c0, prop, localOf(c0));
      const some = !!c0.keys[prop]?.length;
      const toggle = h('button', {
        class: `key-btn ${on ? 'on' : some ? 'some' : ''}`, type: 'button', title: t(on ? 'inspector.removeKey' : 'inspector.addKey'),
        onClick: (e: MouseEvent) => {
          e.preventDefault();
          store.edit(each(list, (c) => {
            const f = localOf(c);
            if (on) removeKey(c, prop, f);
            else setKey(c, prop, f, valueAt(c, prop, f), this.ease);
          }));
        },
      }, icon('key', 13));
      return num(prop, label, valueAt(c0, prop, localOf(c0)), list, o, (c, v) => {
        if (c.keys[prop]?.length) setKey(c, prop, localOf(c), v, this.ease);
        else c[prop] = v;
      }, toggle);
    };
    const tick = (key: string, label: string, value: boolean, list: Clip[], set: (c: Clip, v: boolean, s: Sequence) => void) => {
      const box = checkbox(value, (v) => this.commit(each(list, (c, s) => set(c, v, s))));
      box.dataset.k = key;
      return field(label, box);
    };
    const section = (id: string, iconName: IconName, title: string, ...children: (Node | null | false)[]) => {
      const el = h('details', { class: 'section', open: this.open.has(id) },
        h('summary', null, icon(iconName, 14), h('span', null, title)), ...children);
      el.addEventListener('toggle', () => (el.open ? this.open.add(id) : this.open.delete(id)));
      return el;
    };
    const transitions = (id: string, list: Clip[], kinds: TransitionKind[]) => {
      const side = (key: 'transIn' | 'transOut', label: string) => {
        const cur = list[0][key];
        const options = [['none', t('transition.none')], ...kinds.map((k) => [k, t(`transition.${k}`)])] as [string, string][];
        const set = (kind: string, len: number) => this.commit(each(list, (c) => {
          c[key] = kind === 'none' ? null : ({ kind, len } as Transition);
        }));
        return [
          field(label, select(cur?.kind ?? 'none', options, (v) => set(v, cur?.len ?? Math.round(seq.fps)))),
          cur && num(`${id}.${key}`, t('transition.length'), cur.len, list, { min: 1, max: 600 }, (c, v) => {
            if (c[key]) c[key]!.len = Math.round(v);
          }),
        ];
      };
      return section(id, id === 'vtrans' ? 'transition' : 'crossfade', t(`inspector.${id}`),
        ...side('transIn', t('transition.start')), ...side('transOut', t('transition.end')));
    };

    const colour = (list: Clip[]): (Node | false)[] => {
      const c0 = list[0];
      const paths = [...new Set(store.seq.clips.map((c) => c.lut).filter(Boolean))];
      const wheel = (which: Wheel) => {
        const hue = `${which}Hue` as const;
        const amount = `${which}Amount` as const;
        const level = `${which}Level` as const;
        const set = (hv: number, av: number) => each(list, (c) => {
          c[hue] = hv;
          c[amount] = av;
        });
        const disc = colorWheel(c0[hue], c0[amount], { onInput: (hv, av) => this.live(set(hv, av)), onChange: (hv, av) => this.commit(set(hv, av)) });
        disc.dataset.k = which;
        disc.title = t(`wheels.${which}Hint`);
        const box = keyed(numberInput(c0[level], bound(list, (c, v) => (c[level] = v), { min: -100, max: 100 })), level);
        box.title = t('wheels.level');
        return h('div', { class: 'wheel' }, h('span', null, t(`wheels.${which}`)), disc, box);
      };
      const channel = this.curveChannel;
      const setCurve = (pts: CurvePoints) => each(list, (c) => {
        c.curves = { ...(c.curves ?? flatCurves()), [channel]: pts };
      });
      const editor = curveEditor((c0.curves ?? flatCurves())[channel], CURVE_COLOURS[channel], {
        onInput: (pts) => this.live(setCurve(pts)), onChange: (pts) => this.commit(setCurve(pts)),
      });
      editor.dataset.k = 'curve';
      editor.title = t('curves.hint');
      return [
        section('colour', 'palette', t('inspector.colour'),
          slide('exposure', t('colour.exposure'), c0.exposure, list, { min: -3, max: 3, step: 0.05 }, (c, v) => (c.exposure = v)),
          slide('contrast', t('colour.contrast'), c0.contrast, list, { min: -100, max: 100 }, (c, v) => (c.contrast = v)),
          slide('highlights', t('colour.highlights'), c0.highlights, list, { min: -100, max: 100 }, (c, v) => (c.highlights = v)),
          slide('shadows', t('colour.shadows'), c0.shadows, list, { min: -100, max: 100 }, (c, v) => (c.shadows = v)),
          slide('whites', t('colour.whites'), c0.whites, list, { min: -100, max: 100 }, (c, v) => (c.whites = v)),
          slide('blacks', t('colour.blacks'), c0.blacks, list, { min: -100, max: 100 }, (c, v) => (c.blacks = v)),
          slide('temperature', t('colour.temperature'), c0.temperature, list, { min: -100, max: 100 }, (c, v) => (c.temperature = v)),
          slide('tint', t('colour.tint'), c0.tint, list, { min: -100, max: 100 }, (c, v) => (c.tint = v)),
          slide('saturation', t('colour.saturation'), c0.saturation, list, { min: 0, max: 200 }, (c, v) => (c.saturation = v)),
          slide('vibrance', t('colour.vibrance'), c0.vibrance, list, { min: -100, max: 100 }, (c, v) => (c.vibrance = v)),
          slide('hue', t('colour.hue'), c0.hue, list, { min: -180, max: 180 }, (c, v) => (c.hue = v)),
          slide('sharpen', t('colour.sharpen'), c0.sharpen, list, { min: 0, max: 100 }, (c, v) => (c.sharpen = v)),
          field(t('colour.lut'), select(c0.lut, [['', t('colour.noLut')], ...paths.map((p) => [p, baseName(p)] as [string, string])],
            (v) => store.edit(each(list, (c) => (c.lut = v))))),
          !!c0.lut && slide('lutMix', t('colour.lutMix'), c0.lutMix, list, { min: 0, max: 100 }, (c, v) => (c.lutMix = v)),
          !!c0.lut && luts.missing(c0.lut) && h('p', { class: 'hint' }, t('colour.lutMissing')),
          cmdButton('clip.loadLut', 'lut')),
        section('wheels', 'wheels', t('inspector.wheels'), h('div', { class: 'wheels' }, wheel('lift'), wheel('gamma'), wheel('gain'))),
        section('curves', 'curves', t('inspector.curves'),
          field(t('curves.channel'), select<CurveChannel>(channel, [
            ['m', t('curves.master')], ['r', t('curves.red')], ['g', t('curves.green')], ['b', t('curves.blue')],
          ], (v) => {
            this.curveChannel = v;
            this.render();
          })),
          editor,
          button({ icon: 'reset', label: t('curves.reset'), onClick: () => store.edit(each(list, (c) => (c.curves = null))) })),
        section('pick', 'pick', t('inspector.pick'),
          tick('pick', t('pick.on'), c0.pick, list, (c, v) => (c.pick = v)),
          field(t('pick.color'), colorInput(c0.pickColor, text(list, (c, v) => (c.pickColor = v)))),
          slide('pickRange', t('pick.range'), c0.pickRange, list, { min: 0, max: 180 }, (c, v) => (c.pickRange = v)),
          slide('pickSoft', t('pick.soft'), c0.pickSoft, list, { min: 0, max: 90 }, (c, v) => (c.pickSoft = v)),
          slide('pickHue', t('pick.hue'), c0.pickHue, list, { min: -180, max: 180 }, (c, v) => (c.pickHue = v)),
          slide('pickSat', t('pick.sat'), c0.pickSat, list, { min: 0, max: 200 }, (c, v) => (c.pickSat = v)),
          slide('pickLight', t('pick.light'), c0.pickLight, list, { min: -100, max: 100 }, (c, v) => (c.pickLight = v))),
        section('vignette', 'vignette', t('inspector.vignette'),
          slide('vigAmount', t('vignette.amount'), c0.vigAmount, list, { min: -100, max: 100 }, (c, v) => (c.vigAmount = v)),
          slide('vigSize', t('vignette.size'), c0.vigSize, list, { min: 0, max: 100 }, (c, v) => (c.vigSize = v)),
          slide('vigFeather', t('vignette.feather'), c0.vigFeather, list, { min: 0, max: 100 }, (c, v) => (c.vigFeather = v))),
      ];
    };

    const name = first.title ? first.title.text.split('\n')[0] : first.adjust ? t('adjust.name')
      : first.nest ? store.nests[first.nest]?.name ?? '' : media.get(first.media)?.ref.name ?? '';
    const nestId = clips.every((c) => c.nest === first.nest) ? first.nest : '';
    const out: (Node | null | false | undefined)[] = [
      h('h4', null, clips.length > 2 ? t('inspector.clips', { count: clips.length }) : name),
      h('dl', null,
        h('dt', null, t('inspector.start')), h('dd', null, formatTimecode(first.start, seq.fps)),
        h('dt', null, t('inspector.duration')), h('dd', null, formatTimecode(first.len, seq.fps))),
      !!nestId && field(t('nest.nameField'), keyed(textInput(name, {
        onChange: (v) => store.edit((_s, root) => {
          if (root.nests?.[nestId]) root.nests[nestId].name = v;
        }),
      }), 'nest.name')),
      !!nestId && cmdButton('clip.openNest', 'open'),
    ];

    if (titles.length) {
      const title = titles[0].title!;
      const fonts = h('datalist', { id: 'title-fonts' }, ...FONTS.map((f) => h('option', { value: f })));
      const font = keyed(textInput(title.font, text(titles, (c, v) => (c.title!.font = v))), 'title.font');
      font.setAttribute('list', 'title-fonts');
      out.push(section('title', 'title', t('inspector.titleSection'),
        keyed(textArea(title.text, text(titles, (c, v) => (c.title!.text = v))), 'title.text'),
        field(t('title.font'), font), fonts,
        num('title.size', t('title.size'), title.size, titles, { min: 4, max: 2000 }, (c, v) => (c.title!.size = v)),
        field(t('title.color'), colorInput(title.color, text(titles, (c, v) => (c.title!.color = v)))),
        field(t('title.align'), select<Align>(title.align, [
          ['left', t('title.left')], ['center', t('title.center')], ['right', t('title.right')],
        ], (v) => this.commit(each(titles, (c) => (c.title!.align = v))))),
        num('title.outline', t('title.outline'), title.outline, titles, { min: 0, max: 200 }, (c, v) => (c.title!.outline = v)),
        field(t('title.outlineColor'), colorInput(title.outlineColor, text(titles, (c, v) => (c.title!.outlineColor = v)))),
        num('title.shadow', t('title.shadow'), title.shadow, titles, { min: 0, max: 200 }, (c, v) => (c.title!.shadow = v)),
        field(t('title.shadowColor'), colorInput(title.shadowColor, text(titles, (c, v) => (c.title!.shadowColor = v))))));
    }

    if (video.length) {
      const v0 = video[0];
      const placed = !video.every((c) => c.adjust);
      out.push(
        section('transform', 'transform', t('inspector.video'),
          placed && anim('scale', t('inspector.scale'), video, { min: 1, max: 1000 }),
          placed && anim('x', t('inspector.x'), video, {}),
          placed && anim('y', t('inspector.y'), video, {}),
          placed && anim('rotation', t('inspector.rotation'), video, { min: -3600, max: 3600 }),
          anim('opacity', t('inspector.opacity'), video, { min: 0, max: 100 }),
          field(t('inspector.blend'), select<BlendMode>(v0.blend, BLEND_MODES.map((m) => [m, t(`blend.${m}`)] as [BlendMode, string]),
            (v) => this.commit(each(video, (c) => (c.blend = v)))))),
        section('crop', 'crop', t('inspector.crop'),
          num('cropL', t('crop.left'), v0.cropL, video, { min: 0, max: 100 }, (c, v) => (c.cropL = v)),
          num('cropT', t('crop.top'), v0.cropT, video, { min: 0, max: 100 }, (c, v) => (c.cropT = v)),
          num('cropR', t('crop.right'), v0.cropR, video, { min: 0, max: 100 }, (c, v) => (c.cropR = v)),
          num('cropB', t('crop.bottom'), v0.cropB, video, { min: 0, max: 100 }, (c, v) => (c.cropB = v)),
          slide('blur', t('inspector.blur'), v0.blur, video, { min: 0, max: 200 }, (c, v) => (c.blur = v))),
        ...colour(video),
        section('mask', 'mask', t('inspector.mask'),
          field(t('mask.shape'), select<MaskShape>(v0.mask, [['none', t('mask.none')], ['rect', t('mask.rect')], ['ellipse', t('mask.ellipse')]],
            (v) => this.commit(each(video, (c) => (c.mask = v))))),
          v0.mask !== 'none' && num('maskX', t('mask.x'), v0.maskX, video, { min: -100, max: 200 }, (c, v) => (c.maskX = v)),
          v0.mask !== 'none' && num('maskY', t('mask.y'), v0.maskY, video, { min: -100, max: 200 }, (c, v) => (c.maskY = v)),
          v0.mask !== 'none' && num('maskW', t('mask.width'), v0.maskW, video, { min: 0, max: 400 }, (c, v) => (c.maskW = v)),
          v0.mask !== 'none' && num('maskH', t('mask.height'), v0.maskH, video, { min: 0, max: 400 }, (c, v) => (c.maskH = v)),
          v0.mask !== 'none' && slide('maskFeather', t('mask.feather'), v0.maskFeather, video, { min: 0, max: 500 }, (c, v) => (c.maskFeather = v)),
          v0.mask !== 'none' && tick('maskInvert', t('mask.invert'), v0.maskInvert, video, (c, v) => (c.maskInvert = v))),
        placed && section('key', 'chroma', t('inspector.key'),
          tick('key', t('key.on'), v0.key, video, (c, v) => (c.key = v)),
          field(t('key.color'), colorInput(v0.keyColor, text(video, (c, v) => (c.keyColor = v)))),
          slide('keyTolerance', t('key.tolerance'), v0.keyTolerance, video, { min: 0, max: 100 }, (c, v) => (c.keyTolerance = v)),
          slide('keySoftness', t('key.softness'), v0.keySoftness, video, { min: 0, max: 100 }, (c, v) => (c.keySoftness = v)),
          slide('keySpill', t('key.spill'), v0.keySpill, video, { min: 0, max: 100 }, (c, v) => (c.keySpill = v))),
        transitions('vtrans', video, ['dissolve', 'dip']));
    }

    if (audio.length) {
      const a0 = audio[0];
      out.push(
        section('audio', 'volume', t('inspector.audio'),
          anim('gain', t('inspector.volume'), audio, { min: -60, max: 12, step: 0.5 }),
          num('fadeIn', t('inspector.fadeIn'), a0.fadeIn, audio, { min: 0 }, (c, v) => (c.fadeIn = Math.min(Math.round(v), c.len - c.fadeOut))),
          num('fadeOut', t('inspector.fadeOut'), a0.fadeOut, audio, { min: 0 }, (c, v) => (c.fadeOut = Math.min(Math.round(v), c.len - c.fadeIn)))),
        audio.every((c) => !c.nest) && section('eq', 'eq', t('inspector.eq'),
          slide('eqLow', t('eq.low'), a0.eqLow, audio, { min: -24, max: 24, step: 0.5 }, (c, v) => (c.eqLow = v)),
          slide('eqMid', t('eq.mid'), a0.eqMid, audio, { min: -24, max: 24, step: 0.5 }, (c, v) => (c.eqMid = v)),
          slide('eqMidFreq', t('eq.midFreq'), a0.eqMidFreq, audio, { min: 200, max: 5000, step: 10 }, (c, v) => (c.eqMidFreq = v)),
          slide('eqHigh', t('eq.high'), a0.eqHigh, audio, { min: -24, max: 24, step: 0.5 }, (c, v) => (c.eqHigh = v))),
        audio.every((c) => !c.nest) && section('comp', 'comp', t('inspector.comp'),
          tick('comp', t('comp.on'), a0.comp, audio, (c, v) => (c.comp = v)),
          slide('compThreshold', t('comp.threshold'), a0.compThreshold, audio, { min: -60, max: 0 }, (c, v) => (c.compThreshold = v)),
          slide('compRatio', t('comp.ratio'), a0.compRatio, audio, { min: 1, max: 20, step: 0.5 }, (c, v) => (c.compRatio = v)),
          slide('compMakeup', t('comp.makeup'), a0.compMakeup, audio, { min: 0, max: 24, step: 0.5 }, (c, v) => (c.compMakeup = v))),
        audio.every((c) => !c.nest) && section('duck', 'duck', t('inspector.duck'),
          field(t('duck.track'), select(seq.tracks.some((x) => x.id === a0.duckTrack) ? a0.duckTrack : '', [
            ['', t('duck.none')],
            ...tracksOf(seq, 'audio').map((x, i) => [x.id, `A${i + 1}`] as [string, string]).filter(([id]) => audio.every((c) => c.track !== id)),
          ], (v) => this.commit(each(audio, (c) => (c.duckTrack = v))))),
          slide('duckAmount', t('duck.amount'), a0.duckAmount, audio, { min: 0, max: 36 }, (c, v) => (c.duckAmount = v)),
          num('duckFade', t('duck.fade'), a0.duckFade, audio, { min: 1, max: 120 }, (c, v) => (c.duckFade = Math.round(v)))),
        transitions('atrans', audio, ['crossfade']));
    }

    if (timed.length) {
      const frames = (c: Clip, s: Sequence) => mediaFrames(media.get(c.media)?.ref, s.fps);
      const moving = timed.filter((c) => video.includes(c));
      const sounding = timed.filter((c) => audio.includes(c));
      out.push(section('speed', 'speed', t('inspector.speedSection'),
        num('speed', t('inspector.speed'), timed[0].speed, timed, { min: 10, max: 1000 }, (c, v, s) => {
          setSpeed(s, c, v);
          fitToSource(c, frames(c, s));
        }),
        tick('reverse', t('inspector.reverse'), timed[0].reverse, timed, (c, v) => setReverse(c, v)),
        !!sounding.length && field(t('inspector.keepPitch'), checkbox(sounding[0].keepPitch, (v) => this.commit(each(sounding, (c) => (c.keepPitch = v))))),
        !!moving.length && field(t('inspector.freeze'), checkbox(moving[0].freeze, (v) => this.commit(each(moving, (c, s) => {
          c.freeze = v;
          fitToSource(c, frames(c, s));
        }))))));
    }

    const c0 = video[0] ?? audio[0];
    const keyHere = (['x', 'y', 'scale', 'rotation', 'opacity', 'gain'] as KeyProp[]).map((p) => keyAt(c0, p, localOf(c0))).find(Boolean);
    out.push(
      section('keys', 'key', t('inspector.keys'),
        field(t('inspector.interpolation'), select<Ease>(keyHere?.ease ?? this.ease, [
          ['linear', t('inspector.linear')], ['ease', t('inspector.ease')], ['hold', t('inspector.hold')],
        ], (v) => {
          this.ease = v;
          store.edit(each(clips, (c) => {
            for (const keys of Object.values(c.keys)) for (const k of keys) if (k.f === localOf(c)) k.ease = v;
          }));
        })),
        h('div', { class: 'row' }, cmdButton('key.prev', 'keyPrev'), cmdButton('key.next', 'keyNext'))),
      button({ icon: 'reset', label: t('inspector.reset'), onClick: () => store.edit(each(clips, (c) => resetLook(c))) }));
    return out.filter((p): p is Node => !!p);
  }
}

export const topbar = new Topbar();
export const bin = new Bin();
export const preview = new Preview();
export const inspector = new Inspector();
