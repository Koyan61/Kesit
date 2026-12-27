// Drives the running desktop app with real mouse and key input and measures what comes out.
// Start the app with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223, make the clips with
// "node tools/qa-media.mjs", then:
//   node --experimental-websocket tools/qa.mjs            every scenario
//   node --experimental-websocket tools/qa.mjs edit keys  only these
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from './cdp.mjs';

const MEDIA = resolve(dirname(fileURLToPath(import.meta.url)), '../test-media/qa').split('\\').join('/');
const OUT = `${MEDIA}/out`;
mkdirSync(OUT, { recursive: true });
const app = await connect();
const { ev, click, drag, key, wheel, sleep } = app;

const results = [];
const traces = [];
function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? `  [${typeof detail === 'string' ? detail : JSON.stringify(detail)}]` : ''}`);
  if (!pass) traces.push(ev(`return (window.__trace ?? []).slice(-140).map((r) => r.join(' ')).join('\\n');`).then((t) => t && console.log(`TRACE ${name}\n${t}\nENDTRACE`)));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

await ev(`
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // A question left open at start-up (restore an autosave) holds the app back: close it.
  for (let i = 0; i < 100 && !window.kesit; i++) {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    await sleep(100);
  }
  const K = window.kesit;
  // The last input events, with where the timeline was at the time; a failed check prints them.
  window.__trace = [];
  if (!window.__traced) {
    window.__traced = true;
    const push = (row) => { window.__trace.push(row); if (window.__trace.length > 3000) window.__trace.splice(0, 1500); };
    const state = () => { const r = document.querySelector('.timeline-canvas').getBoundingClientRect(); const b = document.querySelector('.timeline-body');
      return [Math.round(r.top), Math.round(r.left), Math.round(r.height), b.scrollTop, innerWidth, innerHeight, K.store.tool, K.timeline.drag?.kind ?? '-', document.hasFocus()]; };
    const note = (e) => push([Math.round(performance.now()), e.type, e.clientX | 0, e.clientY | 0, e.buttons, (e.target.className?.toString() || e.target.tagName).slice(0, 24), ...state()]);
    for (const t of ['mousedown', 'mouseup', 'wheel', 'dblclick']) addEventListener(t, note, true);
    addEventListener('keydown', (e) => push([Math.round(performance.now()), 'key', e.code, e.ctrlKey, e.shiftKey, e.target.tagName]), true);
    for (const t of ['blur', 'focus', 'resize']) addEventListener(t, () => push([Math.round(performance.now()), t, ...state()]));
    let last = 0;
    addEventListener('mousemove', (e) => { if (performance.now() - last > 25 || !e.buttons) { last = performance.now(); note(e); } }, true);
  }
  window.__q = {
    ids: {},
    names: {},
    async reset(files, o = {}) {
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      K.player.pause();
      K.store.load({ app: 'kesit', format: 1, media: [], seq: { width: o.width ?? 1920, height: o.height ?? 1080, fps: o.fps ?? 30,
        autoSize: !!o.autoSize,
        tracks: [{ id: 'v1', kind: 'video', muted: false }, { id: 'v2', kind: 'video', muted: false },
                 { id: 'a1', kind: 'audio', muted: false }, { id: 'a2', kind: 'audio', muted: false }],
        clips: [], inPoint: null, outPoint: null } }, null);
      await K.media.restore();
      await K.media.importPicked(Object.entries(files).map(([name, path]) => ({ name, path })));
      for (let i = 0; i < 1200; i++) {
        const l = K.media.list();
        if (l.length === Object.keys(files).length && l.every((m) => m.status === 'ready' || m.status === 'error')) break;
        await sleep(100);
      }
      this.ids = {};
      this.names = {};
      for (const m of K.media.list()) { this.ids[m.ref.name] = m.ref.id; this.names[m.ref.id] = m.ref.name; }
      // What the panels remember between projects goes back to its default, so a run does not depend on the one before it.
      K.inspector.ease = 'linear';
      K.inspector.curveChannel = 'm';
      if (K.scopes.open) K.run('view.scopes');
      const scope = document.querySelector('.scopes select');
      if (scope && scope.value !== 'waveform') { scope.value = 'waveform'; scope.dispatchEvent(new Event('change')); }
      K.store.setTool('select');
      K.timeline.setTrackHeight(54);
      this.zoom(o.ppf ?? 2);
      return K.media.list().map((m) => ({ name: m.ref.name, status: m.status, error: m.error ?? '', kind: m.ref.kind,
        duration: m.ref.duration, width: m.ref.width, height: m.ref.height, fps: m.ref.fps, v: m.ref.hasVideo, a: m.ref.hasAudio }));
    },
    zoom(ppf) { K.timeline.pxPerFrame = ppf; K.timeline.scrollX = 0; K.timeline.invalidate(); },
    /** Window position of a frame on a track; dy moves away from the middle of the row. */
    at(frame, track, dy = 0) {
      const r = document.querySelector('.timeline-canvas').getBoundingClientRect();
      const seq = K.store.seq;
      const rows = [...seq.tracks.filter((t) => t.kind === 'video').reverse(), ...seq.tracks.filter((t) => t.kind === 'audio')];
      const row = rows.findIndex((t) => t.id === track);
      return [r.left + frame * K.timeline.pxPerFrame - K.timeline.scrollX, track === 'ruler' ? r.top + 12 : r.top + K.timeline.rowTop(row) + K.timeline.rowHeight(rows[row]) / 2 + dy];
    },
    bin(name) {
      const el = [...document.querySelectorAll('.bin-item')].find((e) => e.querySelector('.bin-name').textContent === name);
      const r = el.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    },
    put(track, name, start, len, extra = {}) {
      const c = K.model.makeClip({ track, media: name ? this.ids[name] : '', start, len, ...extra });
      K.store.edit((s) => { s.clips.push(c); });
      return c.id;
    },
    clips() {
      const order = K.store.seq.tracks.map((t) => t.id);
      return K.store.seq.clips.map((c) => ({ t: c.track, m: this.names[c.media] ?? (c.title ? 'title' : '?'), s: c.start, l: c.len, o: c.offset, id: c.id, link: c.link }))
        .sort((p, q) => order.indexOf(p.t) - order.indexOf(q.t) || p.s - q.s);
    },
    /** "v1:0+360@0" for each clip, in track and time order. */
    lay() { return this.clips().map((c) => c.t + ':' + c.s + '+' + c.l + '@' + c.o).join(' '); },
    sel() { return this.clips().filter((c) => K.store.selection.has(c.id)).map((c) => c.t + ':' + c.s).join(' '); },
    overlaps() {
      const out = [];
      const cs = K.store.seq.clips;
      for (const a of cs) for (const b of cs) if (a.id < b.id && a.track === b.track && a.start < b.start + b.len && b.start < a.start + a.len) out.push(a.track + ':' + a.start + '/' + b.start);
      return out;
    },
    /** Shows a frame and waits until every clip on screen has its picture. */
    async show(frame) {
      K.player.pause();
      K.player.seek(frame);
      const seq = K.store.seq;
      for (let i = 0; i < 150; i++) {
        K.player.tick();
        await sleep(40);
        const vis = K.model.visibleLeaves(seq, frame, K.store.nests).filter((l) => K.media.get(l.clip.media)?.vSink);
        const ok = vis.every((l) => { const r = K.player.readers.get(l.key); return r && r.cur && !r.seekBusy && r.seekWant === null; });
        if (ok && i > 1) break;
      }
      K.player.tick();
      const c = K.player.canvas;
      const o = document.createElement('canvas');
      o.width = c.width; o.height = c.height;
      const g = o.getContext('2d');
      g.drawImage(c, 0, 0);
      return { o, g };
    },
    /** Reads the frame number written along the top of the picture; x0..x1 and y give where the strip is, in 0..1. */
    async code(frame, x0 = 0, x1 = 1, y = 1 / 54) {
      const { o, g } = await this.show(frame);
      const px = (i) => g.getImageData(Math.floor((x0 + ((i + 0.5) / 20) * (x1 - x0)) * o.width), Math.floor(y * o.height), 1, 1).data[0];
      let n = 0;
      for (let i = 0; i < 16; i++) if (px(i) > 128) n |= 1 << i;
      return px(16) > 128 && px(17) < 128 ? n : -1;
    },
    async pixel(frame, fx, fy) {
      const { o, g } = await this.show(frame);
      return [...g.getImageData(Math.floor(fx * o.width), Math.floor(fy * o.height), 1, 1).data];
    },
  };
  const quality = document.querySelector('.transport select');
  if (quality.value !== '1') { quality.value = '1'; quality.dispatchEvent(new Event('change')); }
  return 'ready';
`);

const q = (code) => ev(`const K = window.kesit, Q = window.__q, sleep = (ms) => new Promise((r) => setTimeout(r, ms)); ${code}`);
const at = (frame, track, dy = 0) => q(`return Q.at(${frame}, '${track}', ${dy});`);
const lay = () => q('return Q.lay();');
const sel = () => q('return Q.sel();');
const frame = () => q('return K.player.frame;');
const file = (name) => `${MEDIA}/${name}`;
const files = (...names) => Object.fromEntries(names.map((n) => [n, file(n)]));
const reset = (names, o = {}) => q(`return await Q.reset(${JSON.stringify(files(...names))}, ${JSON.stringify(o)});`);
/** Presses on one clip position and lets go on another, with real mouse events. */
async function pull(from, to, mods = '') {
  await drag([await at(...from), await at(...to)], mods);
}
async function press(frameNo, track, mods = '', dy = 0) {
  await click(...(await at(frameNo, track, dy)), mods);
}
const ff = (args, opts = {}) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 30, timeout: 300_000, ...opts });

const scenarios = {
  /** Mouse editing on the timeline: placing, selecting, moving, trimming, cutting. */
  async edit() {
    const status = await reset(['num1080.mp4', 'tone441.wav']);
    check('media opens', status.every((m) => m.status === 'ready'), status.map((m) => `${m.name} ${m.status}`).join(', '));

    await click(...(await q("return Q.bin('num1080.mp4');")), '', 2);
    check('double-click in the media list adds the clip at the playhead, with its sound', await lay() === 'v1:0+360@0 a1:0+360@0', await lay());
    check('the playhead moves to the end of the new clip', await frame() === 360, await frame());
    check('picture and sound are linked', await q('const c = Q.clips(); return !!c[0].link && c[0].link === c[1].link;'));

    await drag([await q("return Q.bin('tone441.wav');"), await at(100, 'a2')]);
    check('dragging from the media list drops the clip where the mouse is', await lay() === 'v1:0+360@0 a1:0+360@0 a2:100+240@0', await lay());

    await press(50, 'v1');
    check('click selects the clip and its linked sound', await sel() === 'v1:0 a1:0', await sel());
    await press(50, 'v1', 'Alt');
    check('Alt+click selects only the clip under the mouse', await sel() === 'v1:0', await sel());
    await press(150, 'a2', 'Shift');
    check('Shift+click adds to the selection', await sel() === 'v1:0 a2:100', await sel());
    await press(500, 'v2');
    check('click on an empty spot clears the selection', await sel() === '', await sel());
    await pull([380, 'v2'], [90, 'a2']);
    check('dragging a box selects what it touches', await sel() === 'v1:0 a1:0 a2:100', await sel());
    await press(500, 'v2');

    await pull([50, 'v1'], [110, 'v1']);
    check('dragging a clip moves it with its sound', await lay() === 'v1:60+360@0 a1:60+360@0 a2:100+240@0', await lay());
    await key('Ctrl+KeyZ');
    check('Ctrl+Z undoes the move', await lay() === 'v1:0+360@0 a1:0+360@0 a2:100+240@0', await lay());
    await key('Ctrl+Shift+KeyZ');
    check('Ctrl+Shift+Z redoes it', await lay() === 'v1:60+360@0 a1:60+360@0 a2:100+240@0', await lay());
    await key('Ctrl+KeyZ');

    await pull([50, 'v1'], [50, 'v2']);
    check('dragging up moves the picture to the track above, the sound stays', await lay() === 'v1:0+360@0 a1:0+360@0 a2:100+240@0'.replace('v1:', 'v2:'), await lay());
    await key('Ctrl+KeyZ');

    await pull([359, 'v1'], [299, 'v1']);
    check('dragging the end trims the clip and its sound', await lay() === 'v1:0+300@0 a1:0+300@0 a2:100+240@0', await lay());
    await pull([299, 'v1'], [420, 'v1']);
    check('a trim stops where the source ends', await lay() === 'v1:0+360@0 a1:0+360@0 a2:100+240@0', await lay());
    await pull([1, 'v1'], [31, 'v1']);
    check('dragging the start trims the head', await lay() === 'v1:30+330@30 a1:30+330@30 a2:100+240@0', await lay());

    // A second clip right after the first, and a second sound on a2 with a 60-frame gap before it.
    await q("Q.put('v1', 'num1080.mp4', 360, 200, { link: 'L2' }); Q.put('a1', 'num1080.mp4', 360, 200, { link: 'L2' }); Q.put('a2', 'tone441.wav', 400, 100);");
    await pull([359, 'v1'], [329, 'v1']);
    check('a plain trim leaves a gap and moves nothing else', await lay() === 'v1:30+300@30 v1:360+200@0 a1:30+300@30 a1:360+200@0 a2:100+240@0 a2:400+100@0', await lay());
    await key('Ctrl+KeyZ');
    await pull([361, 'v1'], [340, 'v1']);
    check('a plain trim cannot run into the clip before it', await lay() === 'v1:30+330@30 v1:360+200@0 a1:30+330@30 a1:360+200@0 a2:100+240@0 a2:400+100@0', await lay());
    await pull([359, 'v1'], [259, 'v1'], 'Ctrl');
    check('a ripple trim never makes clips overlap', (await q('return Q.overlaps();')).length === 0, `${await lay()} overlaps ${JSON.stringify(await q('return Q.overlaps();'))}`);
    check('a ripple trim stops when a clip on another track would collide (60 frames of room)', await lay() === 'v1:30+270@30 v1:300+200@0 a1:30+270@30 a1:300+200@0 a2:100+240@0 a2:340+100@0', await lay());
    await key('Ctrl+KeyZ');
    await key('KeyB');
    check('B picks the ripple tool', await q('return K.store.tool;') === 'ripple');
    await pull([359, 'v1'], [339, 'v1']);
    check('ripple tool: shortening pulls later clips on every track', await lay() === 'v1:30+310@30 v1:340+200@0 a1:30+310@30 a1:340+200@0 a2:100+240@0 a2:380+100@0', await lay());
    await pull([339, 'v1'], [359, 'v1']);
    check('ripple tool: lengthening pushes them back', await lay() === 'v1:30+330@30 v1:360+200@0 a1:30+330@30 a1:360+200@0 a2:100+240@0 a2:400+100@0', await lay());
    await pull([361, 'v1'], [381, 'v1']);
    check('ripple tool on a head: the clip gets shorter and later clips close up', await lay() === 'v1:30+330@30 v1:360+180@20 a1:30+330@30 a1:360+180@20 a2:100+240@0 a2:400+100@0', await lay());
    await key('Ctrl+KeyZ');
    await key('KeyN');
    await pull([359, 'v1'], [339, 'v1']);
    check('roll tool: a roll cannot show frames the second clip does not have', await lay() === 'v1:30+330@30 v1:360+200@0 a1:30+330@30 a1:360+200@0 a2:100+240@0 a2:400+100@0', await lay());
    await pull([361, 'v1'], [391, 'v1']);
    check('roll tool: a roll stops where a source runs out', await lay() === 'v1:30+330@30 v1:360+200@0 a1:30+330@30 a1:360+200@0 a2:100+240@0 a2:400+100@0', await lay());
    await q("K.store.edit((s) => { for (const c of s.clips) if (c.start === 360) c.offset = 60; });");
    await pull([361, 'v1'], [341, 'v1']);
    check('roll tool: rolling back shows earlier frames of the second clip', await lay() === 'v1:30+310@30 v1:340+220@40 a1:30+310@30 a1:340+220@40 a2:100+240@0 a2:400+100@0', await lay());
    await key('KeyV');

    // Insert edits.
    await reset(['num1080.mp4', 'tone441.wav']);
    await q("Q.put('v1', 'num1080.mp4', 0, 100, { link: 'L1' }); Q.put('a1', 'num1080.mp4', 0, 100, { link: 'L1' }); Q.put('a2', 'tone441.wav', 20, 100); K.player.seek(50);");
    await click(...(await q("return Q.bin('tone441.wav');")));
    await key('Comma');
    check('comma inserts the media at the playhead and pushes everything after it', await lay() === 'v1:0+50@0 v1:290+50@50 a1:0+50@0 a1:50+240@0 a1:290+50@50 a2:20+30@0 a2:290+70@30' && (await q('return Q.overlaps();')).length === 0, await lay());
    await key('Ctrl+KeyZ');
    await q('K.player.seek(50);');
    await key('Period');
    check('period overwrites instead', await lay() === 'v1:0+100@0 a1:0+50@0 a1:50+240@0 a2:20+100@0', await lay());
    await key('Ctrl+KeyZ');
    await drag([await q("return Q.bin('tone441.wav');"), await at(50, 'a1')], 'Ctrl');
    check('Ctrl+drop from the media list inserts', await lay() === 'v1:0+50@0 v1:290+50@50 a1:0+50@0 a1:50+240@0 a1:290+50@50 a2:20+30@0 a2:290+70@30', await lay());
    await key('Ctrl+KeyZ');
    await press(60, 'a2');
    await key('Ctrl+KeyC');
    await q('K.player.seek(50);');
    await key('Ctrl+Shift+KeyV');
    check('Ctrl+Shift+V pastes as an insert', await lay() === 'v1:0+50@0 v1:150+50@50 a1:0+50@0 a1:150+50@50 a2:20+30@0 a2:50+100@0 a2:150+70@30' && await frame() === 150, `${await lay()} at ${await frame()}`);

    // Cutting.
    await reset(['num1080.mp4', 'tone441.wav']);
    await q("Q.put('v1', 'num1080.mp4', 0, 360, { link: 'L1' }); Q.put('a1', 'num1080.mp4', 0, 360, { link: 'L1' }); Q.put('a2', 'tone441.wav', 100, 240);");
    await key('KeyC');
    await press(200, 'v1');
    check('razor cuts the clip and its sound where you click', await lay() === 'v1:0+200@0 v1:200+160@200 a1:0+200@0 a1:200+160@200 a2:100+240@0', await lay());
    check('the two halves of a cut pair stay linked to each other', await q('const c = Q.clips(); return c[0].link === c[2].link && c[1].link === c[3].link && c[0].link !== c[1].link;'));
    await press(150, 'v1', 'Shift');
    check('Shift+razor cuts every track', await lay() === 'v1:0+150@0 v1:150+50@150 v1:200+160@200 a1:0+150@0 a1:150+50@150 a1:200+160@200 a2:100+50@0 a2:150+190@50', await lay());
    await key('KeyV');
    check('V goes back to the select tool', await q('return K.store.tool;') === 'select');
    await press(120, 'a2');
    await q('K.player.seek(120);');
    await key('Ctrl+KeyK');
    check('Ctrl+K cuts only the selected clip when it is under the playhead', await lay() === 'v1:0+150@0 v1:150+50@150 v1:200+160@200 a1:0+150@0 a1:150+50@150 a1:200+160@200 a2:100+20@0 a2:120+30@20 a2:150+190@50', await lay());
    await key('Ctrl+KeyZ');
    await key('Ctrl+Shift+KeyK');
    check('Ctrl+Shift+K cuts every track whatever is selected', (await lay()).includes('v1:0+120@0 v1:120+30@120') && (await lay()).includes('a2:100+20@0'), await lay());
    await key('Ctrl+KeyZ');
    await q('K.player.seek(300);');
    await key('Ctrl+KeyK');
    check('Ctrl+K cuts every clip under the playhead when the selected one is elsewhere', await lay() === 'v1:0+150@0 v1:150+50@150 v1:200+100@200 v1:300+60@300 a1:0+150@0 a1:150+50@150 a1:200+100@200 a1:300+60@300 a2:100+50@0 a2:150+150@50 a2:300+40@200', await lay());

    await press(170, 'v1');
    await key('Delete');
    check('Delete removes the clip and its sound and leaves the gap', await lay() === 'v1:0+150@0 v1:200+100@200 v1:300+60@300 a1:0+150@0 a1:200+100@200 a1:300+60@300 a2:100+50@0 a2:150+150@50 a2:300+40@200', await lay());
    await key('Ctrl+KeyZ');
    await press(170, 'v1');
    await key('Backspace');
    check('Backspace deletes too', await lay() === 'v1:0+150@0 v1:200+100@200 v1:300+60@300 a1:0+150@0 a1:200+100@200 a1:300+60@300 a2:100+50@0 a2:150+150@50 a2:300+40@200', await lay());
    await key('Ctrl+KeyZ');
    await q('K.store.edit((s) => { s.clips = s.clips.filter((c) => c.track !== "a2"); });');
    await press(170, 'v1');
    await key('Shift+Delete');
    check('Shift+Delete removes the clip and closes the gap', await lay() === 'v1:0+150@0 v1:150+100@200 v1:250+60@300 a1:0+150@0 a1:150+100@200 a1:250+60@300', await lay());

    // Copy and paste.
    await press(170, 'v1');
    await key('Ctrl+KeyC');
    await q('K.player.seek(400);');
    await key('Ctrl+KeyV');
    check('paste puts the copy at the playhead on the same tracks', await lay() === 'v1:0+150@0 v1:150+100@200 v1:250+60@300 v1:400+100@200 a1:0+150@0 a1:150+100@200 a1:250+60@300 a1:400+100@200', await lay());
    check('the pasted clips are selected and linked to each other only', await sel() === 'v1:400 a1:400' && await q('const c = Q.clips(); return c[3].link === c[7].link && c[3].link !== c[1].link;'), await sel());
    check('the playhead moves to the end of what was pasted', await frame() === 500, await frame());
    await q('K.player.seek(100);');
    await key('Ctrl+KeyV');
    check('pasting over a clip overwrites it', (await q('return Q.overlaps();')).length === 0 && (await lay()).startsWith('v1:0+100@0 v1:100+100@200 v1:200+50@250'), await lay());
    await key('Ctrl+KeyZ');
    await press(170, 'v1');
    await key('Ctrl+KeyX');
    check('Ctrl+X removes the clip and keeps it for pasting', !(await lay()).includes('v1:150+100'), await lay());
    await key('Ctrl+KeyA');
    check('Ctrl+A selects everything', (await sel()).split(' ').length === 6, await sel());
    await key('Ctrl+Shift+KeyA');
    check('Ctrl+Shift+A clears the selection', await sel() === '');
  },

  /** Keyboard transport, marks, tools and view. */
  async keys() {
    await reset(['num1080.mp4']);
    await q("Q.put('v1', 'num1080.mp4', 0, 200, { link: 'L1' }); Q.put('a1', 'num1080.mp4', 0, 200, { link: 'L1' }); Q.put('v1', 'num1080.mp4', 200, 160, { offset: 200 }); K.player.seek(0);");
    await key('ArrowRight'); await key('ArrowRight'); await key('ArrowRight');
    check('Right steps one frame', await frame() === 3, await frame());
    await key('Shift+ArrowRight');
    check('Shift+Right steps five frames', await frame() === 8, await frame());
    await key('ArrowLeft');
    await key('Shift+ArrowLeft');
    check('Left and Shift+Left step back', await frame() === 2, await frame());
    await key('ArrowDown');
    check('Down goes to the next cut', await frame() === 200, await frame());
    await key('ArrowDown');
    check('Down again goes to the end', await frame() === 360, await frame());
    await key('ArrowUp');
    check('Up goes to the previous cut', await frame() === 200, await frame());
    await key('End');
    check('End goes to the end', await frame() === 360, await frame());
    await key('Home');
    check('Home goes to the start', await frame() === 0, await frame());

    await key('Space');
    await sleep(1000);
    const playing = await q('return [K.player.playing, K.player.rate, K.player.frame];');
    await key('Space');
    const stopped = await q('return [K.player.playing, K.player.frame];');
    check('Space plays at normal speed and Space stops', playing[0] && playing[1] === 1 && playing[2] > 15 && playing[2] < 45 && !stopped[0], `${playing} then ${stopped}`);
    await key('KeyL');
    const r1 = await q('return K.player.rate;');
    await key('KeyL');
    const r2 = await q('return K.player.rate;');
    await key('KeyL');
    const r3 = await q('return K.player.rate;');
    await key('KeyK');
    check('L plays, L again speeds up, K stops', r1 === 1 && r2 === 2 && r3 === 4 && !(await q('return K.player.playing;')), `${r1} ${r2} ${r3}`);
    await q('K.player.seek(300);');
    await key('KeyJ');
    await sleep(700);
    const back = await q('return [K.player.playing, K.player.rate, K.player.frame];');
    await key('KeyK');
    check('J plays backward', back[0] && back[1] === -1 && back[2] < 295 && back[2] > 265, `${back}`);

    await q('K.player.seek(30);');
    await key('KeyI');
    await q('K.player.seek(90);');
    await key('KeyO');
    check('I and O mark a range that includes the frame under the playhead', same(await q('return [K.store.seq.inPoint, K.store.seq.outPoint];'), [30, 91]), await q('return [K.store.seq.inPoint, K.store.seq.outPoint];'));
    await q('K.player.seek(0);');
    await key('Shift+KeyO');
    const atOut = await frame();
    await key('Shift+KeyI');
    check('Shift+I and Shift+O go to the marks', atOut === 90 && await frame() === 30, `${atOut} ${await frame()}`);
    await key('Ctrl+Shift+KeyX');
    check('Ctrl+Shift+X clears the marks', same(await q('return [K.store.seq.inPoint, K.store.seq.outPoint];'), [null, null]));

    const tools = [];
    for (const k of ['KeyC', 'KeyB', 'KeyN', 'KeyY', 'KeyV']) { await key(k); tools.push(await q('return K.store.tool;')); }
    check('C, B, N, Y and V pick razor, ripple, roll, slip and select', same(tools, ['razor', 'ripple', 'roll', 'slip', 'select']), tools.join(' '));
    const snap0 = await q('return JSON.parse(localStorage.getItem("kesit.settings")).snapping;');
    await key('KeyS');
    const snap1 = await q('return JSON.parse(localStorage.getItem("kesit.settings")).snapping;');
    await key('KeyS');
    check('S turns snapping off and on', snap0 !== snap1 && await q('return JSON.parse(localStorage.getItem("kesit.settings")).snapping;') === snap0);

    await q('Q.zoom(2); K.player.seek(100);');
    await key('Equal');
    const zin = await q('return [K.timeline.pxPerFrame, K.timeline.scrollX];');
    await key('Minus'); await key('Minus');
    const zout = await q('return K.timeline.pxPerFrame;');
    await key('Backslash');
    const fit = await q('return [K.timeline.pxPerFrame, K.timeline.scrollX, document.querySelector(".timeline-canvas").clientWidth];');
    check('= zooms in, - zooms out, \\ fits the whole sequence', zin[0] > 2 && zout < 2 && fit[0] * 360 < fit[2] && fit[0] * 360 > fit[2] * 0.5 && fit[1] === 0, `${zin} ${zout} ${fit}`);
    await q('Q.zoom(8); K.timeline.scrollX = 400; K.player.seek(100);');
    await key('Equal');
    const kept = await q('return (100 * K.timeline.pxPerFrame - K.timeline.scrollX);');
    check('keyboard zoom keeps the playhead in place', Math.abs(kept - 400) < 2, kept);
    await q('Q.zoom(2);');
    const p = await at(200, 'v1');
    await wheel(p[0], p[1], 120);
    const sx = await q('return K.timeline.scrollX;');
    const under = `(${p[0]} - document.querySelector('.timeline-canvas').getBoundingClientRect().left + K.timeline.scrollX) / K.timeline.pxPerFrame`;
    const before = await q(`return ${under};`);
    await wheel(p[0], p[1], -120, 'Ctrl');
    const zw = await q(`return [K.timeline.pxPerFrame, ${under}];`);
    await wheel(p[0], p[1], 120, 'Alt');
    const za = await q('return K.timeline.pxPerFrame;');
    check('the wheel scrolls along the timeline; Ctrl+wheel and Alt+wheel zoom at the mouse', sx === 120 && zw[0] > 2 && Math.abs(zw[1] - before) < 0.5 && za < zw[0], `${sx} ${zw} ${before} ${za}`);
  },
};

/** The frame number written in every frame of a video file, and whether its flash cell is lit. */
function codesOf(path) {
  const raw = ff(['-i', path, '-vf', 'crop=iw:ih/27:0:0,scale=20:1:flags=area,format=gray', '-f', 'rawvideo', '-']);
  const out = [];
  for (let f = 0; f * 20 < raw.length; f++) {
    const px = (i) => raw[f * 20 + i];
    let n = 0;
    for (let i = 0; i < 16; i++) if (px(i) > 128) n |= 1 << i;
    out.push({ n: px(16) > 128 && px(17) < 128 ? n : -1, flash: px(18) > 128 });
  }
  return out;
}
const SR = 48000;
function audioOf(path) {
  const raw = ff(['-i', path, '-af', 'pan=mono|c0=c0', '-ar', String(SR), '-f', 'f32le', '-']);
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
}
/** Amplitude of one frequency in a window. */
function tone(a, f, t0, t1) {
  let re = 0, im = 0;
  const i0 = Math.max(0, Math.round(t0 * SR)), i1 = Math.min(a.length, Math.round(t1 * SR));
  for (let i = i0; i < i1; i++) { re += a[i] * Math.cos((2 * Math.PI * f * i) / SR); im += a[i] * Math.sin((2 * Math.PI * f * i) / SR); }
  return (2 * Math.hypot(re, im)) / Math.max(1, i1 - i0);
}
/** Times at which a burst of one frequency starts. */
function onsets(a, f = 1000, floor = 0.12) {
  const out = [];
  const win = 0.004;
  let on = false;
  for (let t = 0; t + win < a.length / SR; t += 0.001) {
    const loud = tone(a, f, t, t + win) > floor;
    // A burst that is stretched can dip in the middle: starts closer than 80 ms count once.
    if (loud && !on && t + win / 2 - (out[out.length - 1] ?? -1) > 0.08) out.push(Math.round((t + win / 2) * 1000) / 1000);
    on = loud;
  }
  return out;
}
/** The strongest frequency between two bounds, by a coarse scan. */
function peak(a, t0, t1, lo, hi, stepHz = 2) {
  let best = 0, at = 0;
  for (let f = lo; f <= hi; f += stepHz) { const v = tone(a, f, t0, t1); if (v > best) { best = v; at = f; } }
  return at;
}
/** Mean level of one frequency, measured in short windows so a slow phase drift does not hide it. */
function level(a, f, t0, t1) {
  let sum = 0, n = 0;
  for (let t = t0; t + 0.1 <= t1 + 1e-9; t += 0.1) { sum += tone(a, f, t, t + 0.1); n++; }
  return sum / n;
}
function probe(path) {
  const data = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries',
    'stream=codec_type,codec_name,width,height,nb_read_frames,avg_frame_rate,sample_rate,channels,start_time,duration:format=duration,bit_rate', '-of', 'json', path]).toString());
  return { video: data.streams.find((x) => x.codec_type === 'video'), audio: data.streams.find((x) => x.codec_type === 'audio'), seconds: Number(data.format.duration), mbps: Number(data.format.bit_rate) / 1e6 };
}
async function exportTo(name, o = {}) {
  const path = `${OUT}/${name}.mp4`;
  const info = await q(`
    const seq = structuredClone(K.store.seq);
    const t0 = performance.now();
    const res = await K.exportVideo(seq, { path: ${JSON.stringify(path)}, width: ${o.width ?? 'seq.width'}, height: ${o.height ?? 'seq.height'}, bitrate: ${o.bitrate ?? 12e6},
      codec: 'avc', from: ${o.from ?? 0}, to: ${o.to ?? 'K.model.seqEnd(seq)'} }, () => {}, () => false);
    return { res, ms: Math.round(performance.now() - t0) };`);
  return { path, ...info };
}
const runs = (codes) => {
  // "100-159 30-89" for a list of frame numbers that count up in stretches.
  const out = [];
  let a = codes[0], p = codes[0];
  for (const c of codes.slice(1)) { if (c !== p + 1) { out.push(`${a}-${p}`); a = c; } p = c; }
  out.push(`${a}-${p}`);
  return out.join(' ');
};

Object.assign(scenarios, {
  /** Exports measured against the numbers in the picture and the beeps in the sound. */
  async export() {
    await reset(['num1080.mp4']);
    const pair = (start, len, offset, link) => `Q.put('v1', 'num1080.mp4', ${start}, ${len}, { offset: ${offset}, link: '${link}' }); Q.put('a1', 'num1080.mp4', ${start}, ${len}, { offset: ${offset}, link: '${link}' });`;
    await q(pair(0, 60, 100, 'A') + pair(60, 60, 30, 'B') + pair(120, 30, 300, 'C'));
    const r = await exportTo('cuts');
    const codes = codesOf(r.path);
    check('export: every frame of every cut is the right source frame', runs(codes.map((c) => c.n)) === '100-159 30-89 300-329', runs(codes.map((c) => c.n)));
    const p = probe(r.path);
    check('export: 150 frames at 30 fps, 5 seconds, 1920x1080 H.264', Number(p.video.nb_read_frames) === 150 && p.video.avg_frame_rate === '30/1' && Math.abs(p.seconds - 5) < 0.05 && p.video.width === 1920 && p.video.codec_name === 'h264', `${p.video.nb_read_frames} frames ${p.video.avg_frame_rate} ${p.seconds}s ${p.video.width}x${p.video.height} ${p.video.codec_name}`);
    check('export: sound is 48 kHz stereo AAC and as long as the picture', p.audio.codec_name === 'aac' && p.audio.sample_rate === '48000' && p.audio.channels === 2 && Math.abs(Number(p.audio.duration) - 5) < 0.05, `${p.audio.codec_name} ${p.audio.sample_rate} ${p.audio.channels}ch ${p.audio.duration}s start ${p.audio.start_time}`);
    const a = audioOf(r.path);
    const flashes = codes.map((c, i) => (c.flash ? i / 30 : -1)).filter((t) => t >= 0);
    const beeps = onsets(a);
    const worst = Math.max(...flashes.map((t, i) => Math.abs((beeps[i] ?? 99) - t)));
    check('export: each beep is within one frame of its flash', flashes.length === 5 && beeps.length === 5 && worst < 1 / 30, `flashes ${flashes.map((t) => t.toFixed(3))} beeps ${beeps} worst ${(worst * 1000).toFixed(1)} ms`);
    const lvl = level(a, 220, 0.3, 0.6);
    check('export: the level of the sound is unchanged', Math.abs(lvl - 0.1) < 0.012, lvl.toFixed(4));

    await q('K.store.edit((s) => { s.inPoint = 45; s.outPoint = 76; });');
    const m = await exportTo('marks', { from: 45, to: 76 });
    const mc = codesOf(m.path).map((c) => c.n);
    check('export: a marked range exports exactly its frames', runs(mc) === '145-159 30-45', runs(mc));

    // Speed: the picture skips or repeats frames, the sound keeps its pitch or not.
    await reset(['num1080.mp4']);
    await q("Q.put('v1', 'num1080.mp4', 0, 60, { offset: 0, speed: 200, link: 'A' }); Q.put('a1', 'num1080.mp4', 0, 60, { offset: 0, speed: 200, link: 'A' });" +
      "Q.put('v1', 'num1080.mp4', 60, 120, { offset: 120, speed: 50, link: 'B' }); Q.put('a1', 'num1080.mp4', 60, 120, { offset: 120, speed: 50, link: 'B' });" +
      "Q.put('v1', 'num1080.mp4', 180, 60, { offset: 299, reverse: true, link: 'C' }); Q.put('a1', 'num1080.mp4', 180, 60, { offset: 299, reverse: true, link: 'C' });");
    const s = await exportTo('speed');
    const sc = codesOf(s.path).map((c) => c.n);
    const want = [...Array(60).keys()].map((i) => i * 2).concat([...Array(120).keys()].map((i) => 120 + Math.floor(i / 2)), [...Array(60).keys()].map((i) => 299 - i));
    check('export: 200%, 50% and reverse show the right source frames', same(sc, want), `${sc.slice(0, 4)} … ${sc.slice(58, 64)} … ${sc.slice(178, 184)}`);
    const sa = audioOf(s.path);
    const f200 = peak(sa, 0.3, 1.7, 150, 500), f50 = peak(sa, 2.5, 5.5, 80, 500), fRev = peak(sa, 6.3, 7.7, 150, 500);
    check('export: the pitch stays at 220 Hz at 200% and 50% when "Keep pitch" is on', Math.abs(f200 - 220) <= 4 && Math.abs(f50 - 220) <= 4 && Math.abs(fRev - 220) <= 4, `${f200} ${f50} ${fRev}`);
    const sb = onsets(sa);
    // Source beeps at 0, 1 s (200%: timeline 0, 0.5, 1, 1.5), 4, 5 s (50%: 2, 4), then the reversed second 9 to 8.
    const wantBeeps = [0, 0.5, 1, 1.5, 2, 4];
    const off = Math.max(...wantBeeps.map((t, i) => Math.abs((sb[i] ?? 99) - t)));
    check('export: with the pitch kept, beeps still land within one frame of where the speed puts them', off < 1 / 30, `${sb} worst ${(off * 1000).toFixed(1)} ms`);
    const l200 = level(sa, 220, 0.1, 0.4), l50 = level(sa, 220, 2.5, 3.5);
    check('export: with the pitch kept, the level is unchanged', Math.abs(l200 - 0.1) < 0.02 && Math.abs(l50 - 0.1) < 0.02, `${l200.toFixed(3)} ${l50.toFixed(3)}`);
    await q('K.store.edit((s) => { for (const c of s.clips) c.keepPitch = false; });');
    const s2 = await exportTo('speed-pitch');
    const sa2 = audioOf(s2.path);
    const g200 = peak(sa2, 0.3, 1.7, 150, 500), g50 = peak(sa2, 2.5, 5.5, 80, 500);
    check('export: with "Keep pitch" off the pitch follows the speed (440 Hz and 110 Hz)', Math.abs(g200 - 440) <= 4 && Math.abs(g50 - 110) <= 4, `${g200} ${g50}`);
  },

  /** Slip, snapping, scrubbing, trims to the playhead, links, sequences, project settings, languages. */
  async more() {
    await reset(['num1080.mp4', 'tone441.wav'], { ppf: 4 });
    const two = "Q.put('v1', 'num1080.mp4', 0, 100, { offset: 100, link: 'A' }); Q.put('a1', 'num1080.mp4', 0, 100, { offset: 100, link: 'A' });" +
      "Q.put('v1', 'num1080.mp4', 100, 100, { link: 'B' }); Q.put('a1', 'num1080.mp4', 100, 100, { link: 'B' });";
    await q(two);
    await key('KeyY');
    await pull([50, 'v1'], [70, 'v1']);
    check('slip: dragging right shows earlier frames, the clip stays where it is', await lay() === 'v1:0+100@80 v1:100+100@0 a1:0+100@80 a1:100+100@0', await lay());
    await pull([50, 'v1'], [300, 'v1']);
    check('slip stops at the start of the source', await lay() === 'v1:0+100@0 v1:100+100@0 a1:0+100@0 a1:100+100@0', await lay());
    await key('KeyV');
    await key('Ctrl+KeyZ'); await key('Ctrl+KeyZ');

    await q('K.player.seek(250);');
    await pull([150, 'v1'], [198, 'v1']);
    check('a moved clip snaps to the playhead', (await lay()).includes('v1:150+100@0'), await lay());
    await key('Ctrl+KeyZ');
    await key('KeyS');
    await pull([150, 'v1'], [198, 'v1']);
    check('with snapping off it lands where it is dropped', (await lay()).includes('v1:148+100@0'), await lay());
    await key('KeyS');
    await key('Ctrl+KeyZ');
    await pull([150, 'v1'], [80, 'v1']);
    check('dropping a clip on another overwrites what is under it', await lay() === 'v1:0+30@100 v1:30+100@0 a1:0+30@100 a1:30+100@0' && (await q('return Q.overlaps();')).length === 0, await lay());
    await key('Ctrl+KeyZ');

    await pull([20, 'ruler'], [60, 'ruler']);
    const scrub = await frame();
    await pull([20, 'ruler'], [101, 'ruler'], 'Shift');
    check('dragging in the ruler moves the playhead; with Shift it snaps to cuts', scrub === 60 && await frame() === 100, `${scrub} ${await frame()}`);

    await q('K.player.seek(30);');
    await key('KeyQ');
    check('Q trims from the start of the clip to the playhead and closes the gap', await lay() === 'v1:0+70@130 v1:70+100@0 a1:0+70@130 a1:70+100@0' && await frame() === 0, `${await lay()} at ${await frame()}`);
    await q('K.player.seek(50);');
    await key('KeyW');
    check('W trims from the playhead to the end of the clip and closes the gap', await lay() === 'v1:0+50@130 v1:50+100@0 a1:0+50@130 a1:50+100@0', await lay());

    await press(20, 'v1');
    await key('Ctrl+KeyL');
    await press(20, 'v1');
    const alone = await sel();
    await press(20, 'a1', 'Shift');
    await key('Ctrl+KeyL');
    await press(300, 'v2');
    await press(20, 'v1');
    check('Ctrl+L unlinks picture and sound, and links them again', alone === 'v1:0' && await sel() === 'v1:0 a1:0', `${alone} / ${await sel()}`);

    const tracks = await q('return K.store.seq.tracks.length;');
    await click(...(await q("const b = [...document.querySelectorAll('.timeline-toolbar .btn')].find((e) => e.textContent === 'Video track'); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];")));
    check('the Video track button adds a track', await q('return K.store.seq.tracks.length;') === tracks + 1);

    // A numbered image sequence.
    await q(`K.store.load(K.model.newProject(), null); await K.media.restore(); await K.media.importSequence(${JSON.stringify(file('seq/shot.0001.png'))}, 30);
      for (let i = 0; i < 300 && K.media.list()[0]?.status !== 'ready' && K.media.list()[0]?.status !== 'error'; i++) await sleep(100);`);
    const seqInfo = await q("const m = K.media.list()[0]; Q.ids[m.ref.name] = m.ref.id; Q.names[m.ref.id] = m.ref.name; return [m.status, m.error ?? '', m.ref.duration, m.ref.width, m.ref.fps];");
    check('an image sequence becomes one two-second clip', seqInfo[0] === 'ready' && Math.abs(seqInfo[2] - 2) < 0.05 && seqInfo[3] === 1280 && seqInfo[4] === 30, seqInfo);
    await q("K.bin = null; const m = K.media.list()[0]; K.store.edit((s) => { K.model.placeMedia(s, { media: m.ref, frame: 0, videoTrack: 0, audioTrack: 0 }); });");
    const sq = [await q('return await Q.code(0);'), await q('return await Q.code(10);'), await q('return await Q.code(59);')];
    check('the sequence sets the frame size and shows its frames in order', same(sq, [0, 10, 59]) && same(await q('return [K.store.seq.width, K.store.seq.height, K.store.seq.fps];'), [1280, 720, 30]), sq);

    // Project settings: a new frame rate keeps clips at the same time.
    await q("K.run('app.projectSettings'); await sleep(200); const sel = document.querySelector('dialog[open] select'); sel.value = '60'; sel.dispatchEvent(new Event('change'));");
    await click(...(await q("const b = [...document.querySelectorAll('dialog[open] footer button')].find((e) => e.textContent === 'Apply'); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];")));
    const rate = await q("const c = K.store.seq.clips[0]; return [K.store.seq.fps, c.start, c.len];");
    check('changing the frame rate keeps the clip two seconds long', same(rate, [60, 0, 120]), rate);
    const at60 = [await q('return await Q.code(0);'), await q('return await Q.code(21);'), await q('return await Q.code(119);')];
    check('at 60 fps each source frame is shown twice', same(at60, [0, 10, 59]), at60);

    // Both languages name every command, and the theme switches.
    const named = async (lang) => q(`const cur = JSON.parse(localStorage.getItem('kesit.settings'));
      const sel = () => [...document.querySelectorAll('dialog[open] select')].find((x) => [...x.options].some((o) => o.value === 'tr'));
      K.run('app.settings'); await sleep(200);
      if (sel().value !== '${lang}') { sel().value = '${lang}'; sel().dispatchEvent(new Event('change')); await sleep(300); }
      const names = [...document.querySelectorAll('dialog[open] .key-name')].map((e) => e.textContent);
      const all = [...document.querySelectorAll('button, h2, h3, h4, label > span, summary span')].map((e) => e.textContent.trim());
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      return { count: names.length, raw: [...names, ...all].filter((x) => /^[a-z]+\.[A-Za-z.]+$/.test(x)), razor: names.find((x) => x === 'Jilet' || x === 'Razor') };`);
    const tr = await named('tr');
    const en = await named('en');
    check('every command has a Turkish and an English name', tr.count === en.count && tr.count > 60 && !tr.raw.length && !en.raw.length && tr.razor === 'Jilet' && en.razor === 'Razor', `${tr.count} ${en.count} ${JSON.stringify(tr.raw)} ${JSON.stringify(en.raw)}`);
  },

  /** Dialogs, prompts, shortcut settings and the inspector, with real clicks and keys. */
  async panels() {
    await reset(['num1080.mp4']);
    await q("Q.put('v1', 'num1080.mp4', 0, 200, { link: 'A' }); Q.put('a1', 'num1080.mp4', 0, 200, { link: 'A' }); K.player.seek(0);");
    const dialogs = () => q("return [...document.querySelectorAll('dialog[open]')].map((d) => d.querySelector('h2').textContent);");
    const buttons = () => q("return [...document.querySelectorAll('dialog[open] footer button')].map((b) => b.textContent);");
    const clickEl = async (selector, text) => {
      const p = await q(`const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => ${text ? `e.textContent.trim() === ${JSON.stringify(text)}` : 'true'});
        if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
      if (!p) throw new Error(`nothing to click: ${selector} ${text ?? ''}`);
      await click(...p);
    };

    for (let i = 0; i < 3; i++) await key('Ctrl+KeyM');
    check('Ctrl+M three times opens one export dialog', same(await dialogs(), ['Make a video']), await dialogs());
    await key('Escape');
    check('Esc closes it', (await dialogs()).length === 0);
    for (let i = 0; i < 3; i++) await key('Ctrl+Comma');
    check('Ctrl+, three times opens one settings dialog', same(await dialogs(), ['Settings']), await dialogs());

    // Rebinding: ask for two keys in a row, only the second one waits; a key in use asks before it moves.
    await clickEl('[data-command="tool.slip"]');
    await clickEl('[data-command="tool.razor"]');
    const waiting = await q("return [...document.querySelectorAll('.key-row .btn.active')].length;");
    await key('KeyG');
    const bound = await q("return JSON.parse(localStorage.getItem('kesit.settings')).keys;");
    check('only one shortcut waits for a key, and it takes the key pressed', waiting === 1 && same(bound, { 'tool.razor': 'KeyG' }), `${waiting} waiting, ${JSON.stringify(bound)}`);
    await clickEl('[data-command="tool.slip"]');
    await key('KeyV');
    check('a key that is in use asks before moving', same(await dialogs(), ['Settings', 'Shortcut in use']), await dialogs());
    await clickEl('dialog[open] footer button', 'Move');
    const moved = await q("return JSON.parse(localStorage.getItem('kesit.settings')).keys;");
    check('moving it frees the other command', moved['tool.slip'] === 'KeyV' && moved['tool.select'] === '', JSON.stringify(moved));
    await clickEl('[data-command="tool.slip"]');
    await key('Escape');
    check('Esc while a shortcut waits cancels the change and keeps the dialog', same(await dialogs(), ['Settings']) && (await q("return JSON.parse(localStorage.getItem('kesit.settings')).keys;"))['tool.slip'] === 'KeyV');
    await clickEl('dialog[open] footer button', 'Reset all shortcuts');
    check('Reset all puts every key back', same(await q("return JSON.parse(localStorage.getItem('kesit.settings')).keys;"), {}));
    await clickEl('dialog[open] footer button', 'Done');
    await q("for (let i = 0; i < 3; i++) K.run('app.about'); await sleep(400);");
    check('About three times opens one dialog', (await dialogs()).length === 1 && (await dialogs())[0] === 'About', await dialogs());
    const about = await q("return document.querySelector('dialog[open] h3').textContent;");
    check('About shows the version', /^Kesit \d+\.\d+\.\d+$/.test(about), about);
    await key('Escape');
    for (let i = 0; i < 3; i++) await clickEl('.topbar .btn', 'Menu');
    check('the menu opens once', await q("return document.querySelectorAll('.menu').length;") <= 1);
    await key('Escape');

    // Unsaved changes.
    for (let i = 0; i < 3; i++) await key('Ctrl+KeyN');
    check('New project with unsaved changes asks once, with Save, Don\'t save and Cancel', same(await dialogs(), ['Unsaved changes']) && same(await buttons(), ['Cancel', "Don't save", 'Save']), `${await dialogs()} ${await buttons()}`);
    await clickEl('dialog[open] footer button', 'Cancel');
    check('Cancel keeps the project', await lay() === 'v1:0+200@0 a1:0+200@0');
    await key('Ctrl+KeyN');
    await key('Escape');
    check('Esc keeps the project too', await lay() === 'v1:0+200@0 a1:0+200@0' && (await dialogs()).length === 0);
    await key('Ctrl+KeyN');
    await clickEl('dialog[open] footer button', "Don't save");
    await sleep(300);
    check('Don\'t save starts a new project', await lay() === '' && !(await q('return K.store.dirty;')));

    // Commands on clips.
    await reset(['num1080.mp4']);
    await q("Q.put('v1', 'num1080.mp4', 0, 200, { link: 'A' }); Q.put('a1', 'num1080.mp4', 0, 200, { link: 'A' }); Q.put('v1', 'num1080.mp4', 200, 100, { offset: 200 }); K.player.seek(60);");
    await key('Ctrl+KeyT');
    const title = await q("const c = K.store.seq.clips.find((x) => x.title); return c && [c.track, c.start, c.len, K.store.selection.has(c.id)];");
    check('Ctrl+T adds a five-second title above the footage and selects it', same(title, ['v2', 60, 150, true]), title);
    await press(190, 'v1');
    await q('K.player.seek(195);');
    await key('Ctrl+KeyD');
    const tr = await q("const c = K.store.seq.clips.find((x) => x.track === 'v1' && x.start === 200); return c.transIn;");
    check('Ctrl+D puts a one-second cross dissolve on the nearest cut', same(tr, { kind: 'dissolve', len: 30 }), tr);
    await q('K.store.select([]); K.player.seek(100);');
    await key('Ctrl+Shift+KeyF');
    const fr = await q("return Q.clips().filter((c) => c.t !== 'v2').map((c) => c.t + ':' + c.s + '+' + c.l + (K.model.clipById(K.store.seq, c.id).freeze ? '*' : '')).join(' ');");
    check('Ctrl+Shift+F holds the picture from the playhead on and leaves the sound playing', fr === 'v1:0+100 v1:100+100* v1:200+100 a1:0+200', fr);
    const held = [await q('return await Q.code(100);'), await q('return await Q.code(150);'), await q('return await Q.code(99);')];
    check('the held frame is the one under the playhead', same(held, [100, 100, 99]), held);

    // Inspector with real typing.
    await press(50, 'v1');
    const field = async (k) => q(`const el = document.querySelector('.inspector [data-k="${k}"]'); el.closest('details').open = true; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    const before = await q('return K.store.undoStack.length;');
    await click(...(await field('scale')), '', 3);
    await app.type('50');
    const liveScale = await q("return K.store.seq.clips.find((c) => c.track === 'v1' && c.start === 0).scale;");
    await key('Enter');
    const after = await q("return [K.store.seq.clips.find((c) => c.track === 'v1' && c.start === 0).scale, K.store.undoStack.length];");
    check('typing a scale shows it at once and makes one undo step', liveScale === 50 && after[0] === 50 && after[1] === before + 1, `${liveScale} ${after} from ${before}`);
    await key('Escape');
    await key('Ctrl+KeyZ');
    check('Ctrl+Z after leaving the field undoes it', await q("return K.store.seq.clips.find((c) => c.track === 'v1' && c.start === 0).scale;") === 100);

    // Keyframes: two keys on opacity, hold between them.
    await q('K.player.seek(10);');
    await clickEl('.inspector .with-extra:has([data-k="opacity"]) .key-btn');
    await q('K.player.seek(40);');
    await click(...(await field('opacity')), '', 3);
    await app.type('0');
    await key('Enter');
    await key('Escape');
    const keys = await q("return K.store.seq.clips.find((c) => c.track === 'v1' && c.start === 0).keys.opacity.map((k) => [k.f, k.v, k.ease]);");
    check('the diamond adds a key, and a new value at another frame adds a second one', same(keys, [[10, 100, 'linear'], [40, 0, 'linear']]), keys);
    const mid = await q("const c = K.store.seq.clips.find((c) => c.track === 'v1' && c.start === 0); return K.model.valueAt(c, 'opacity', 25);");
    await q('K.player.seek(10);');
    await q("const sel = [...document.querySelectorAll('.inspector select')].find((s) => [...s.options].some((o) => o.value === 'hold')); sel.closest('details').open = true; sel.value = 'hold'; sel.dispatchEvent(new Event('change'));");
    const holdMid = await q("const c = K.store.seq.clips.find((c) => c.track === 'v1' && c.start === 0); return [K.model.valueAt(c, 'opacity', 39), K.model.valueAt(c, 'opacity', 40)];");
    check('linear moves evenly between keys; hold keeps the value until the next key', mid === 50 && same(holdMid, [100, 0]), `${mid} ${holdMid}`);
    await key('Alt+ArrowRight');
    const k1 = await frame();
    await key('Alt+ArrowLeft');
    check('Alt+Right and Alt+Left jump between keyframes', k1 === 40 && await frame() === 10, `${k1} ${await frame()}`);

    // Fade handle and track buttons, by mouse.
    await q('Q.zoom(4);');
    const a1 = await at(0, 'a1');
    await drag([[a1[0] + 1, a1[1] - 27 + 3 + 6], [a1[0] + 1 + 80, a1[1] - 27 + 3 + 6]]);
    check('dragging the dot at the top corner of a sound clip sets its fade in', await q("return K.store.seq.clips.find((c) => c.track === 'a1').fadeIn;") === 20, await q("return K.store.seq.clips.find((c) => c.track === 'a1').fadeIn;"));
    await clickEl('.track-header .btn', 'A1');
    await clickEl('.track-header .btn', 'V1');
    check('the track buttons mute a sound track and hide a video track', same(await q("return K.store.seq.tracks.filter((t) => t.muted).map((t) => t.id);"), ['v1', 'a1']));
    const hidden = await q('return await Q.pixel(20, 0.5, 0.5);');
    check('a hidden track is not drawn', hidden[0] < 5 && hidden[1] < 5 && hidden[2] < 5, hidden);
  },

  /** Live playback: speed, sound while shuttling, how many pictures a second reach the screen. */
  async play() {
    await reset(['num1080.mp4', 'uhd60.mp4']);
    await q("Q.put('v1', 'num1080.mp4', 0, 360, { link: 'A' }); Q.put('a1', 'num1080.mp4', 0, 360, { link: 'A' }); K.player.seek(0);");
    // Whatever the player sends to the speakers is also recorded.
    await q(`
      if (!window.__tap) {
        const connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function (dest, ...rest) {
          const tap = window.__tap;
          if (tap && tap.on && this.context instanceof AudioContext && dest === this.context.destination) {
            if (!tap.node || tap.ctx !== this.context) { tap.ctx = this.context; tap.node = this.context.createMediaStreamDestination(); }
            connect.call(this, tap.node);
          }
          return connect.call(this, dest, ...rest);
        };
        window.__tap = { ctx: null, node: null, on: true };
      }
      window.__tap.on = true;
      Q.record = async (ms) => {
        const rec = new MediaRecorder(window.__tap.node.stream);
        const parts = [];
        rec.ondataavailable = (e) => parts.push(e.data);
        rec.start();
        await sleep(ms);
        await new Promise((r) => { rec.onstop = r; rec.stop(); });
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(bin);
      };
      /** Plays for a while and counts playhead frames passed and different pictures shown. */
      Q.watch = async (ms) => {
        const seen = new Set();
        const f0 = K.player.frame, t0 = performance.now();
        while (performance.now() - t0 < ms) {
          for (const r of K.player.readers.values()) if (r.cur) seen.add(r.cur.timestamp);
          await new Promise((r) => requestAnimationFrame(r));
        }
        return { frames: Math.abs(K.player.frame - f0), shown: seen.size, seconds: (performance.now() - t0) / 1000 };
      };`);
    const heard = async (name, keysDown, from, ms, beepHz = 1000) => {
      await q(`K.player.pause(); K.player.seek(${from});`);
      for (const k of keysDown) await key(k);
      await sleep(400);
      const [b64, w] = await Promise.all([q(`return await Q.record(${ms});`), q(`return await Q.watch(${ms});`)]);
      const nodes = await q('return K.player.audioNodes.size;');
      await key('KeyK');
      const path = `${OUT}/live-${name}.webm`;
      writeFileSync(path, Buffer.from(b64, 'base64'));
      const a = audioOf(path);
      const beeps = onsets(a, beepHz, 0.08);
      const gaps = beeps.slice(1).map((t, i) => Math.round((t - beeps[i]) * 100) / 100);
      return { w, nodes, gaps, pitch: peak(a, 0.5, ms / 1000 - 0.3, 100, 1000, 5), fps: w.frames / w.seconds, shownFps: w.shown / w.seconds };
    };
    await key('Space'); await sleep(600); await key('Space');
    const one = await heard('1x', ['Space'], 0, 3300);
    check('playback runs in real time and shows every frame', Math.abs(one.fps - 30) < 2 && one.shownFps > 27, `${one.fps.toFixed(1)} fps, ${one.shownFps.toFixed(1)} pictures/s`);
    check('playback sound: beeps one second apart at 220 Hz', one.gaps.length >= 2 && one.gaps.every((g) => Math.abs(g - 1) < 0.04) && Math.abs(one.pitch - 220) <= 5, `${one.gaps} ${one.pitch} Hz`);
    const two = await heard('2x', ['KeyL', 'KeyL'], 0, 3300, 2000);
    check('L twice plays at double speed with sound', Math.abs(two.fps - 60) < 4 && two.gaps.length >= 4 && two.gaps.every((g) => Math.abs(g - 0.5) < 0.04) && Math.abs(two.pitch - 440) <= 10, `${two.fps.toFixed(1)} fps, ${two.gaps}, ${two.pitch} Hz`);
    const back = await heard('reverse', ['KeyJ'], 330, 3300);
    check('J plays backward in real time with sound', Math.abs(back.fps - 30) < 2 && back.gaps.length >= 2 && back.gaps.every((g) => Math.abs(g - 1) < 0.04) && Math.abs(back.pitch - 220) <= 5, `${back.fps.toFixed(1)} fps, ${back.gaps}, ${back.pitch} Hz`);
    check('backward playback shows at least 12 pictures a second on a long-GOP 1080p file', back.shownFps >= 12, `${back.shownFps.toFixed(1)} pictures/s`);
    await q('K.player.pause(); K.player.seek(300);');
    await key('KeyJ');
    await sleep(1000);
    // One slow decode pass puts the picture a second off for a moment, so five readings are taken and three must agree.
    const live = [];
    for (let i = 0; i < 5; i++) {
      await sleep(200);
      live.push(await q(`K.player.tick(); const c = K.player.canvas, o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
        const g = o.getContext('2d'); g.drawImage(c, 0, 0);
        const px = (i) => g.getImageData(Math.floor(((i + 0.5) / 20) * o.width), Math.floor(o.height / 54), 1, 1).data[0];
        let n = 0; for (let i = 0; i < 16; i++) if (px(i) > 128) n |= 1 << i;
        return [px(16) > 128 && px(17) < 128 ? n : -1, K.player.frame];`));
    }
    await key('KeyK');
    check('the picture shown while playing backward is the one under the playhead', live.filter((l) => l[0] >= 0 && Math.abs(l[0] - l[1]) <= 12).length >= 3, live.map((l) => `${l[0]} at ${l[1]}`).join(', '));

    await q("K.store.edit((s) => { s.clips = []; }); Q.put('v1', 'uhd60.mp4', 0, 180, { link: 'B' }); Q.put('a1', 'uhd60.mp4', 0, 180, { link: 'B' });");
    const uhd = await heard('uhd', ['Space'], 0, 2500);
    check('4K 60 fps footage plays in real time', Math.abs(uhd.fps - 30) < 2 && uhd.shownFps > 27, `${uhd.fps.toFixed(1)} fps, ${uhd.shownFps.toFixed(1)} pictures/s`);
    const uhdBack = await heard('uhd-reverse', ['KeyJ'], 170, 2500);
    await q('window.__tap.on = false;');
    check('4K 60 fps long-GOP footage plays backward, with a few pictures a second', Math.abs(uhdBack.fps - 30) < 2 && uhdBack.shownFps >= 2, `${uhdBack.fps.toFixed(1)} fps, ${uhdBack.shownFps.toFixed(1)} pictures/s`);
  },

  /** Hard media: frame rates, timestamps, sizes, formats. */
  async media() {
    const names = ['num1080.mp4', 'uhd60.mp4', 'vfr.mp4', 'offset.mkv', 'offset.ts', 'tone441.wav', 'mono.wav', 'mono441.mp3', 'long.mp4', 'portrait.mp4', 'alpha.png', 'prores.mov'];
    const status = await reset(names);
    const by = Object.fromEntries(status.map((m) => [m.name, m]));
    check('every test file opens', status.every((m) => m.status === 'ready'), status.filter((m) => m.status !== 'ready').map((m) => `${m.name}: ${m.error}`).join('; '));
    const meta = (n) => `${by[n].duration.toFixed(2)}s ${by[n].width}x${by[n].height} ${by[n].fps}`;
    check('4K 60 fps is read as such', meta('uhd60.mp4') === '6.00s 3840x2160 60', meta('uhd60.mp4'));
    check('a file that starts at 7 s is as long as its content', Math.abs(by['offset.mkv'].duration - 6) < 0.1 && Math.abs(by['offset.ts'].duration - 6) < 0.1, `${meta('offset.mkv')} / ${meta('offset.ts')}`);
    check('a turned phone video is portrait', by['portrait.mp4'].width === 1080 && by['portrait.mp4'].height === 1920, meta('portrait.mp4'));
    check('the 11-minute file is 660 s', Math.abs(by['long.mp4'].duration - 660) < 0.05, meta('long.mp4'));
    const codes = async (name, fps, frames, w = 1920, h = 1080) => q(`
      K.store.edit((s) => { s.clips = []; s.fps = ${fps}; s.width = ${w}; s.height = ${h}; });
      const len = K.model.mediaFrames(K.media.get(Q.ids['${name}']).ref, ${fps});
      Q.put('v1', '${name}', 0, len);
      const out = [];
      for (const f of ${JSON.stringify(frames)}) out.push(await Q.code(f < 0 ? len + f : f));
      return out;`);
    check('1080p30: frames 0, 1, 37 and the last are exact', same(await codes('num1080.mp4', 30, [0, 1, 37, -1]), [0, 1, 37, 359]));
    check('4K60 in a 60 fps sequence: exact frames', same(await codes('uhd60.mp4', 60, [0, 1, 119, -1], 3840, 2160), [0, 1, 119, 359]));
    check('4K60 in a 30 fps sequence: every second frame', same(await codes('uhd60.mp4', 30, [0, 1, 59, -1]), [0, 2, 118, 358]));
    const vfr = await codes('vfr.mp4', 60, [0, 2, 3, 299, 300, 301, -1], 1280, 720);
    check('variable frame rate: each moment shows the frame the file has for it', same(vfr, [0, 0, 3, 297, 300, 301, 599]), vfr);
    const off = await codes('offset.mkv', 30, [0, 1, 100, -1]);
    check('a file that starts at 7 s shows its first frame on frame 0 (MKV)', same(off.slice(0, 3), [0, 1, 100]) && off[3] >= 179, off);
    const ts = await codes('offset.ts', 30, [0, 1, 100, -1]);
    check('a file that starts late shows its first frame on frame 0 (TS)', same(ts.slice(0, 3), [0, 1, 100]) && ts[3] >= 179, ts);
    check('ProRes is converted and frame exact', same(await codes('prores.mov', 30, [0, 60, -1]), [0, 60, 119]));
    check('the long file seeks exactly at 5 and 11 minutes', same(await codes('long.mp4', 30, [9000, 19799], 640, 360), [9000, 19799]));
    check('30 fps footage in a 24 fps sequence drops the right frames', same(await codes('num1080.mp4', 24, [0, 3, 4, 24]), [0, 3, 5, 30]));

    // Sound that is not 48 kHz stereo, and a late-starting file, exported together.
    await q(`K.store.edit((s) => { s.clips = []; s.fps = 30; s.width = 1280; s.height = 720; });
      Q.put('v1', 'offset.mkv', 0, 90, { link: 'A' }); Q.put('a1', 'offset.mkv', 0, 90, { link: 'A' });
      Q.put('a1', 'tone441.wav', 90, 60); Q.put('a1', 'mono.wav', 150, 60); Q.put('a1', 'mono441.mp3', 210, 60);`);
    const r = await exportTo('sound');
    const a = audioOf(r.path);
    const beeps = onsets(a);
    const want = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const worst = Math.max(...want.map((t, i) => Math.abs((beeps[i] ?? 99) - t)));
    check('44.1 kHz, mono and MP3 sound and the late-starting file all stay in sync', beeps.length === 9 && worst < 1 / 30, `${beeps} worst ${(worst * 1000).toFixed(1)} ms`);
    const pitches = [0.3, 3.3, 5.3, 7.3].map((t) => peak(a, t, t + 0.6, 180, 260, 1));
    check('no pitch change from resampling', pitches.every((f) => Math.abs(f - 220) <= 2), pitches);
    const codesOut = codesOf(r.path).slice(0, 90).map((c) => c.n);
    check('the late-starting file exports its own first 90 frames', runs(codesOut) === '0-89', runs(codesOut));
  },
});

/** Sets a select in the inspector the way choosing an entry does. */
const choose = (option, value) => q(`const sel = [...document.querySelectorAll('.inspector select')].find((s) => [...s.options].some((o) => o.value === ${JSON.stringify(option)}));
  sel.closest('details').open = true; sel.value = ${JSON.stringify(value)}; sel.dispatchEvent(new Event('change')); await sleep(60);`);
const fieldAt = (k) => q(`const el = document.querySelector('.inspector [data-k="${k}"]'); const box = el.closest('details'); if (box) box.open = true; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
async function typeIn(k, text) {
  await click(...(await fieldAt(k)), '', 3);
  await app.type(text);
  await key('Enter');
  await key('Escape');
}
const prop = (track, start, name) => q(`return K.store.seq.clips.find((c) => c.track === '${track}' && c.start === ${start}).${name};`);

async function clickOn(selector, text) {
  const p = await q(`const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => ${text ? `e.textContent.trim() === ${JSON.stringify(text)}` : 'true'});
    if (!el) return null; el.closest('details')?.setAttribute('open', ''); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  if (!p) throw new Error(`nothing to click: ${selector} ${text ?? ''}`);
  await click(...p);
  await sleep(80);
}
const CHECK_MEDIA = `${MEDIA}/../check`;

Object.assign(scenarios, {
  /** Blend modes, keying, masks and adjustment layers, set through the inspector and read back from the picture. */
  async effects() {
    await reset(['num1080.mp4', 'alpha.png']);
    await q("Q.put('v1', 'num1080.mp4', 0, 200); Q.put('v2', 'num1080.mp4', 0, 200, { offset: 300 }); K.player.seek(20);");
    const below = await q("K.store.edit((s) => { s.tracks[1].muted = true; }); const p = await Q.pixel(20, 0.5, 0.5); K.store.undo(); return p;");
    const above = await q('return await Q.pixel(20, 0.5, 0.5);');
    await press(50, 'v2');
    await choose('multiply', 'multiply');
    const multiplied = await q('return await Q.pixel(20, 0.5, 0.5);');
    const want = below.slice(0, 3).map((v, i) => Math.round((v * above[i]) / 255));
    check('choosing Multiply in the inspector multiplies the clip with the track below', await prop('v2', 0, 'blend') === 'multiply' && multiplied.slice(0, 3).every((v, i) => Math.abs(v - want[i]) <= 6), `${multiplied} want ${want} (below ${below}, above ${above})`);
    await key('Ctrl+KeyZ');
    const back = await q('return await Q.pixel(20, 0.5, 0.5);');
    check('Ctrl+Z puts the blend mode back', await prop('v2', 0, 'blend') === 'normal' && same(back, above), back);

    // Green screen: the clips made by check.mjs, a red picture under a green one.
    await q(`return await Q.reset(${JSON.stringify({ 'red.mp4': `${CHECK_MEDIA}/red.mp4`, 'green.mp4': `${CHECK_MEDIA}/green.mp4` })}, { width: 1280, height: 720 });`);
    await q("Q.put('v1', 'red.mp4', 0, 60); Q.put('v2', 'green.mp4', 0, 60); K.player.seek(20);");
    await press(30, 'v2');
    const plain = await q('return await Q.pixel(20, 0.5, 0.9);');
    await clickOn('.inspector [data-k="key"]');
    const cut = [await q('return await Q.pixel(20, 0.5, 0.9);'), await q('return await Q.pixel(20, 0.5, 0.5);')];
    check('ticking the green screen box removes green and keeps the rest', await prop('v2', 0, 'key') && plain[1] > 150 && cut[0][0] > 240 && cut[0][1] < 40 && cut[1].slice(0, 3).every((v) => v > 240), `${plain} -> ${cut.join(' / ')}`);
    // The default key colour is pure green, the screen is a darker green: the box with a cast needs more tolerance.
    const castBefore = await q('return await Q.pixel(20, 0.156, 0.278);');
    await typeIn('keyTolerance', '60');
    const castAfter = await q('return await Q.pixel(20, 0.156, 0.278);');
    check('typing a higher tolerance keys more of the picture', await prop('v2', 0, 'keyTolerance') === 60 && castBefore[1] > 150 && castAfter[0] > 240 && castAfter[1] < 40, `${castBefore} -> ${castAfter}`);
    await key('Ctrl+KeyZ');
    await key('Ctrl+KeyZ');
    check('two undos turn the key off again', !(await prop('v2', 0, 'key')));

    // Mask: an ellipse, made narrower by typing, then inverted with a click.
    await choose('ellipse', 'ellipse');
    const oval = [await q('return await Q.pixel(20, 0.5, 0.5);'), await q('return await Q.pixel(20, 0.27, 0.27);'), await q('return await Q.pixel(20, 0.3, 0.5);')];
    await typeIn('maskW', '20');
    const narrow = await q('return await Q.pixel(20, 0.3, 0.5);');
    await clickOn('.inspector [data-k="maskInvert"]');
    const hole = [await q('return await Q.pixel(20, 0.5, 0.5);'), await q('return await Q.pixel(20, 0.3, 0.5);')];
    const isRed = (p) => p[0] > 240 && p[1] < 40;
    check('an ellipse mask shows the clip inside it and the track below around it', await prop('v2', 0, 'mask') === 'ellipse' && !isRed(oval[0]) && isRed(oval[1]) && !isRed(oval[2]), oval.join(' / '));
    check('typing a width narrows the mask; Invert turns it inside out', await prop('v2', 0, 'maskW') === 20 && isRed(narrow) && isRed(hole[0]) && !isRed(hole[1]), `${narrow} / ${hole.join(' / ')}`);

    // Adjustment layer: the toolbar button puts one above the footage; its saturation greys both tracks.
    await key('Ctrl+KeyZ'); await key('Ctrl+KeyZ'); await key('Ctrl+KeyZ');
    await q('K.store.select([]); K.player.seek(30);');
    await clickOn('.timeline .btn', 'Adjustment layer');
    const layer = await q("const c = K.store.seq.clips.find((x) => x.adjust); return c && [c.track, c.start, c.len, K.store.selection.has(c.id), K.store.seq.tracks.filter((t) => t.kind === 'video').length];");
    await typeIn('saturation', '0');
    const grey = [await q('return await Q.pixel(40, 0.5, 0.9);'), await q('return await Q.pixel(20, 0.5, 0.9);')];
    check('the Adjustment layer button adds a selected five-second layer on a new track above', (layer && layer[1] === 30 && layer[2] === 150 && layer[3] && layer[4] === 3), layer);
    check('its saturation greys the tracks below while it lasts, and not after', Math.abs(grey[0][0] - grey[0][1]) < 6 && Math.abs(grey[0][1] - grey[0][2]) < 6 && grey[1][1] > grey[1][0] + 100, grey.join(' / '));
    check('an adjustment layer has no position, speed or green screen fields', await q("return ['scale', 'x', 'speed', 'key'].every((k) => !document.querySelector('.inspector [data-k=\"' + k + '\"]')) && !!document.querySelector('.inspector [data-k=\"opacity\"]');"));
  },
});

Object.assign(scenarios, {
  /** Colour grading with typing, dragging on the wheels and the curve, and the scopes. */
  async grading() {
    await q(`return await Q.reset(${JSON.stringify({ 'red.mp4': `${CHECK_MEDIA}/red.mp4`, 'ramp.mp4': `${CHECK_MEDIA}/ramp.mp4` })}, { width: 1280, height: 720 });`);
    await q("Q.put('v1', 'ramp.mp4', 0, 60, { offset: 60, freeze: true }); Q.put('v1', 'red.mp4', 60, 60); K.player.seek(20);");
    const px = (f = 20, x = 0.5, y = 0.5) => q(`return await Q.pixel(${f}, ${x}, ${y});`);
    const grey = (await px())[0];
    await press(30, 'v1');
    await typeIn('shadows', '100');
    const l = grey / 255;
    const lifted = Math.round(255 * (l + 0.5 * 4 * (1 - l) ** 2 * l));
    check('typing Shadows 100 lifts a mid grey by its formula', Math.abs((await px())[0] - lifted) <= 3 && await prop('v1', 0, 'shadows') === 100, `${grey} -> ${(await px())[0]} want ${lifted}`);
    await key('Ctrl+KeyZ');

    // Colour wheel: drag the dot from the middle to the right edge (red), then double-click to put it back.
    const mid = await fieldAt('gain');
    await drag([mid, [mid[0] + 40, mid[1]]]);
    const tinted = await px();
    const wheel = [await prop('v1', 0, 'gainHue'), await prop('v1', 0, 'gainAmount')];
    check('dragging the Gain wheel to the right tints the picture red', wheel[1] === 100 && (wheel[0] <= 2 || wheel[0] >= 358) && tinted[0] > tinted[1] + 25 && Math.abs(tinted[1] - tinted[2]) <= 2, `hue ${wheel[0]}, amount ${wheel[1]}, pixel ${tinted}`);
    await click(...mid, '', 2);
    check('a double click on the wheel takes the tint out', await prop('v1', 0, 'gainAmount') === 0 && Math.abs((await px())[0] - (await px())[1]) <= 1, await px());
    await typeIn('gainLevel', '50');
    check('the level under the wheel brightens by half a stop of gain', Math.abs((await px())[0] - Math.round(grey * 1.25)) <= 3, `${(await px())[0]} want ${Math.round(grey * 1.25)}`);
    await q("K.store.edit((s) => { s.clips[0].gainLevel = 0; });");

    // Curve: pull the middle of the line up.
    await choose('r', 'm');
    const box = await q(`const el = document.querySelector('.inspector [data-k="curve"]'); el.closest('details').open = true; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height];`);
    const spot = (x, y) => [box[0] + x * box[2], box[1] + (1 - y) * box[3]];
    await drag([spot(0.5, 0.5), spot(0.5, 0.8)]);
    const curve = await prop('v1', 0, 'curves');
    const bent = await q(`return K.model.curveValue(${JSON.stringify(curve?.m ?? [])}, ${l});`);
    check('dragging the curve adds a point and bends the line', curve?.m.length === 3 && Math.abs(curve.m[1][0] - 0.5) < 0.03 && Math.abs(curve.m[1][1] - 0.8) < 0.03 && Math.abs((await px())[0] - Math.round(bent * 255)) <= 3, `${JSON.stringify(curve?.m)} pixel ${(await px())[0]} want ${Math.round(bent * 255)}`);
    const steps = await q('return K.store.undoStack.length;');
    await click(...spot(0.5, 0.8), '', 2);
    check('a double click on the point removes it', (await prop('v1', 0, 'curves')).m.length === 2, JSON.stringify(await prop('v1', 0, 'curves')));
    await q('for (let i = K.store.undoStack.length; i > ' + steps + '; i--) K.store.undo(); await sleep(60);');
    await choose('r', 'r');
    const box2 = await q(`const el = document.querySelector('.inspector [data-k="curve"]'); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height];`);
    await drag([[box2[0] + 0.3 * box2[2], box2[1] + 0.7 * box2[3]], [box2[0] + 0.3 * box2[2], box2[1] + 0.9 * box2[3]]]);
    const both = await prop('v1', 0, 'curves');
    const red = await px();
    check('the red channel has its own curve next to the one for all', both.m.length === 3 && both.r.length === 3 && both.g.length === 2 && red[0] < red[1] - 20, `${JSON.stringify(both.r)} pixel ${red}`);

    // Vignette and paste attributes.
    await typeIn('vigAmount', '-100');
    const corner = await px(20, 0.01, 0.02);
    check('a vignette of -100 blacks out the corner and leaves the middle', corner[0] < 12 && same((await px()).slice(0, 3), red.slice(0, 3)), `${corner} / ${await px()}`);
    await key('Ctrl+KeyC');
    await press(90, 'v1');
    await key('Ctrl+Alt+KeyV');
    const pasted = [await prop('v1', 60, 'vigAmount'), await prop('v1', 60, 'curves')];
    check('Ctrl+Alt+V gives another clip the copied look', pasted[0] === -100 && same(pasted[1], both), JSON.stringify(pasted[0]));
    await key('Ctrl+KeyZ');

    // Selective colour on the red clip.
    await clickOn('.inspector [data-k="pick"]');
    await typeIn('pickSat', '0');
    const picked = await px(80);
    check('selective colour set to red with saturation 0 greys the red clip', Math.abs(picked[0] - picked[1]) <= 3 && Math.abs(picked[1] - picked[2]) <= 3 && picked[0] > 50 && picked[0] < 90, picked);
    await key('Ctrl+KeyZ'); await key('Ctrl+KeyZ');

    // Scopes.
    for (let i = 0; i < 3; i++) await clickOn('.transport .btn', 'Scopes');
    const panels = await q("return [document.querySelectorAll('.scopes').length, document.querySelectorAll('.scopes:not([hidden])').length];");
    check('the Scopes button shows and hides one panel', same(panels, [1, 1]), panels);
    await px(80);
    // The brightest value of each channel in a small block of the scope.
    const scope = (x, y, w = 1, h = 1) => q(`K.player.tick(); const d = K.scopes.canvas.getContext('2d').getImageData(${x}, ${y}, ${w}, ${h}).data; const m = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) m[c] = Math.max(m[c], d[i + c]); return m;`);
    const wave = [await scope(128, 89, 1, 6), await scope(128, 20, 1, 40)];
    check('the waveform shows a red picture as one line at its brightness', wave[0][0] > 200 && wave[1][0] < 80, wave.join(' / '));
    await q("const sel = document.querySelector('.scopes select'); sel.value = 'histogram'; sel.dispatchEvent(new Event('change')); await sleep(60);");
    const hist = [await scope(250, 127, 6, 1), await scope(100, 127, 40, 1), await scope(0, 127)];
    check('the histogram puts red at the top end and blue at zero', hist[0][0] > 150 && hist[0][2] < 20 && hist[1].every((v) => v < 20) && hist[2][2] > 150, hist.join(' / '));
    await q("const sel = document.querySelector('.scopes select'); sel.value = 'vector'; sel.dispatchEvent(new Event('change')); await sleep(60);");
    const lit = await q("const d = K.scopes.canvas.getContext('2d').getImageData(0, 0, 256, 128).data; let n = 0, sx = 0, sy = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 120) { n++; sx += (i / 4) % 256; sy += Math.floor(i / 4 / 256); } return [n, sx / n, sy / n];");
    check('the vectorscope puts red up and to the left of the middle', lit[0] > 0 && lit[1] < 128 && lit[2] < 64, lit);
    await clickOn('.transport .btn', 'Scopes');

    await key('Ctrl+Comma');
    const rows = await q("return [...document.querySelectorAll('dialog .key-row .key-name')].map((r) => r.textContent);");
    check('the new commands can be rebound', ['Adjustment layer', 'Paste attributes', 'Scopes'].every((n) => rows.includes(n)), rows.length);
    await key('Escape');
  },
});

Object.assign(scenarios, {
  /** Timeline markers with Premiere's keys. */
  async markers() {
    await reset(['num1080.mp4']);
    await q("Q.put('v1', 'num1080.mp4', 100, 100); K.player.seek(30);");
    const marks = () => q('return K.store.seq.markers.map((m) => [m.frame, m.name, m.color]);');
    const dialogs = () => q("return [...document.querySelectorAll('dialog[open]')].map((d) => d.querySelector('h2').textContent);");
    await key('KeyM');
    await q('K.player.seek(90);');
    await key('KeyM');
    await q('K.player.seek(60);');
    await key('KeyM');
    check('M adds a marker at the playhead, kept in order of time', same(await marks(), [[30, '', 'green'], [60, '', 'green'], [90, '', 'green']]), await marks());
    await key('Shift+KeyM');
    const next = await frame();
    await key('Ctrl+Shift+KeyM'); await key('Ctrl+Shift+KeyM');
    check('Shift+M goes to the next marker, Ctrl+Shift+M to the previous one', next === 90 && await frame() === 30, `${next} ${await frame()}`);
    for (let i = 0; i < 3; i++) await key('KeyM');
    check('M on a marker opens that marker once and adds none', same(await dialogs(), ['Marker']) && (await marks()).length === 3, await dialogs());
    // The second and third M went into the name field, as typing does.
    await key('Ctrl+KeyA');
    await app.type('Boss fight');
    await q("const sel = document.querySelector('dialog[open] select'); sel.value = 'red'; sel.dispatchEvent(new Event('change'));");
    await key('Enter');
    check('typing a name and Enter names the marker; the colour is kept', same((await marks())[0], [30, 'Boss fight', 'red']) && (await dialogs()).length === 0, (await marks())[0]);
    await key('Ctrl+KeyZ');
    check('that is one undo step', same((await marks())[0], [30, '', 'green']));
    await key('Ctrl+Shift+KeyZ');

    const m60 = await at(60, 'ruler');
    for (let i = 0; i < 2; i++) await click(m60[0] + 1, m60[1] + 6, '', 2);
    check('a double click on a marker in the ruler opens it once', same(await dialogs(), ['Marker']), await dialogs());
    await clickOn('dialog[open] footer button', 'Delete marker');
    check('Delete marker removes it', same((await marks()).map((m) => m[0]), [30, 90]), await marks());

    // Snapping: a clip dragged to two frames from a marker lands on it.
    await pull([110, 'v1'], [42, 'v1']);
    check('clips snap to markers', await lay() === 'v1:30+100@0', await lay());
    await q('K.player.seek(90);');
    await key('Ctrl+Alt+KeyM');
    check('Ctrl+Alt+M clears the marker under the playhead', same((await marks()).map((m) => m[0]), [30]));
    await key('Ctrl+Shift+Alt+KeyM');
    check('Ctrl+Shift+Alt+M clears them all', (await marks()).length === 0);
    await key('Ctrl+KeyZ');
    const saved = await q('const p = JSON.parse(JSON.stringify(K.store.project)); return p.seq.markers.length;');
    check('markers are part of the project file', saved === 1, saved);
    await clickOn('.timeline .btn', 'Add marker');
    check('the toolbar button adds a marker too', (await marks()).length === 2, await marks());
  },
});

Object.assign(scenarios, {
  /** Subtitles: the key, typing the text, editing on the timeline, the export choices. */
  async subs() {
    await reset(['num1080.mp4']);
    await q("Q.put('v1', 'num1080.mp4', 0, 300); K.player.seek(30);");
    const subs = () => q("const s = K.store.seq; const tr = s.tracks.find((t) => t.subs); return s.clips.filter((c) => c.track === tr?.id).sort((a, b) => a.start - b.start).map((c) => [c.start, c.len, c.title.text]);");
    await key('Ctrl+Alt+KeyC');
    const focus = await q("return document.activeElement?.dataset.k;");
    await app.type('First line');
    await key('Tab');
    check('Ctrl+Alt+C adds a two-second subtitle at the playhead with the cursor in its text', focus === 'title.text' && same(await subs(), [[30, 60, 'First line']]), `${focus} ${JSON.stringify(await subs())}`);
    const labels = await q("return [...document.querySelectorAll('.track-header .name span')].map((s) => s.textContent);");
    check('the subtitle track sits on top and is named CC', labels[0] === 'CC' && labels.includes('V1') && labels.includes('V2'), labels);
    await q('K.store.select([]); K.player.seek(0);');
    await key('Ctrl+KeyT');
    const titleTrack = await q("const c = K.store.seq.clips.find((x) => x.title && !K.store.seq.tracks.find((t) => t.id === x.track).subs); return K.store.seq.tracks.find((t) => t.id === c.track).subs === true ? 'subs' : c.track;");
    check('a title still goes on a normal track, under the subtitles', titleTrack === 'v2', titleTrack);
    await key('Ctrl+KeyZ');
    const whiteAt = async (f) => q(`const { o, g } = await Q.show(${f}); const d = g.getImageData(0, Math.floor(o.height * 0.8), o.width, Math.floor(o.height * 0.17)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) n++; return n;`);
    const shown = [await whiteAt(50), await whiteAt(100)];
    check('the subtitle shows near the bottom of the picture while it lasts', shown[0] > shown[1] + 200, shown);
    // It is a clip like any other: select it on the CC track, cut it at the playhead, delete the second half.
    const cc = await q("return K.store.seq.tracks.find((t) => t.subs).id;");
    await press(40, cc);
    await q('K.player.seek(60);');
    await key('Ctrl+KeyK');
    await press(75, cc);
    await key('Delete');
    check('a subtitle can be cut and deleted on the timeline', same(await subs(), [[30, 30, 'First line']]), await subs());
    await pull([45, cc], [105, cc]);
    check('and dragged to another time', same((await subs())[0].slice(0, 2), [90, 30]), await subs());
    const srt = await q('return K.subs.exportText();');
    check('the subtitle file text follows the timeline', srt === '1\n00:00:03,000 --> 00:00:04,000\nFirst line\n', JSON.stringify(srt));
    for (let i = 0; i < 3; i++) await key('Ctrl+KeyM');
    const options = await q("const sel = [...document.querySelectorAll('dialog[open] select')].find((s) => [...s.options].some((o) => o.value === 'burn')); return [document.querySelectorAll('dialog[open]').length, sel ? [...sel.options].map((o) => o.textContent) : null];");
    check('the export dialog opens once and offers the three subtitle choices', same(options, [1, ['Burn into the video', 'Write an .srt file next to the video', 'Leave out']]), options);
    await key('Escape');
    await clickOn('.topbar .btn', 'Menu');
    const menu = await q("return [...document.querySelectorAll('.menu-item .menu-label')].map((e) => e.textContent);");
    check('the menu has Import subtitles and Export subtitles', menu.includes('Import subtitles…') && menu.includes('Export subtitles…'), menu);
    await key('Escape');
  },
});

Object.assign(scenarios, {
  /** Equaliser, compressor and ducking set in the inspector by typing and clicking. */
  async sound() {
    await reset(['num1080.mp4', 'mono.wav']);
    await q("Q.put('a1', 'num1080.mp4', 0, 200); Q.put('a2', 'mono.wav', 50, 100); K.player.seek(10);");
    await press(20, 'a1');
    await typeIn('eqLow', '6');
    await typeIn('eqMidFreq', '2500');
    await clickOn('.inspector [data-k="comp"]');
    await typeIn('compThreshold', '-30');
    await choose('a2', 'a2');
    await typeIn('duckAmount', '18');
    const c = await q("const c = K.store.seq.clips.find((x) => x.track === 'a1'); return [c.eqLow, c.eqMidFreq, c.comp, c.compThreshold, c.duckTrack, c.duckAmount];");
    check('typing and clicking in the sound sections writes to the clip', same(c, [6, 2500, true, -30, 'a2', 18]), c);
    const own = await q("const sel = [...document.querySelectorAll('.inspector select')].find((s) => [...s.options].some((o) => o.value === 'a2')); return [...sel.options].map((o) => o.textContent);");
    check('a clip cannot duck under its own track', same(own, ['Nothing', 'A2']), own);
    const steps = await q('return K.store.undoStack.length;');
    for (let i = 0; i < 6; i++) await key('Ctrl+KeyZ');
    const back = await q("const c = K.store.seq.clips.find((x) => x.track === 'a1'); return [c.eqLow, c.eqMidFreq, c.comp, c.compThreshold, c.duckTrack, c.duckAmount];");
    check('each of the six changes is one undo step', same(back, [0, 1000, false, -24, '', 12]), `${back} from ${steps} steps`);
    await press(60, 'a2');
    check('a video-less sound clip shows the same sections', await q("return ['eqLow', 'comp', 'duckAmount'].every((k) => !!document.querySelector('.inspector [data-k=\"' + k + '\"]'));"));
  },
});

Object.assign(scenarios, {
  /** Nesting with the button, opening by double click, editing inside, coming back. */
  async nest() {
    await reset(['num1080.mp4']);
    await q("Q.put('v1', 'num1080.mp4', 0, 100, { link: 'A' }); Q.put('a1', 'num1080.mp4', 0, 100, { link: 'A' }); Q.put('v1', 'num1080.mp4', 100, 100, { offset: 300 }); K.player.seek(150);");
    const state = () => q("return [K.store.openNests.length, Object.keys(K.store.nests).length, K.store.seq.clips.map((c) => c.track + ':' + c.start + '+' + c.len + (c.nest ? 'n' : '')).sort().join(' '), K.player.frame];");
    await key('Ctrl+KeyA');
    await clickOn('.timeline .btn', 'Nest');
    const made = await state();
    check('Nest puts the selected clips into one nested sequence, shown by a linked pair', same(made.slice(0, 3), [0, 1, 'a1:0+200n v1:0+200n']) && await q('return K.store.selection.size;') === 2, made);
    const through = [await q('return await Q.code(50);'), await q('return await Q.code(150);')];
    check('the picture through the nest is the same as before', same(through, [50, 350]), through);
    await q('K.player.seek(150);');
    for (let i = 0; i < 3; i++) await click(...(await at(160, 'v1')), '', 2);
    const inside = await state();
    check('a double click opens the nested sequence once, with the playhead on the same picture', same(inside, [1, 1, 'a1:0+100 v1:0+100 v1:100+100', 150]), inside);
    const bar = await q("return [...document.querySelectorAll('.timeline-toolbar .btn')].some((b) => b.textContent.trim() === 'Back to the sequence above') && document.querySelector('.nest-name')?.textContent;");
    check('the toolbar shows where you are and a way back', bar === 'Nested sequence 1', bar);
    await press(150, 'v1');
    await key('Delete');
    await clickOn('.timeline-toolbar .btn', 'Back to the sequence above');
    const out = await state();
    const after = [await q('return await Q.code(50);'), await q('return (await Q.pixel(150, 0.5, 0.5)).slice(0, 3);')];
    check('Back returns to the sequence above, where the change inside shows', same(out.slice(0, 3), [0, 1, 'a1:0+200n v1:0+200n']) && out[3] === 150 && after[0] === 50 && after[1].every((v) => v < 5), `${JSON.stringify(out)} ${JSON.stringify(after)}`);
    await key('Ctrl+KeyZ');
    check('Ctrl+Z in the sequence above undoes the change made inside', await q('return await Q.code(150);') === 350);
    await press(50, 'v1');
    await typeIn('nest.name', 'Intro');
    check('the nest can be renamed in the inspector', await q("return Object.values(K.store.nests)[0].name;") === 'Intro' && await q("return document.querySelector('.inspector h4').textContent;") === 'Intro');
    await press(50, 'v1');
    await key('Ctrl+KeyC');
    await click(...(await at(50, 'v1')), '', 2);
    await key('Ctrl+KeyV');
    const pasted = await state();
    check('a nested sequence cannot be pasted into itself', same(pasted.slice(0, 3), [1, 1, 'a1:0+100 v1:0+100 v1:100+100']), pasted);
    await clickOn('.inspector .btn', 'Back to the sequence above');
    check('the inspector has a way back too', (await state())[0] === 0);
  },
});

/** Presses a button in the header of a track, found by its tooltip. */
async function header(track, title) {
  const [x, y] = await q(`
    const seq = K.store.seq;
    const rows = [...seq.tracks.filter((t) => t.kind === 'video').reverse(), ...seq.tracks.filter((t) => t.kind === 'audio')];
    const el = document.querySelectorAll('.track-header')[rows.findIndex((t) => t.id === ${JSON.stringify(track)})];
    const r = [...el.querySelectorAll('button')].find((b) => b.title === ${JSON.stringify(title)}).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];`);
  await click(x, y);
}
const lastToast = () => q("return [...document.querySelectorAll('.toast')].pop()?.textContent ?? '';");

Object.assign(scenarios, {
  async tracks() {
    const files = { 'red.mp4': `${CHECK_MEDIA}/red.mp4`, 'blue.mp4': `${CHECK_MEDIA}/blue.mp4` };
    const three = "Q.put('v1', 'red.mp4', 0, 60); Q.put('v1', 'blue.mp4', 60, 60); Q.put('v1', 'red.mp4', 120, 60);";

    await q(`await Q.reset(${JSON.stringify(files)}); ${three} Q.put('a1', 'red.mp4', 0, 120); Q.put('a2', 'red.mp4', 130, 40);`);
    await press(90, 'v1');
    await key('Shift+Delete');
    check('a shot over running music: the gap closes and the music stays whole', await lay() === 'v1:0+60@0 v1:60+60@0 a1:0+120@0 a2:70+40@0', await lay());
    await key('Ctrl+KeyZ');
    check('one undo brings it back', await lay() === 'v1:0+60@0 v1:60+60@0 v1:120+60@0 a1:0+120@0 a2:130+40@0', await lay());

    await q("K.store.edit((s) => { s.clips = s.clips.filter((c) => c.track !== 'a2'); }); Q.put('a1', 'blue.mp4', 125, 30);");
    await press(90, 'v1');
    await key('Shift+Delete');
    check('a gap that cannot close says why and names the track', await lay() === 'v1:0+60@0 v1:120+60@0 a1:0+120@0 a1:125+30@0' && (await lastToast()).includes('A1'), [await lay(), await lastToast()]);
    await press(90, 'v1');
    check('a click on the gap picks it', same(await q('return K.timeline.gap;'), { track: 'v1', a: 60, b: 120 }), await q('return K.timeline.gap;'));
    await header('a1', 'Lock track');
    await press(90, 'v1');
    await key('Delete');
    check('with that track locked, Delete closes the picked gap', await lay() === 'v1:0+60@0 v1:60+60@0 a1:0+120@0 a1:125+30@0', await lay());

    await press(20, 'a1');
    check('a clip on a locked track cannot be picked, and it says so', await q('return Q.sel();') === '' && (await lastToast()).includes('locked'), await lastToast());
    await q('K.player.seek(30);');
    await key('Ctrl+Shift+KeyK');
    check('splitting every track leaves the locked one alone', (await lay()).includes('v1:0+30@0') && (await lay()).includes('a1:0+120@0'), await lay());
    await key('Ctrl+KeyA');
    await key('Delete');
    check('select all and delete leave the locked track alone', await lay() === 'a1:0+120@0 a1:125+30@0', await lay());
    await header('a1', 'Unlock track');
    await press(20, 'a1');
    check('unlocked, it can be picked again', await q('return Q.sel();') === 'a1:0', await q('return Q.sel();'));

    await q(`await Q.reset(${JSON.stringify(files)}); ${three} Q.put('a1', 'red.mp4', 0, 120);`);
    await q("K.store.select([]); K.player.seek(75);");
    await key('KeyQ');
    check('Q trims the shot and closes up without cutting the music', await lay() === 'v1:0+60@0 v1:60+45@15 v1:105+60@0 a1:0+120@0', await lay());

    await q(`await Q.reset(${JSON.stringify(files)}); Q.put('v1', 'red.mp4', 20, 40); Q.put('v2', 'blue.mp4', 20, 20); Q.put('a1', 'red.mp4', 20, 60);`);
    await press(30, 'v1');
    await press(30, 'v2', 'Shift');
    await press(30, 'a1', 'Shift');
    await key('Ctrl+KeyG');
    await q('K.store.select([]);');
    await press(50, 'v1');
    check('a click on one clip of a group picks them all', await q('return Q.sel();') === 'v1:20 v2:20 a1:20', await q('return Q.sel();'));
    await pull([50, 'v1'], [90, 'v1']);
    check('a group moves together', await lay() === 'v1:60+40@0 v2:60+20@0 a1:60+60@0', await lay());
    await q('K.store.select([]);');
    await pull([119, 'a1'], [109, 'a1']);
    check('trimming one clip leaves the others of its group alone', await lay() === 'v1:60+40@0 v2:60+20@0 a1:60+50@0', await lay());
    await key('Ctrl+KeyC');
    await q('K.player.seek(150);');
    await key('Ctrl+KeyV');
    const groups = await q("return [...new Set(K.store.seq.clips.map((c) => c.group))].length;");
    check('a pasted group is a group of its own', groups === 2, groups);
    await press(70, 'v1');
    await key('Ctrl+KeyG');
    await press(70, 'v1');
    check('Ctrl+G again releases the group', await q('return Q.sel();') === 'v1:60', await q('return Q.sel();'));

    await q(`await Q.reset(${JSON.stringify(files)}); Q.put('v1', 'red.mp4', 0, 60); Q.put('v2', 'blue.mp4', 0, 60); Q.put('a1', 'red.mp4', 0, 60); Q.put('a2', 'blue.mp4', 0, 60);`);
    const heights = () => q("return [...document.querySelectorAll('.track-header')].map((e) => e.offsetHeight);");
    await key('Shift+Equal');
    const tall = await heights();
    await key('Shift+Minus');
    await key('Shift+Minus');
    const low = await heights();
    check('Shift with plus and minus changes the height of the tracks', tall.every((n) => n > 54) && low.every((n) => n < 54), [tall, low]);
    await wheel(...(await at(100, 'v1')), -300, 'Ctrl+Shift');
    check('Ctrl+Shift+wheel makes the tracks taller', (await heights())[0] > low[0], await heights());
    const undo = await q('return K.store.canUndo;');
    await header('v2', 'Collapse track');
    check('one track can be collapsed', (await heights())[0] === 20 && (await heights())[1] > 20, await heights());
    await press(30, 'v2');
    check('clips on a collapsed track can still be picked', await q('return Q.sel();') === 'v2:0', await q('return Q.sel();'));
    await press(30, 'v1');
    check('rows under it answer in the right place', await q('return Q.sel();') === 'v1:0', await q('return Q.sel();'));
    await key('Shift+KeyC');
    check('all tracks collapse', same(await heights(), [20, 20, 20, 20]), await heights());
    await pull([30, 'v1'], [130, 'v2']);
    check('a clip moves between collapsed tracks', await lay() === 'v2:0+60@0 v2:100+60@0 a1:0+60@0 a2:0+60@0', await lay());
    await key('Ctrl+KeyZ');
    check('undo takes the move back and keeps the tracks collapsed', await lay() === 'v1:0+60@0 v2:0+60@0 a1:0+60@0 a2:0+60@0' && same(await heights(), [20, 20, 20, 20]), [await lay(), await heights()]);
    await key('Shift+KeyC');
    await key('Shift+Backslash');
    const fit = await q("const b = document.querySelector('.timeline-body'); return [b.scrollHeight, b.clientHeight];");
    check('fit shows every track without scrolling', fit[0] <= fit[1] + 1, fit);
    await q('K.timeline.setTrackHeight(200); document.querySelector(".timeline-body").scrollTop = 10000; await sleep(100);');
    const box = await q("const r = document.querySelector('.timeline-body').getBoundingClientRect(); return [r.left + 176, r.top, K.timeline.pxPerFrame, K.timeline.scrollX];");
    await click(box[0] + 45 * box[2] - box[3], box[1] + 12);
    check('the ruler stays in reach when the tracks are scrolled', await q('return K.player.frame;') === 45, await q('return K.player.frame;'));
    await clickOn('.ruler-corner .btn', 'Shorter tracks');
    check('the buttons over the track names stay in reach too', (await heights())[0] === 160, await heights());
    await clickOn('.ruler-corner .btn', 'Taller tracks');
    const taller = (await heights())[0];
    await clickOn('.ruler-corner .btn', 'Collapse all');
    const closed = await heights();
    await clickOn('.ruler-corner .btn', 'Collapse all');
    await clickOn('.ruler-corner .btn', 'Fit tracks');
    const fitted = await q("const b = document.querySelector('.timeline-body'); return b.scrollHeight - b.clientHeight;");
    check('they make tracks taller, collapse and open them, and fit them', taller === 200 && same(closed, [20, 20, 20, 20]) && (await heights())[0] > 20 && fitted <= 1, [taller, closed, await heights(), fitted]);
    const zoom = () => q('return K.timeline.pxPerFrame;');
    const zooms = [await zoom()];
    for (const name of ['Zoom in', 'Zoom out', 'Zoom out', 'Fit']) {
      await clickOn('.ruler-corner .btn', name);
      zooms.push(await zoom());
    }
    check('they zoom in, zoom out and fit the timeline', zooms[1] > zooms[0] && zooms[3] < zooms[2] && zooms[2] < zooms[1] && zooms[4] !== zooms[3], zooms);
    const ruler = await q("const r = document.querySelector('.timeline-body').getBoundingClientRect(); return [r.left + 176, r.top];");
    const under = (x) => q(`return (${x} + K.timeline.scrollX) / K.timeline.pxPerFrame;`);
    const before = [await zoom(), await under(300)];
    await wheel(ruler[0] + 300, ruler[1] + 8, -600);
    check('the wheel over the ruler zooms around the mouse', await zoom() > before[0] * 1.5 && Math.abs(await under(300) - before[1]) < 1, [before, await zoom(), await under(300)]);
    await wheel(ruler[0] + 300, ruler[1] + 8, 600);
    check('and back', Math.abs(await zoom() - before[0]) < 0.01, await zoom());
    await key('Backslash');
    const range = await q("const r = document.querySelector('.zoom-slider input').getBoundingClientRect(); return [r.left, r.width, r.top + r.height / 2, Number(document.querySelector('.zoom-slider input').value)];");
    const thumb = range[0] + 8 + (range[1] - 16) * range[3] / 1000;
    const fitZoom = await zoom();
    await drag([[thumb, range[2]], [thumb + 50, range[2]]]);
    const slid = await zoom();
    const at0 = await frame();
    await key('ArrowRight');
    check('the zoom slider zooms in, and the arrow keys still move the playhead', slid > fitZoom * 1.5 && await zoom() === slid && await frame() === at0 + 1, [fitZoom, slid, at0, await frame()]);
    await key('Backslash');
    await q('await sleep(80);');
    check('the slider follows the zoom', Math.abs(await q("return Number(document.querySelector('.zoom-slider input').value);") - range[3]) <= 1);
    const rows = await q("return new Set([...document.querySelectorAll('.timeline-toolbar .btn')].map((b) => b.offsetTop)).size;");
    check('the toolbar is one row', rows === 1, rows);
    await q('K.timeline.setTrackHeight(54);');

    await header('a1', 'Solo: only this track');
    check('solo leaves only that sound track', same(await q('return K.store.seq.tracks.map((t) => K.model.isOff(K.store.seq, t));'), [false, false, false, true]), await q('return K.store.seq.tracks.map((t) => K.model.isOff(K.store.seq, t));'));
    await header('v1', 'Solo: only this track');
    check('a solo picture track hides the one above it', await q('return K.model.visibleClips(K.store.seq, 10).map((c) => c.track).join();') === 'v1');

    for (let i = 0; i < 3; i++) await header('a2', 'More');
    check('the track menu opens once', await q("return document.querySelectorAll('.menu').length;") <= 1, await q("return document.querySelectorAll('.menu').length;"));
    if (!(await q("return document.querySelectorAll('.menu').length;"))) await header('a2', 'More');
    await clickOn('.menu-item', 'Rename track');
    check('one rename dialog', await q("return document.querySelectorAll('dialog[open]').length;") === 1);
    await q("const i = document.querySelector('dialog[open] input'); i.value = 'Music'; i.dispatchEvent(new Event('input'));");
    await key('Enter');
    const box2 = await q("document.querySelector('.menu')?.remove(); [...document.querySelectorAll('.track-header')].pop().querySelector('button:last-child').click(); const r = document.querySelector('.menu').getBoundingClientRect(); const out = [r.top, r.bottom, innerHeight]; document.querySelector('.menu').remove(); return out;");
    check('the menu of the lowest track fits in the window', box2[0] >= 0 && box2[1] <= box2[2], box2);
    check('a track can be named', await q("return [...document.querySelectorAll('.track-header .name')].pop().textContent;") === 'Music');
    await header('a2', 'More');
    await clickOn('.menu-item', 'Move up');
    check('a track moves up among its kind', await q("return K.store.seq.tracks.map((t) => t.id).join();") === 'v1,v2,a2,a1', await q("return K.store.seq.tracks.map((t) => t.id).join();"));
    await header('a2', 'More');
    await clickOn('.menu-item', 'Delete track');
    check('a track can be deleted', !(await lay()).includes('a2'), await lay());
    await key('Ctrl+KeyZ');
    check('and brought back', (await lay()).includes('a2:0+60'), [await lay(), undo]);

    await q("await Q.reset({}); K.store.edit((s) => { K.model.placeTitle(s, 0, 'Hello'); });");
    for (let i = 0; i < 3; i++) await key('Ctrl+KeyM');
    check('Make video opens once', await q("return document.querySelectorAll('dialog[open]').length;") === 1);
    const presets = await q("return [...document.querySelectorAll('dialog[open] select')][0] ? [...document.querySelectorAll('dialog[open] select')[0].options].map((o) => o.value) : [];");
    check('upright presets are there', presets.includes('shorts4k') && presets.includes('shorts1080'), presets);
    await q("const s = document.querySelector('dialog[open] select'); s.value = 'shorts4k'; s.dispatchEvent(new Event('change'));");
    const size = await q("return [...document.querySelectorAll('dialog[open] input[type=number]')].map((i) => +i.value);");
    check('the 4K upright preset stays under the encoder limit', same(size.slice(0, 2), [2160, 3840]) && size[2] <= 65, size);
    await q("document.querySelectorAll('dialog[open]').forEach((d) => d.close());");
  },
});

const wanted = process.argv.slice(2);
for (const [name, run] of Object.entries(scenarios)) {
  if (wanted.length && !wanted.includes(name)) continue;
  console.log(`\n== ${name}`);
  try {
    await run();
  } catch (e) {
    check(`${name}: ran to the end`, false, e.message.split('\n')[0]);
  }
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
for (const f of failed) console.log(`  failed: ${f.name}`);
await Promise.all(traces);
app.close();
process.exitCode = failed.length ? 1 : 0;
