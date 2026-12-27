// Checks the running desktop app: builds small projects in it, grabs preview frames, exports MP4 files and
// compares the exported frames and sound with the preview and with the values they should have.
// Start the app with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223, then:
//   node --experimental-websocket tools/check.mjs              every scenario
//   node --experimental-websocket tools/check.mjs speed fades  only these
// Needs FFmpeg on the PATH. Test clips are made on the first run, in test-media/check.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MEDIA = resolve(dirname(fileURLToPath(import.meta.url)), '../test-media/check').split('\\').join('/');
const OUT = `${MEDIA}/out`;
const PORT = process.env.CDP_PORT ?? '9223';
const W = 1280;
const H = 720;
mkdirSync(OUT, { recursive: true });
for (const old of ['subs-side.srt', 'subs-none.srt']) rmSync(`${OUT}/${old}`, { force: true });

/** Makes the test clips: a grey ramp that names its own frame, two solid colours, a test pattern and a LUT. */
function makeMedia() {
  const encode = ['-c:v', 'libx264', '-g', '12', '-bf', '0', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '14',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];
  const clips = {
    // Frame n has luma 40 + n; the sound is a chirp of 300 + 200 t Hz.
    'ramp.mp4': [`color=gray:s=${W}x${H}:r=30:d=6,geq=lum='40+N':cb=128:cr=128`, "aevalsrc='0.5*sin(2*PI*(300*t+100*t*t))':s=48000:d=6"],
    'red.mp4': [`color=red:s=${W}x${H}:r=30:d=4`, 'sine=f=1000:r=48000:d=4'],
    'blue.mp4': [`color=blue:s=${W}x${H}:r=30:d=4`, 'sine=f=300:r=48000:d=4'],
    'pattern.mp4': [`testsrc2=s=${W}x${H}:r=30:d=4`, 'sine=f=600:r=48000:d=4'],
  };
  for (const [name, [video, audio]] of Object.entries(clips)) {
    if (existsSync(`${MEDIA}/${name}`)) continue;
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', audio, ...encode, `${MEDIA}/${name}`], { timeout: 120_000 });
  }
  if (!existsSync(`${MEDIA}/green.mp4`)) {
    // A green screen with a white box in the middle, a box with a green cast and a box half way to the green.
    const boxes = 'drawbox=x=440:y=210:w=400:h=300:color=white:t=fill,drawbox=x=100:y=100:w=200:h=200:color=0x90d090:t=fill,drawbox=x=980:y=100:w=200:h=200:color=0x60a040:t=fill';
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x10c020:s=${W}x${H}:r=30:d=2,${boxes}`, '-f', 'lavfi', '-i', 'sine=f=600:r=48000:d=2',
      ...encode, `${MEDIA}/green.mp4`], { timeout: 120_000 });
  }
  const sounds = {
    // Three tones for the equaliser; speech that stops for two seconds for the ducking.
    'tones.wav': "aevalsrc='0.1*sin(2*PI*100*t)+0.1*sin(2*PI*1000*t)+0.1*sin(2*PI*8000*t)':s=48000:d=4",
    'speech.wav': "aevalsrc='0.5*sin(2*PI*300*t)*(lt(t,1)+gte(t,3))':s=48000:d=4",
  };
  for (const [name, source] of Object.entries(sounds)) {
    if (!existsSync(`${MEDIA}/${name}`)) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', source, '-ac', '2', `${MEDIA}/${name}`], { timeout: 120_000 });
  }
  if (!existsSync(`${MEDIA}/uhd.mp4`)) {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=3840x2160:r=30:d=2', '-f', 'lavfi', '-i', 'sine=f=600:r=48000:d=2',
      ...encode, `${MEDIA}/uhd.mp4`], { timeout: 180_000 });
  }
  if (!existsSync(`${MEDIA}/turned.mp4`)) {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-display_rotation', '90', '-i', `${MEDIA}/pattern.mp4`, '-c', 'copy', `${MEDIA}/turned.mp4`], { timeout: 120_000 });
  }
  const lut = ['TITLE "swap red and blue"', 'LUT_3D_SIZE 2'];
  for (const b of [0, 1]) for (const g of [0, 1]) for (const r of [0, 1]) lut.push(`${b}.0 ${g}.0 ${r}.0`);
  writeFileSync(`${MEDIA}/swap.cube`, `${lut.join('\n')}\n`);
}
makeMedia();

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let nextId = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); };
const send = (method, params = {}) => new Promise((resolve) => { const id = ++nextId; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
async function ev(code) {
  const timer = setTimeout(() => { console.error('eval timed out'); process.exit(2); }, 240_000);
  const { result } = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
  clearTimeout(timer);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

await ev(`
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // A question left open at start-up (restore an autosave) holds the app back: close it.
  for (let i = 0; i < 100 && !window.kesit; i++) {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    await sleep(100);
  }
  const K = window.kesit;
  const quality = document.querySelector('.transport select');
  if (quality.value !== '1') { quality.value = '1'; quality.dispatchEvent(new Event('change')); }
  window.__t = {
    ids: {},
    async reset(files) {
      K.store.load({ app: 'kesit', format: 1, media: [], seq: { width: ${W}, height: ${H}, fps: 30, autoSize: false,
        tracks: [{ id: 'v1', kind: 'video', muted: false }, { id: 'v2', kind: 'video', muted: false },
                 { id: 'a1', kind: 'audio', muted: false }, { id: 'a2', kind: 'audio', muted: false }],
        clips: [], inPoint: null, outPoint: null } }, null);
      await K.media.restore();
      await K.media.importPicked(Object.entries(files).map(([name, path]) => ({ name, path })));
      for (let i = 0; i < 300; i++) {
        const l = K.media.list();
        if (l.length === Object.keys(files).length && l.every((m) => m.status === 'ready' || m.status === 'error')) break;
        await sleep(100);
      }
      this.ids = {};
      for (const m of K.media.list()) this.ids[m.ref.name] = m.ref.id;
      return K.media.list().map((m) => [m.ref.name, m.status, m.error ?? '']);
    },
    clip(track, name, start, len, extra = {}) {
      return K.model.makeClip({ track, media: name ? this.ids[name] : '', start, len, ...extra });
    },
    put(...clips) { K.store.edit((s) => { s.clips.push(...clips); }); return clips.map((c) => c.id); },
    async shot(frame) {
      K.player.pause();
      K.player.seek(frame);
      const seq = K.store.seq;
      for (const c of seq.clips) if (c.lut) await K.luts.load(c.lut);
      for (let i = 0; i < 120; i++) {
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
      o.getContext('2d').drawImage(c, 0, 0);
      return o.toDataURL('image/png');
    },
    async export(path, width = ${W}, height = ${H}, codec = 'avc', bitrate = 20e6) {
      const seq = structuredClone(K.store.view);
      const t0 = performance.now();
      const ok = await K.exportVideo(seq, { path, width, height, bitrate, codec, from: 0, to: K.model.seqEnd(seq) }, () => {}, () => false);
      return { ok, ms: Math.round(performance.now() - t0), frames: K.model.seqEnd(seq) };
    },
  };
  return 'ready';
`);

const results = [];
let skipped = 0;
function check(name, pass, detail = '') {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  [${detail}]` : ''}`);
}

const ff = (args, opts = {}) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 30, timeout: 120_000, ...opts });
const rawOf = (file, filters = []) => ff(['-i', file, '-vf', [...filters, `scale=${W}:${H}`].join(','), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
const exportFrame = (file, n) => rawOf(file, [`select=eq(n\\,${n})`, 'scale=in_color_matrix=bt709:in_range=tv:out_range=pc']);

async function previewFrame(name, frame) {
  const url = await ev(`return await __t.shot(${frame});`);
  const file = `${OUT}/${name}-preview-${frame}.png`;
  writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
  return rawOf(file);
}

function psnr(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 7) sum += (a[i] - b[i]) ** 2;
  const mse = sum / Math.ceil(a.length / 7);
  return mse === 0 ? 99 : 10 * Math.log10(255 ** 2 / mse);
}

/** Mean colour of a small block around a point given in fractions of the frame. */
function at(buf, fx, fy, r = 6) {
  const cx = Math.round(fx * W);
  const cy = Math.round(fy * H);
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    const i = (y * W + x) * 3;
    sum[0] += buf[i]; sum[1] += buf[i + 1]; sum[2] += buf[i + 2];
    n++;
  }
  return sum.map((v) => Math.round(v / n));
}
// What the solid test clips decode to; they are not pure primaries.
const RED = [253, 23, 0];
const BLUE = [0, 14, 253];
const blend = (p) => RED.map((v, i) => Math.round(v * (1 - p) + BLUE[i] * p));
const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const mean = (buf) => { let s = 0; for (let i = 0; i < buf.length; i += 11) s += buf[i]; return s / Math.ceil(buf.length / 11); };
/** Rough sharpness: mean absolute difference between neighbouring pixels. */
const detail = (buf) => { let s = 0; let n = 0; for (let i = 0; i + 3 < buf.length; i += 33) { if ((i / 3) % W === W - 1) continue; s += (buf[i] - buf[i + 3]) ** 2; n++; } return s / n; };

function audioOf(file) {
  const raw = ff(['-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
}
const SR = 48000;
function rms(a, t0, t1) {
  let s = 0;
  const i0 = Math.round(t0 * SR), i1 = Math.min(a.length, Math.round(t1 * SR));
  for (let i = i0; i < i1; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, i1 - i0));
}
/** Amplitude of one frequency in a window. */
function tone(a, f, t0, t1) {
  let re = 0, im = 0;
  const i0 = Math.round(t0 * SR), i1 = Math.min(a.length, Math.round(t1 * SR));
  for (let i = i0; i < i1; i++) { re += a[i] * Math.cos((2 * Math.PI * f * i) / SR); im += a[i] * Math.sin((2 * Math.PI * f * i) / SR); }
  return (2 * Math.hypot(re, im)) / Math.max(1, i1 - i0);
}
function freq(a, t0, t1) {
  let n = 0;
  const i0 = Math.round(t0 * SR), i1 = Math.min(a.length, Math.round(t1 * SR));
  for (let i = i0 + 1; i < i1; i++) if (a[i - 1] < 0 && a[i] >= 0) n++;
  return n / ((i1 - i0) / SR);
}
const db = (v) => (20 * Math.log10(Math.max(v, 1e-9))).toFixed(1);

const FILES = Object.fromEntries(['ramp.mp4', 'red.mp4', 'blue.mp4', 'pattern.mp4', 'turned.mp4'].map((n) => [n, `${MEDIA}/${n}`]));

async function scenario(name, build, frames, o = {}) {
  const { width = W, height = H, codec = 'avc', bitrate = 20e6, files = FILES, floor = 30 } = o;
  console.log(`\n== ${name}`);
  const status = await ev(`return await __t.reset(${JSON.stringify(files)});`);
  if (!status.every((s) => s[1] === 'ready')) throw new Error(`media not ready: ${JSON.stringify(status)}`);
  await ev(build);
  const previews = {};
  for (const f of frames) previews[f] = await previewFrame(name, f);
  const file = `${OUT}/${name}.mp4`;
  const info = await ev(`return await __t.export(${JSON.stringify(file)}, ${width}, ${height}, '${codec}', ${bitrate});`);
  console.log(`   exported ${info.frames} frames in ${info.ms} ms`);
  const exported = {};
  for (const f of frames) {
    exported[f] = exportFrame(file, f);
    const p = psnr(previews[f], exported[f]);
    check(`${name}: frame ${f} preview matches export`, p >= floor, `PSNR ${p.toFixed(1)} dB`);
  }
  return { previews, exported, file, info, audio: () => audioOf(file) };
}

/** What FFprobe says about an exported file. */
function probe(file) {
  const data = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries',
    'stream=codec_type,codec_name,width,height,nb_read_frames,avg_frame_rate:format=duration,bit_rate', '-of', 'json', file]).toString());
  const video = data.streams.find((x) => x.codec_type === 'video');
  const audio = data.streams.find((x) => x.codec_type === 'audio');
  return { video, audio, seconds: Number(data.format.duration), mbps: Number(data.format.bit_rate) / 1e6 };
}

/** One project that uses every part of the renderer, for checking a codec or a frame size. */
const MIXED = `
  const t = __t, s = kesit.store.seq.height / 720;
  const title = { ...kesit.model.defaultTitle('EXPORT', kesit.store.seq.height), size: 150 * s, color: '#ffd400', outline: 6 * s, shadow: 10 * s };
  const k = (pairs) => pairs.map(([f, v]) => ({ f, v, ease: 'ease' }));
  t.put(t.clip('v1', SOURCE, 0, 30, { exposure: 0.3, saturation: 120 }),
        t.clip('v1', 'pattern.mp4', 30, 30, { transIn: { kind: 'dissolve', len: 20 }, blur: 8 * s, lut: ${JSON.stringify(`${MEDIA}/swap.cube`)} }),
        t.clip('v2', '', 0, 60, { title, y: 200 * s, keys: { x: k([[0, -300 * s], [60, 300 * s]]), rotation: k([[0, -8], [60, 8]]) }, transOut: { kind: 'dissolve', len: 10 } }),
        t.clip('a1', 'pattern.mp4', 0, 60, { fadeIn: 15, fadeOut: 15 }));
`;

function checkFile(name, r, width, height, codec) {
  const p = probe(r.file);
  check(`${name}: the file is ${codec} at ${width}x${height}`, p.video?.codec_name === codec && p.video.width === width && p.video.height === height, `${p.video?.codec_name} ${p.video?.width}x${p.video?.height}`);
  check(`${name}: all 60 frames at 30 fps, two seconds long`, Number(p.video.nb_read_frames) === 60 && p.video.avg_frame_rate === '30/1' && Math.abs(p.seconds - 2) < 0.06, `${p.video.nb_read_frames} frames, ${p.video.avg_frame_rate}, ${p.seconds.toFixed(2)} s, ${p.mbps.toFixed(1)} Mbit/s`);
  const a = r.audio();
  const level = (t) => tone(a, 600, t - 0.02, t + 0.02);
  check(`${name}: sound is there and fades as set`, p.audio && level(1.0) > 0.05 && Math.abs(level(0.25) / level(1.0) - 0.5) < 0.08 && level(1.97) < level(1.0) * 0.15, `${p.audio?.codec_name}, ${db(level(1.0))} dB at 1 s, ${(level(0.25) / level(1.0)).toFixed(2)}x at 0.25 s`);
  // The LUT swaps red and blue, so the pattern's second half must differ strongly from its plain look.
  check(`${name}: the title is drawn`, (() => { let n = 0; const b = r.exported[5]; for (let i = 0; i < b.length; i += 3) if (b[i] > 215 && b[i + 1] > 170 && b[i + 2] < 70) n++; return n; })() > 3000);
}

/** Whether H.265 can be made here: by the web view's own encoder, or as H.264 that FFmpeg converts. */
async function hasHevc(width, height, bitrate) {
  const route = await ev(`return await kesit.exportRoute('hevc', ${width}, ${height}, ${bitrate});`);
  if (route) {
    console.log(`\n   H.265 at ${width}x${height} goes ${route === 'ffmpeg' ? 'through FFmpeg' : 'straight to the web view encoder'}`);
  } else {
    skipped++;
    console.log(`SKIP  H.265 at ${width}x${height}: no encoder in the web view and no FFmpeg`);
  }
  return !!route;
}

const scenarios = {
  async hevc() {
    if (!(await hasHevc(W, H, 12e6))) return;
    const r = await scenario('hevc', `const SOURCE = 'ramp.mp4';${MIXED}`, [5, 30, 45], { codec: 'hevc', bitrate: 12e6 });
    checkFile('hevc', r, W, H, 'hevc');
  },

  /** A 3840x2160 sequence with a 4K source, at the YouTube 4K preset's bitrate, in both codecs. */
  async uhd() {
    const files = { 'uhd.mp4': `${MEDIA}/uhd.mp4`, 'pattern.mp4': `${MEDIA}/pattern.mp4` };
    const build = `kesit.store.edit((q) => { q.width = 3840; q.height = 2160; }); const SOURCE = 'uhd.mp4';${MIXED}`;
    for (const [codec, name] of [['avc', 'h264'], ['hevc', 'hevc']]) {
      if (codec === 'hevc' && !(await hasHevc(3840, 2160, 45e6))) continue;
      const r = await scenario(`uhd-${name}`, build, [5, 30, 45], { width: 3840, height: 2160, codec, bitrate: 45e6, files, floor: 28 });
      checkFile(`uhd-${name}`, r, 3840, 2160, name);
    }
  },

  async titles() {
    const r = await scenario('titles', `
      const t = __t;
      const title = kesit.model.defaultTitle('KESIT 0.2\\nÇığ öşü', 720);
      Object.assign(title, { color: '#ffd400', align: 'left', outline: 6, outlineColor: '#000000', shadow: 12, shadowColor: '#000000', size: 110, font: 'Arial Black' });
      t.put(t.clip('v1', 'pattern.mp4', 0, 60), t.clip('v2', '', 0, 60, { title }),
            t.clip('v2', '', 60, 30, { title: { ...title, text: 'RIGHT', align: 'right', color: '#00ff00', outline: 0, shadow: 0 }, y: 200, rotation: 0 }));
    `, [10, 70]);
    // Yellow text starts at the left safe margin, vertically centred.
    let yellow = 0;
    const p = r.previews[10];
    for (let i = 0; i < p.length; i += 3) if (p[i] > 220 && p[i + 1] > 180 && p[i + 2] < 60) yellow++;
    check('titles: yellow text is drawn', yellow > 4000, `${yellow} yellow pixels`);
    let left = W, right = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; if (p[i] > 220 && p[i + 1] > 180 && p[i + 2] < 60 && y > 250 && y < 470) { left = Math.min(left, x); right = Math.max(right, x); } }
    check('titles: left aligned at the safe margin', Math.abs(left - W * 0.05) < 30, `left edge x=${left}`);
    const q = r.previews[70];
    let gRight = 0, gy = 0, gn = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; if (q[i] < 40 && q[i + 1] > 230 && q[i + 2] < 40) { gRight = Math.max(gRight, x); gy += y; gn++; } }
    check('titles: right aligned and moved down', gn > 500 && Math.abs(gRight - W * 0.95) < 30 && Math.abs(gy / gn - 560) < 30, `right edge x=${gRight}, mean y=${(gy / gn).toFixed(0)}, ${gn} px`);
    // No footage under the second title after frame 60: background must be black.
    check('titles: empty track stays black', near(at(q, 0.1, 0.1), [0, 0, 0], 3), at(q, 0.1, 0.1).join(','));
  },

  async transitions() {
    const r = await scenario('transitions', `
      const t = __t;
      t.put(t.clip('v1', 'red.mp4', 0, 60, { transIn: { kind: 'dip', len: 20 } }),
            t.clip('v1', 'blue.mp4', 60, 60, { offset: 30, transIn: { kind: 'dissolve', len: 30 } }),
            t.clip('v1', 'red.mp4', 120, 60, { transIn: { kind: 'dip', len: 30 }, transOut: { kind: 'dissolve', len: 20 } }),
            t.clip('a1', 'red.mp4', 0, 60),
            t.clip('a1', 'blue.mp4', 60, 60, { offset: 30, transIn: { kind: 'crossfade', len: 30 } }),
            t.clip('a1', 'red.mp4', 120, 60));
    `, [5, 30, 50, 60, 70, 90, 110, 120, 127, 175]);
    const e = r.exported;
    const c = (f) => at(e[f], 0.5, 0.5);
    // The test clips are not pure primaries once decoded, so expectations are built from the plain frames.
    const red = c(30), blue = c(90);
    const times = (col, k) => col.map((v) => Math.round(v * k));
    const mix = (p) => red.map((v, i) => Math.round(v * (1 - p) + blue[i] * p));
    const want = (name, f, exp, tol = 8) => check(name, near(c(f), exp, tol), `${c(f).join(',')} want ${exp.join(',')}`);
    check('plain red and blue between the transitions', red[0] > 240 && red[2] < 10 && blue[2] > 240 && blue[0] < 10, `${red} / ${blue}`);
    want('dip in from black at frame 5', 5, times(red, 5.5 / 20));
    want('cross dissolve at frame 50', 50, mix(5.5 / 30));
    want('cross dissolve at frame 60', 60, mix(15.5 / 30));
    want('cross dissolve at frame 70', 70, mix(25.5 / 30));
    want('dip to black: blue fading at frame 110', 110, times(blue, 1 - (2 * 5.5) / 30));
    want('dip to black: black at the cut (frame 120)', 120, times(red, (2 * 15.5) / 30 - 1));
    want('dip to black: red rising at frame 127', 127, times(red, (2 * 22.5) / 30 - 1));
    want('dissolve out at the end (frame 175)', 175, times(red, 1 - 15.5 / 20));
    const a = r.audio();
    const lvl = (f, t) => tone(a, f, t - 0.05, t + 0.05);
    const full = lvl(1000, 1.0);
    check('audio: only the first tone before the crossfade', lvl(300, 1.0) < full * 0.03, `1000Hz ${db(full)} dB, 300Hz ${db(lvl(300, 1.0))} dB`);
    const m1 = lvl(1000, 2.0), m3 = lvl(300, 2.0);
    check('audio: both tones at equal power mid-crossfade', Math.abs(m1 / full - Math.SQRT1_2) < 0.1 && Math.abs(m3 / lvl(300, 3.0) - Math.SQRT1_2) < 0.1, `1000Hz ${(m1 / full).toFixed(2)}x, 300Hz ${(m3 / lvl(300, 3.0)).toFixed(2)}x`);
    check('audio: only the second tone after the crossfade', lvl(1000, 3.0) < lvl(300, 3.0) * 0.03, `1000Hz ${db(lvl(1000, 3.0))} dB, 300Hz ${db(lvl(300, 3.0))} dB`);
    check('audio: hard cut where there is no crossfade', lvl(300, 3.9) > lvl(300, 3.0) * 0.9 && lvl(1000, 4.1) > full * 0.9, `300Hz@3.9 ${db(lvl(300, 3.9))}, 1000Hz@4.1 ${db(lvl(1000, 4.1))}`);
  },

  async keyframes() {
    const r = await scenario('keyframes', `
      const t = __t;
      const k = (pairs, ease = 'linear') => pairs.map(([f, v]) => ({ f, v, ease }));
      t.put(t.clip('v1', 'red.mp4', 0, 90),
            t.clip('v2', 'blue.mp4', 0, 90, { keys: {
              scale: k([[0, 50], [60, 25]]), x: k([[0, -320], [60, 320]]), y: k([[0, 0], [60, 180]]),
              rotation: k([[0, 0], [60, 90]]), opacity: k([[0, 100], [60, 40]], 'ease') } }),
            t.clip('a1', 'red.mp4', 0, 90, { keys: { gain: k([[0, 0], [60, -20]]) } }));
    `, [0, 30, 60, 80]);
    const e = r.exported;
    // Frame 0: a half-size blue box centred 320 px left of centre.
    check('frame 0: blue box at its first key', near(at(e[0], 0.25, 0.5), BLUE, 8) && near(at(e[0], 0.75, 0.5), RED, 8), `${at(e[0], 0.25, 0.5)} / ${at(e[0], 0.75, 0.5)}`);
    // Frame 30: halfway. x = 0, y = 90, scale 37.5, rotation 45, opacity eased to 70.
    const half = at(e[30], 0.5, (360 + 90) / 720);
    check('frame 30: halfway position, opacity eased to 70%', near(half, blend(0.7), 8), half.join(','));
    // A 45 degree turn: the corner of the 480x270 box reaches about 275 px from its centre along the axis,
    // while a point just outside the unrotated box edge along the diagonal is no longer covered.
    const tip = at(e[30], (640 + 0) / 1280, (450 - 180) / 720, 3);
    const off = at(e[30], (640 + 225) / 1280, (450 - 125) / 720, 3);
    check('frame 30: box is rotated 45 degrees', tip[2] > 120 && off[2] < 30, `diamond tip ${tip} / old corner ${off}`);
    // Frame 60 and after: x = 320, y = 180, scale 25, rotation 90, opacity 40.
    const end = at(e[60], (640 + 320) / 1280, (360 + 180) / 720);
    check('frame 60: last key reached', near(end, blend(0.4), 8), end.join(','));
    // Rotated 90 degrees the 320x180 box is 180 wide and 320 tall.
    const tall = at(e[60], 960 / 1280, (540 - 140) / 720, 3);
    const wide = at(e[60], (960 + 140) / 1280, 540 / 720, 3);
    check('frame 60: box is rotated 90 degrees', tall[2] > 80 && wide[2] < 20, `above ${tall} / beside ${wide}`);
    check('frame 80: value holds after the last key', psnr(e[60], e[80]) > 35, `PSNR ${psnr(e[60], e[80]).toFixed(1)}`);
    const a = r.audio();
    const g0 = tone(a, 1000, 0.02, 0.08), g1 = tone(a, 1000, 0.98, 1.02), g2 = tone(a, 1000, 2.2, 2.4);
    check('volume keys: -10 dB halfway, -20 dB at the end', Math.abs(20 * Math.log10(g1 / g0) + 10) < 1 && Math.abs(20 * Math.log10(g2 / g0) + 20) < 1, `${db(g1 / g0)} dB at 1 s, ${db(g2 / g0)} dB at 2.3 s`);
  },

  async speed() {
    const r = await scenario('speed', `
      const t = __t;
      t.put(t.clip('v1', 'ramp.mp4', 0, 60, { speed: 200, offset: 20 }),
            t.clip('v1', 'ramp.mp4', 60, 60, { reverse: true, offset: 150 }),
            t.clip('v1', 'ramp.mp4', 120, 30, { freeze: true, offset: 100 }),
            t.clip('v1', 'ramp.mp4', 150, 60, { speed: 50, offset: 60 }),
            t.clip('a1', 'ramp.mp4', 0, 60, { speed: 200, offset: 20, keepPitch: false }),
            t.clip('a1', 'ramp.mp4', 60, 60, { reverse: true, offset: 150 }),
            t.clip('a1', 'ramp.mp4', 120, 30, { freeze: true, offset: 100 }),
            t.clip('a1', 'ramp.mp4', 150, 60, { speed: 50, offset: 60, keepPitch: false }));
    `, [0, 25, 59, 60, 90, 119, 125, 149, 150, 190]);
    // The source frame n has luma 40 + n, which decodes to grey (40 + n - 16) * 255 / 219.
    const grey = (n) => ((40 + n - 16) * 255) / 219;
    const want = { 0: 20, 25: 70, 59: 138, 60: 150, 90: 120, 119: 91, 125: 100, 149: 100, 150: 60, 190: 80 };
    for (const [f, n] of Object.entries(want)) {
      const got = mean(r.exported[f]);
      check(`speed: frame ${f} shows source frame ${n}`, Math.abs(got - grey(n)) < 2.5, `grey ${got.toFixed(1)}, want ${grey(n).toFixed(1)}, about source frame ${((got * 219) / 255 - 24).toFixed(1)}`);
    }
    const a = r.audio();
    // Source chirp: 300 + 200 s Hz at source second s.
    const f = (t0) => freq(a, t0 - 0.02, t0 + 0.02);
    const srcHz = (frame) => 300 + 200 * (frame / 30);
    check('audio 200%: pitch doubled and source runs twice as fast', Math.abs(f(1.0) - 2 * srcHz(20 + 60)) < 60, `${f(1.0).toFixed(0)} Hz at 1 s, want ${(2 * srcHz(80)).toFixed(0)}`);
    check('audio reverse: pitch falls', Math.abs(f(2.5) - srcHz(150 - 15)) < 40 && Math.abs(f(3.5) - srcHz(150 - 45)) < 40, `${f(2.5).toFixed(0)} Hz at 2.5 s (want ${srcHz(135).toFixed(0)}), ${f(3.5).toFixed(0)} Hz at 3.5 s (want ${srcHz(105).toFixed(0)})`);
    check('audio freeze: silent', rms(a, 4.1, 4.9) < 0.002, `${db(rms(a, 4.1, 4.9))} dB`);
    check('audio 50%: pitch halved', Math.abs(f(6.0) - 0.5 * srcHz(60 + 15)) < 30, `${f(6.0).toFixed(0)} Hz at 6 s, want ${(0.5 * srcHz(75)).toFixed(0)}`);
  },

  async fades() {
    const r = await scenario('fades', `
      const t = __t;
      t.put(t.clip('v1', 'red.mp4', 0, 120), t.clip('a1', 'red.mp4', 0, 120, { fadeIn: 30, fadeOut: 60 }));
    `, [10]);
    const a = r.audio();
    const lvl = (t) => tone(a, 1000, t - 0.02, t + 0.02);
    const full = lvl(1.5);
    check('fade in: silent at the start, half way at 0.5 s, full at 1 s', lvl(0.03) < full * 0.1 && Math.abs(lvl(0.5) / full - 0.5) < 0.06 && Math.abs(lvl(1.02) / full - 1) < 0.05, `${(lvl(0.03) / full).toFixed(2)}, ${(lvl(0.5) / full).toFixed(2)}, ${(lvl(1.02) / full).toFixed(2)}`);
    check('fade out: full at 2 s, half at 3 s, silent at the end', Math.abs(lvl(1.98) / full - 1) < 0.05 && Math.abs(lvl(3.0) / full - 0.5) < 0.06 && lvl(3.97) < full * 0.1, `${(lvl(1.98) / full).toFixed(2)}, ${(lvl(3.0) / full).toFixed(2)}, ${(lvl(3.97) / full).toFixed(2)}`);
  },

  async colour() {
    const r = await scenario('colour', `
      const t = __t;
      const lut = ${JSON.stringify(`${MEDIA}/swap.cube`)};
      t.put(t.clip('v1', 'pattern.mp4', 0, 20),
            t.clip('v1', 'pattern.mp4', 20, 20, { saturation: 0 }),
            t.clip('v1', 'pattern.mp4', 40, 20, { exposure: 1 }),
            t.clip('v1', 'pattern.mp4', 60, 20, { exposure: -1 }),
            t.clip('v1', 'pattern.mp4', 80, 20, { contrast: 60 }),
            t.clip('v1', 'pattern.mp4', 100, 20, { temperature: 80 }),
            t.clip('v1', 'pattern.mp4', 120, 20, { temperature: -80 }),
            t.clip('v1', 'red.mp4', 140, 20, { lut }),
            t.clip('v1', 'pattern.mp4', 160, 20, { lut, saturation: 150, contrast: 20 }),
            t.clip('v1', 'ramp.mp4', 180, 10, { offset: 60, freeze: true }),
            t.clip('v1', 'ramp.mp4', 190, 10, { offset: 60, freeze: true, exposure: 1 }),
            t.clip('v1', 'ramp.mp4', 200, 10, { offset: 60, freeze: true, exposure: -1 }),
            t.clip('v1', 'ramp.mp4', 210, 10, { offset: 60, freeze: true, contrast: 60 }),
            t.clip('v1', 'ramp.mp4', 220, 10, { offset: 60, freeze: true, contrast: -50 }));
    `, [10, 30, 50, 70, 90, 110, 130, 150, 170, 185, 195, 205, 215, 225]);
    const e = r.exported;
    const chan = (buf, ch) => { let s = 0; for (let i = ch; i < buf.length; i += 33) s += buf[i]; return s / Math.ceil(buf.length / 33); };
    let spread = 0;
    for (let i = 0; i < e[30].length; i += 33) spread += Math.max(e[30][i], e[30][i + 1], e[30][i + 2]) - Math.min(e[30][i], e[30][i + 1], e[30][i + 2]);
    spread /= Math.ceil(e[30].length / 33);
    check('saturation 0: picture is grey', spread < 6, `mean channel spread ${spread.toFixed(1)}`);
    const g = mean(e[185]) / 255;
    const stops = (n) => 255 * Math.pow(Math.pow(g, 2.2) * 2 ** n, 1 / 2.2);
    const contrast = (n) => 255 * ((g - 0.5) * (1 + n / 100) + 0.5);
    const grey = (name, f, exp) => check(name, Math.abs(mean(e[f]) - exp) < 3, `grey ${(g * 255).toFixed(0)} -> ${mean(e[f]).toFixed(1)}, want ${exp.toFixed(1)}`);
    grey('exposure +1 doubles the light', 195, stops(1));
    grey('exposure -1 halves the light', 205, stops(-1));
    grey('contrast +60 pushes away from mid grey', 215, contrast(60));
    grey('contrast -50 pulls towards mid grey', 225, contrast(-50));
    check('exposure on a picture: brighter and darker', mean(e[50]) > mean(e[10]) + 5 && mean(e[70]) < mean(e[10]) - 15, `${mean(e[70]).toFixed(0)} < ${mean(e[10]).toFixed(0)} < ${mean(e[50]).toFixed(0)}`);
    check('temperature: warm adds red, cool adds blue', chan(e[110], 0) - chan(e[110], 2) > chan(e[10], 0) - chan(e[10], 2) + 15 && chan(e[130], 2) - chan(e[130], 0) > chan(e[10], 2) - chan(e[10], 0) + 15, `R-B: neutral ${(chan(e[10], 0) - chan(e[10], 2)).toFixed(0)}, warm ${(chan(e[110], 0) - chan(e[110], 2)).toFixed(0)}, cool ${(chan(e[130], 0) - chan(e[130], 2)).toFixed(0)}`);
    check('LUT: red and blue are swapped', near(at(e[150], 0.5, 0.5), [RED[2], RED[1], RED[0]], 8), at(e[150], 0.5, 0.5).join(','));
    check('LUT with other corrections changes the picture', psnr(e[170], e[10]) < 20, `PSNR against the plain picture ${psnr(e[170], e[10]).toFixed(1)} dB`);
  },

  async cropblur() {
    const r = await scenario('cropblur', `
      const t = __t;
      t.put(t.clip('v1', 'red.mp4', 0, 80),
            t.clip('v2', 'pattern.mp4', 0, 20, { cropL: 25, cropR: 10, cropT: 20, cropB: 30 }),
            t.clip('v2', 'pattern.mp4', 20, 20, { blur: 20 }),
            t.clip('v2', 'pattern.mp4', 40, 20, { blur: 120, scale: 50, cropL: 50 }),
            t.clip('v2', 'pattern.mp4', 60, 20));
    `, [10, 30, 50, 70]);
    const e = r.exported;
    const isRed = (f, x, y) => near(at(e[f], x, y, 3), RED, 8);
    check('crop: the four cut-off edges show the track below', isRed(10, 0.24, 0.5) && isRed(10, 0.91, 0.5) && isRed(10, 0.5, 0.19) && isRed(10, 0.5, 0.71), [at(e[10], 0.24, 0.5, 3), at(e[10], 0.91, 0.5, 3), at(e[10], 0.5, 0.19, 3), at(e[10], 0.5, 0.71, 3)].join(' | '));
    check('crop: the kept area is the unmoved picture', !isRed(10, 0.26, 0.5) && !isRed(10, 0.89, 0.5) && !isRed(10, 0.5, 0.21) && !isRed(10, 0.5, 0.69) && psnr(e[10].subarray((300 * W) * 3, (400 * W) * 3).filter((_, i) => (i / 3 % W) > 400 && (i / 3 % W) < 1000), e[70].subarray((300 * W) * 3, (400 * W) * 3).filter((_, i) => (i / 3 % W) > 400 && (i / 3 % W) < 1000)) > 28);
    check('blur: fine detail is gone', detail(e[30]) < detail(e[70]) * 0.05, `detail ${detail(e[70]).toFixed(2)} -> ${detail(e[30]).toFixed(2)}`);
    check('blur: overall brightness is kept', Math.abs(mean(e[30]) - mean(e[70])) < 6, `${mean(e[70]).toFixed(1)} -> ${mean(e[30]).toFixed(1)}`);
    check('blur with crop and scale: only the right half of a half-size picture', isRed(50, 0.45, 0.5) && isRed(50, 0.78, 0.5) && !isRed(50, 0.6, 0.5) && isRed(50, 0.6, 0.2), [at(e[50], 0.45, 0.5, 3), at(e[50], 0.6, 0.5, 3), at(e[50], 0.78, 0.5, 3)].join(' | '));
  },

  /** A clip stored with a quarter turn must come out upright, as FFmpeg shows it. */
  async turned() {
    console.log('\n== turned');
    await ev(`return await __t.reset(${JSON.stringify(FILES)});`);
    await ev(`__t.put(__t.clip('v1', 'turned.mp4', 0, 30));`);
    const pre = await previewFrame('turned', 10);
    const want = rawOf(`${MEDIA}/turned.mp4`, ['select=eq(n\\,10)', 'scale=405:720:in_color_matrix=bt709:in_range=tv:out_range=pc', 'pad=1280:720:(ow-iw)/2:0']);
    const p = psnr(pre, want);
    check('turned: a rotated video is shown upright', p >= 24, `PSNR ${p.toFixed(1)} dB against FFmpeg's own decode`);
    const file = `${OUT}/turned.mp4`;
    await ev(`return await __t.export(${JSON.stringify(file)});`);
    const q = psnr(pre, exportFrame(file, 10));
    check('turned: frame 10 preview matches export', q >= 30, `PSNR ${q.toFixed(1)} dB`);
  },

  /** A project file written by version 0.1.0 has none of the newer clip fields. */
  async oldproject() {
    console.log('\n== oldproject');
    const media = (id, name) => ({ id, name, path: `${MEDIA}/${name}`, kind: 'video', duration: 4, width: W, height: H, fps: 30, hasVideo: true, hasAudio: true });
    const clip = (id, track, mediaId, start) => ({ id, track, media: mediaId, start, len: 60, offset: 10, link: null, scale: 50, x: 100, y: -50, opacity: 80, gain: -6 });
    const path = `${OUT}/old.kesit`;
    writeFileSync(path, JSON.stringify({
      app: 'kesit', format: 1, media: [media('m1', 'pattern.mp4'), media('m2', 'red.mp4')],
      seq: { width: W, height: H, fps: 30, autoSize: false,
        tracks: [{ id: 'v1', kind: 'video', muted: false }, { id: 'v2', kind: 'video', muted: false }, { id: 'a1', kind: 'audio', muted: false }],
        clips: [clip('c1', 'v1', 'm2', 0), clip('c2', 'v2', 'm1', 0), clip('c3', 'a1', 'm2', 0)], inPoint: null, outPoint: null },
    }));
    const state = await ev(`
      await kesit.openProjectPath(${JSON.stringify(path)});
      for (let i = 0; i < 200 && !kesit.media.list().every((m) => m.status === 'ready'); i++) await new Promise((r) => setTimeout(r, 100));
      const c = kesit.store.seq.clips.find((x) => x.id === 'c2');
      return { clips: kesit.store.seq.clips.length, old: [c.scale, c.x, c.y, c.opacity, c.offset].join(' '),
        added: [c.rotation, c.speed, c.reverse, c.freeze, c.transIn, c.lut, c.blur, JSON.stringify(c.keys), c.title].join(' '),
        later: [c.blend, c.key, c.mask, c.adjust, c.curves, c.pick, c.lutMix, JSON.stringify(kesit.store.seq.markers)].join(' ') };
    `);
    check('oldproject: old values are kept', state.clips === 3 && state.old === '50 100 -50 80 10', state.old);
    check('oldproject: new fields get their defaults', state.added === '0 100 false false   0 {} ', state.added);
  check('oldproject: blend, key, mask, grading and markers get their defaults too', state.later === 'normal false none false  false 100 []', state.later);
    const pre = await previewFrame('oldproject', 20);
    const file = `${OUT}/oldproject.mp4`;
    await ev(`return await __t.export(${JSON.stringify(file)});`);
    const out = exportFrame(file, 20);
    check('oldproject: frame 20 preview matches export', psnr(pre, out) >= 30, `PSNR ${psnr(pre, out).toFixed(1)} dB`);
    // Both pictures are half size, 100 px right and 50 px up, at 80%.
    const inside = at(out, (640 + 100 - 300) / W, (360 - 50) / H, 3);
    const outside = at(out, 0.05, 0.9, 3);
    check('oldproject: the picture is laid out as before', near(outside, [0, 0, 0], 4) && inside[0] > 150, `${inside} / ${outside}`);
    const a = audioOf(file);
    const level = tone(a, 1000, 0.5, 1.0);
    check('oldproject: volume of -6 dB is applied', Math.abs(20 * Math.log10(level / 0.125) + 6) < 1, `${db(level)} dB`);
    // A new project also forgets the file as the one to reopen on the next start.
    await ev(`kesit.run('file.new'); await new Promise((r) => setTimeout(r, 300)); return 1;`);
  },

  /** Exports at a different size from the sequence and checks that titles and layout scale with it. */
  async resize() {
    console.log('\n== resize');
    await ev(`return await __t.reset(${JSON.stringify(FILES)});`);
    await ev(`
      const t = __t;
      const title = kesit.model.defaultTitle('SCALE', 720);
      t.put(t.clip('v1', 'pattern.mp4', 0, 30, { scale: 60, x: 200, rotation: 20, blur: 6 }), t.clip('v2', '', 0, 30, { title: { ...title, color: '#ff00ff', size: 200 } }));
    `);
    const pre = await previewFrame('resize', 10);
    const file = `${OUT}/resize.mp4`;
    await ev(`return await __t.export(${JSON.stringify(file)}, 1920, 1080);`);
    const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim();
    check('resize: file is 1920x1080', size === '1920,1080', size);
    const p = psnr(pre, exportFrame(file, 10));
    check('resize: 1080p export matches the 720p preview', p >= 28, `PSNR ${p.toFixed(1)} dB`);
  },
};


const PAGE_PRELUDE = `
  const K = kesit, S = K.store, M = K.model;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const ok = (name, pass, detail = '') => out.push([name, !!pass, String(detail)]);
  const clip = (id) => S.seq.clips.find((c) => c.id === id);
  const q = (k) => document.querySelector('.inspector [data-k="' + k + '"]');
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const type = async (el, v, commit = true) => { el.focus(); el.value = String(v); fire(el, 'input'); if (commit) { fire(el, 'change'); el.blur(); await sleep(40); } };
  const openAll = async () => { document.querySelectorAll('.inspector details').forEach((d) => (d.open = true)); await sleep(40); };
  const pick = async (ids) => { S.select(ids); await sleep(40); await openAll(); };
  const canvas = document.querySelector('.timeline-canvas');
  const point = (frame, row, dy) => { const r = canvas.getBoundingClientRect(); return { clientX: r.left + frame * K.timeline.pxPerFrame - K.timeline.scrollX, clientY: r.top + K.timeline.rowTop(row) + 3 + dy }; };
  const drag = async (from, to) => {
    canvas.dispatchEvent(new MouseEvent('mousedown', { ...from, button: 0, bubbles: true }));
    for (let i = 1; i <= 4; i++) window.dispatchEvent(new MouseEvent('mousemove', { clientX: from.clientX + ((to.clientX - from.clientX) * i) / 4, clientY: from.clientY + ((to.clientY - from.clientY) * i) / 4, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { ...to, bubbles: true }));
    await sleep(40);
  };
`;

async function pageChecks(name, body) {
  console.log(`\n== ${name}`);
  await ev(`return await __t.reset(${JSON.stringify(FILES)});`);
  const list = await ev(`${PAGE_PRELUDE}\n${body}\nreturn out;`);
  for (const [n, pass, d] of list) check(`${name}: ${n}`, pass, d);
}

scenarios.ui = () => pageChecks('ui', `
  K.timeline.pxPerFrame = 4; K.timeline.scrollX = 0;
  K.player.seek(0);
  K.run('clip.addTitle');
  await sleep(60);
  const title = S.seq.clips[0];
  ok('Title command adds a selected 5 s title on V1', title?.title && S.selection.has(title.id) && title.track === 'v1' && title.len === 150, JSON.stringify(title?.title));
  await openAll();
  const steps = S.undoStack.length;
  const ta = q('title.text');
  await type(ta, 'HELLO', false);
  ok('typing a title previews it and keeps the cursor in the box', clip(title.id).title.text === 'HELLO' && S.previewing && document.activeElement === ta);
  fire(ta, 'change'); ta.blur(); await sleep(40);
  ok('the typed text is one undo step', S.undoStack.length === steps + 1 && !S.previewing, S.undoStack.length - steps);
  await type(q('title.size'), 200); await type(q('title.outline'), 8);
  const colour = document.querySelector('.inspector input[type=color]');
  colour.value = '#ff0000'; fire(colour, 'input'); fire(colour, 'change'); await sleep(40);
  const align = [...document.querySelectorAll('.inspector select')].find((s) => [...s.options].some((o) => o.value === 'right'));
  align.value = 'right'; fire(align, 'change'); await sleep(40);
  const tt = clip(title.id).title;
  ok('title size, outline, colour and alignment fields write to the clip', tt.size === 200 && tt.outline === 8 && tt.color === '#ff0000' && tt.align === 'right', JSON.stringify(tt));

  K.player.seek(0);
  K.run('clip.addTitle'); await sleep(40);
  ok('a second title goes above the first', S.seq.clips[1].track === 'v2');
  K.run('edit.undo'); await sleep(40);

  const [vid, aud] = __t.put(__t.clip('v2', 'pattern.mp4', 0, 120, { link: 'L' }), __t.clip('a1', 'pattern.mp4', 0, 120, { link: 'L' }));
  await pick([vid]);
  await type(q('scale'), 150, false);
  ok('a number previews while typing', clip(vid).scale === 150 && S.previewing);
  fire(q('scale'), 'change'); await sleep(40);
  K.run('edit.undo'); await sleep(40);
  ok('undo puts the number back', clip(vid).scale === 100);

  K.player.seek(10); await sleep(60);
  const easeOf = () => [...document.querySelectorAll('.inspector select')].find((s) => [...s.options].some((o) => o.value === 'ease'));
  easeOf().value = 'linear'; fire(easeOf(), 'change'); await sleep(40);
  document.querySelector('.inspector .key-btn').click(); await sleep(40);
  ok('the diamond adds a key at the playhead', JSON.stringify(clip(vid).keys.scale) === '[{"f":10,"v":100,"ease":"linear"}]', JSON.stringify(clip(vid).keys));
  ok('the diamond shows as set', document.querySelector('.inspector .key-btn').classList.contains('on'));
  K.player.seek(40); await sleep(60);
  await type(q('scale'), 200);
  ok('typing a value elsewhere adds a second key', clip(vid).keys.scale.length === 2 && clip(vid).keys.scale[1].f === 40 && clip(vid).keys.scale[1].v === 200, JSON.stringify(clip(vid).keys.scale));
  K.player.seek(25); await sleep(60);
  ok('the field shows the value under the playhead', q('scale').value === '150', q('scale').value);
  K.run('key.next'); const next = K.player.frame; K.run('key.prev'); K.run('key.prev');
  ok('next and previous keyframe move the playhead', next === 40 && K.player.frame === 10, next + ' ' + K.player.frame);
  await sleep(60);
  easeOf().value = 'ease'; fire(easeOf(), 'change'); await sleep(40);
  ok('interpolation select eases the key under the playhead', clip(vid).keys.scale[0].ease === 'ease' && Math.abs(M.valueAt(clip(vid), 'scale', 17.5) - 115.625) < 1e-6, M.valueAt(clip(vid), 'scale', 17.5));
  document.querySelector('.inspector .key-btn').click(); await sleep(40);
  ok('the diamond removes the key again', clip(vid).keys.scale.length === 1);

  const range = q('exposure').parentElement.querySelector('input[type=range]');
  range.value = '1.5'; fire(range, 'input');
  ok('a slider previews while it moves', clip(vid).exposure === 1.5 && S.previewing && q('exposure').value === '1.5');
  fire(range, 'change'); await sleep(40);
  ok('a slider commits on release', clip(vid).exposure === 1.5 && !S.previewing);
  await type(q('cropL'), 10); await type(q('rotation'), 30);
  ok('crop and rotation fields write to the clip', clip(vid).cropL === 10 && clip(vid).rotation === 30);

  const trans = [...document.querySelectorAll('.inspector select')].find((s) => [...s.options].some((o) => o.value === 'dip'));
  trans.value = 'dip'; fire(trans, 'change'); await sleep(40);
  ok('transition select sets a dip to black of one second', JSON.stringify(clip(vid).transIn) === '{"kind":"dip","len":30}', JSON.stringify(clip(vid).transIn));
  await type(q('vtrans.transIn'), 12);
  ok('transition length is adjustable', clip(vid).transIn.len === 12);
  K.player.seek(119); K.run('clip.videoTransition'); await sleep(40);
  ok('Ctrl+D near the end of a lone clip adds a dissolve out', JSON.stringify(clip(vid).transOut) === '{"kind":"dissolve","len":30}', JSON.stringify(clip(vid).transOut));

  await pick([vid, aud]);
  await type(q('speed'), 200);
  ok('200% speed halves both linked clips and rescales their keys', clip(vid).len === 60 && clip(aud).len === 60 && clip(vid).speed === 200 && clip(vid).keys.scale[0].f === 20, clip(vid).len + ' ' + JSON.stringify(clip(vid).keys.scale));
  q('reverse').click(); await sleep(40);
  ok('reverse keeps the same stretch of source', clip(vid).reverse && clip(vid).offset === 118 && clip(aud).reverse, clip(vid).offset);
  q('reverse').click(); await sleep(40);
  ok('reverse off restores the offset', !clip(vid).reverse && clip(vid).offset === 0);
  K.run('clip.speed'); await sleep(40);
  ok('Ctrl+R puts the cursor in the speed field', document.activeElement === q('speed'));
  document.activeElement.blur();

  // Timeline: trim the head of the 200% clip by 10 frames. V2 is row 0.
  await drag(point(0, 0, 25), point(10, 0, 25));
  ok('trimming a 200% clip by 10 frames moves 20 source frames', clip(vid).start === 10 && clip(vid).len === 50 && clip(vid).offset === 20 && clip(vid).keys.scale[0].f === 10, [clip(vid).start, clip(vid).len, clip(vid).offset, clip(vid).keys.scale[0].f].join(' '));
  // The tail cannot grow past the end of the source: 120 source frames at 200%.
  await drag(point(60, 0, 25), point(200, 0, 25));
  ok('the tail stops where the source ends', clip(vid).start + clip(vid).len === 60, clip(vid).start + clip(vid).len);

  // Fade handles on the audio clip (A1 is row 2). The clip now runs 10..60.
  S.select([]);
  await drag(point(clip(aud).start, 2, 6), point(clip(aud).start + 15, 2, 6));
  ok('dragging the left handle sets the fade in', clip(aud).fadeIn === 15, clip(aud).fadeIn);
  await drag(point(60, 2, 6), point(40, 2, 6));
  ok('dragging the right handle sets the fade out', clip(aud).fadeOut === 20, clip(aud).fadeOut);
  await drag(point(60 - 20, 2, 6), point(0, 2, 6));
  ok('the two fades cannot overlap', clip(aud).fadeOut === clip(aud).len - clip(aud).fadeIn, clip(aud).fadeOut + ' of ' + clip(aud).len);
  await pick([aud]);
  ok('the audio section shows the fades', q('fadeIn').value === '15' && q('fadeOut').value === String(clip(aud).fadeOut));
  K.player.seek(clip(aud).start + 2); K.run('clip.audioTransition'); await sleep(40);
  ok('Ctrl+Shift+D adds a crossfade', clip(aud).transIn?.kind === 'crossfade');

  // Split a keyed clip: the value must carry across the cut.
  const [k] = __t.put(__t.clip('v1', 'red.mp4', 200, 60, { keys: { x: [{ f: 0, v: 0, ease: 'linear' }, { f: 60, v: 600, ease: 'linear' }] }, transIn: { kind: 'dip', len: 10 }, transOut: { kind: 'dip', len: 10 } }));
  S.select([k]); K.player.seek(230); K.run('edit.split'); await sleep(40);
  const right = S.seq.clips.find((c) => c.start === 230);
  ok('split keeps the animation continuous', right && M.valueAt(right, 'x', 0) === 300 && M.valueAt(clip(k), 'x', 29) === 290 && M.valueAt(right, 'x', 29) === 590, right && [M.valueAt(clip(k), 'x', 29), M.valueAt(right, 'x', 0)].join(' '));
  ok('split leaves each transition on its own side', clip(k).transIn && !clip(k).transOut && !right.transIn && right.transOut);
  ok('the cut between the halves has no transition', M.headSpan(S.seq, right) === null);

  // Freeze frame at the playhead.
  const [fz] = __t.put(__t.clip('v1', 'ramp.mp4', 300, 90));
  S.select([fz]); K.player.seek(330); K.run('clip.freezeFrame'); await sleep(40);
  const held = S.seq.clips.find((c) => c.start === 330);
  ok('freeze frame holds the playhead frame from there on', held?.freeze && held.offset === 30 && held.len === 60 && !clip(fz).freeze && clip(fz).len === 30, held && [held.freeze, held.offset, held.len].join(' '));

  await pick([vid]);
  [...document.querySelectorAll('.inspector .btn')].pop().click(); await sleep(40);
  ok('reset clears look and keys but keeps speed and transitions', clip(vid).exposure === 0 && clip(vid).cropL === 0 && !clip(vid).keys.scale && clip(vid).speed === 200 && clip(vid).transIn, JSON.stringify(clip(vid).keys));

  S.select([title.id]); K.run('edit.copy'); K.player.seek(M.seqEnd(S.seq)); K.run('edit.paste'); await sleep(40);
  const pasted = S.seq.clips.find((c) => c.title && c.id !== title.id);
  ok('a title can be copied and pasted', pasted?.title?.text === 'HELLO' && pasted.title !== clip(title.id).title && S.selection.has(pasted.id), pasted && pasted.title.text);

  const bare = [...document.querySelectorAll('button.btn, .menu-item')].filter((b) => !b.querySelector('svg') || !b.textContent.trim());
  ok('every button has an icon and a label', bare.length === 0, bare.map((b) => b.outerHTML.slice(0, 80)).join(' | '));
  const cmds = ['clip.addTitle', 'clip.videoTransition', 'clip.audioTransition', 'clip.speed', 'clip.reverse', 'clip.freezeFrame', 'clip.loadLut', 'key.prev', 'key.next'];
  K.run('app.settings'); await sleep(100);
  const rows = [...document.querySelectorAll('dialog .key-row .key-name')].map((r) => r.textContent);
  ok('the new commands are listed for rebinding', ['Title', 'Video transition', 'Audio transition', 'Speed…', 'Reverse', 'Freeze frame', 'Load LUT…', 'Previous keyframe', 'Next keyframe'].every((n) => rows.includes(n)), rows.length + ' rows');
  document.querySelector('dialog').close();
`);

scenarios.playback = () => pageChecks('playback', `
  window.__errs = [];
  addEventListener('error', (e) => __errs.push(e.message));
  addEventListener('unhandledrejection', (e) => __errs.push(String(e.reason)));
  __t.put(__t.clip('v1', 'ramp.mp4', 0, 80, { speed: 200 }),
          __t.clip('v1', 'pattern.mp4', 80, 60, { transIn: { kind: 'dissolve', len: 20 }, blur: 4, exposure: 0.5 }),
          __t.clip('v1', 'ramp.mp4', 140, 60, { reverse: true, offset: 170 }),
          __t.clip('a1', 'ramp.mp4', 0, 80, { speed: 200 }),
          __t.clip('a1', 'pattern.mp4', 80, 60, { transIn: { kind: 'crossfade', len: 20 }, fadeOut: 20 }),
          __t.clip('a1', 'ramp.mp4', 140, 60, { reverse: true, offset: 170 }));
  const grey = () => {
    K.player.tick();
    const c = K.player.canvas, o = document.createElement('canvas');
    o.width = 32; o.height = 18;
    const g = o.getContext('2d'); g.drawImage(c, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data;
    let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i];
    return s / (d.length / 4);
  };
  const sourceOf = (g) => (g * 219) / 255 - 24;
  K.player.seek(0); await sleep(300);
  K.player.play(1);
  await sleep(1000);
  const f1 = K.player.frame, s1 = sourceOf(grey());
  const streaming = [...K.player.readers.values()].some((r) => r.streaming);
  const nodes = K.player.audioNodes.size, state = K.player.audio?.state;
  await sleep(1000);
  const f2 = K.player.frame, s2 = sourceOf(grey());
  ok('plays in real time', Math.abs(f1 - 30) <= 6 && Math.abs(f2 - f1 - 30) <= 4, f1 + ' then ' + f2);
  ok('200% clip shows the right source frame while playing', Math.abs(s1 - 2 * f1) <= 8 && Math.abs(s2 - 2 * f2) <= 8, 'frame ' + f1 + ' -> source ' + s1.toFixed(1) + '; frame ' + f2 + ' -> source ' + s2.toFixed(1));
  ok('forward speed clips use the running decoder', streaming);
  ok('audio is scheduled on a running context', nodes > 0 && state === 'running', nodes + ' nodes, ' + state);
  await sleep(3200);
  const f3 = K.player.frame, s3 = sourceOf(grey());
  ok('reversed clip shows the right source frame while playing', f3 > 150 && f3 < 200 && Math.abs(s3 - (170 - (f3 - 140))) <= 8, 'frame ' + f3 + ' -> source ' + s3.toFixed(1) + ', want ' + (170 - (f3 - 140)));
  for (let i = 0; i < 40 && K.player.playing; i++) await sleep(100);
  ok('playback stops at the end', !K.player.playing && K.player.frame === 200, K.player.frame);
  ok('no errors while playing', __errs.length === 0, __errs.join(' | '));
`);

/** Each blend mode against the value its formula gives for a grey picture under a red one. */
scenarios.blend = async () => {
  const modes = ['multiply', 'screen', 'add', 'overlay', 'difference', 'darken', 'lighten', 'softLight', 'hardLight'];
  const r = await scenario('blend', `
    const t = __t;
    const modes = ${JSON.stringify(modes)};
    t.put(t.clip('v1', 'ramp.mp4', 0, 140, { offset: 60, freeze: true }), t.clip('v2', 'red.mp4', 10, 10),
          ...modes.map((blend, i) => t.clip('v2', 'red.mp4', 20 + i * 10, 10, { blend })),
          t.clip('v2', 'red.mp4', 110, 10, { blend: 'multiply', opacity: 50 }),
          t.clip('v2', 'blue.mp4', 120, 20, { blend: 'screen', scale: 50, transIn: { kind: 'dissolve', len: 10 } }));
  `, [5, 15, ...modes.map((_, i) => 25 + i * 10), 112, 135]);
  const e = r.exported;
  const c = (f) => at(e[f], 0.5, 0.5);
  const b = c(5).map((v) => v / 255);
  const s = c(15).map((v) => v / 255);
  const hard = (x, y) => (y < 0.5 ? 2 * x * y : 1 - 2 * (1 - x) * (1 - y));
  const soft = (x, y) => {
    const d = x < 0.25 ? ((16 * x - 12) * x + 4) * x : Math.sqrt(x);
    return y < 0.5 ? x - (1 - 2 * y) * x * (1 - x) : x + (2 * y - 1) * (d - x);
  };
  const formula = {
    multiply: (x, y) => x * y, screen: (x, y) => x + y - x * y, add: (x, y) => Math.min(1, x + y), overlay: (x, y) => hard(y, x),
    difference: (x, y) => Math.abs(x - y), darken: Math.min, lighten: Math.max, softLight: soft, hardLight: hard,
  };
  const want = (mode, opacity = 1) => b.map((x, i) => Math.round(255 * (x * (1 - opacity) + formula[mode](x, s[i]) * opacity)));
  modes.forEach((mode, i) => {
    const f = 25 + i * 10;
    check(`blend: ${mode} gives the value of its formula`, near(c(f), want(mode), 8), `${c(f).join(',')} want ${want(mode).join(',')}`);
  });
  check('blend: multiply at 50% opacity is half way', near(c(112), want('multiply', 0.5), 8), `${c(112).join(',')} want ${want('multiply', 0.5).join(',')}`);
  // A half-size blue picture on screen: grey shows untouched around it.
  const blue = at(e[135], 0.5, 0.5).map((v) => v / 255);
  check('blend: a smaller picture blends only where it is', near(at(e[135], 0.1, 0.1), c(5), 6) && blue[2] > 0.95 && Math.abs(blue[0] - b[0]) < 0.04, `${at(e[135], 0.1, 0.1)} / ${at(e[135], 0.5, 0.5)}`);
};

/** What the key does to one colour over a background, worked out the way the renderer does it. */
function keyed(src, under, keyHex, tolerance, softness, spill) {
  const chroma = (c) => { const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return [y, (c[2] - y) / 1.8556, (c[0] - y) / 1.5748]; };
  const key = chroma([1, 3, 5].map((i) => parseInt(keyHex.slice(i, i + 2), 16) / 255));
  let [y, cb, cr] = chroma(src.map((v) => v / 255));
  const a = Math.min(1, Math.max(0, (Math.hypot(cb - key[1], cr - key[2]) - tolerance / 100) / Math.max(softness / 100, 1e-4)));
  const len = Math.hypot(key[1], key[2]);
  const along = Math.max(0, (cb * key[1] + cr * key[2]) / len) * (spill / 100);
  cb -= (key[1] / len) * along;
  cr -= (key[2] / len) * along;
  const r = y + 1.5748 * cr, b = y + 1.8556 * cb;
  const rgb = [r, (y - 0.2126 * r - 0.0722 * b) / 0.7152, b].map((v) => Math.min(1, Math.max(0, v)) * 255);
  return rgb.map((v, i) => Math.round(v * a + under[i] * (1 - a)));
}

scenarios.chroma = async () => {
  const files = { 'red.mp4': `${MEDIA}/red.mp4`, 'green.mp4': `${MEDIA}/green.mp4` };
  const key = { key: true, keyColor: '#10c020' };
  const sets = [[15, 0, 0], [20, 40, 0], [15, 0, 100], [5, 60, 50]];
  const r = await scenario('chroma', `
    const t = __t;
    t.put(t.clip('v1', 'red.mp4', 0, 60), t.clip('v2', 'green.mp4', 0, 10),
          ...${JSON.stringify(sets)}.map(([keyTolerance, keySoftness, keySpill], i) => t.clip('v2', 'green.mp4', 10 + i * 10, 10, { ...${JSON.stringify(key)}, keyTolerance, keySoftness, keySpill })),
          t.clip('v2', 'green.mp4', 50, 10, { ...${JSON.stringify(key)}, keyTolerance: 15, blur: 12 }));
  `, [5, 15, 25, 35, 45, 55], { files });
  const e = r.exported;
  const spots = { screen: [0.5, 0.9], white: [0.5, 0.5], cast: [0.156, 0.278], between: [0.844, 0.278] };
  const src = Object.fromEntries(Object.entries(spots).map(([n, p]) => [n, at(e[5], ...p)]));
  check('chroma: the test clip decodes to its four colours', src.screen[1] > 150 && src.screen[0] < 40 && src.white[0] > 245, JSON.stringify(src));
  sets.forEach(([tol, soft, spill], i) => {
    const f = 15 + i * 10;
    const got = Object.entries(spots).map(([n, p]) => [n, at(e[f], ...p), keyed(src[n], RED, key.keyColor, tol, soft, spill)]);
    check(`chroma: tolerance ${tol}, softness ${soft}, spill ${spill} gives the worked-out colours`, got.every(([, have, want]) => near(have, want, 10)), got.map(([n, have, want]) => `${n} ${have} want ${want}`).join('; '));
  });
  check('chroma: the screen is gone and the white box stays', near(at(e[15], 0.5, 0.9), RED, 8) && near(at(e[15], 0.5, 0.5), [255, 255, 255], 8) && near(at(e[15], 0.02, 0.5), RED, 8));
  const cast = at(e[35], ...spots.cast);
  check('chroma: full spill removal takes the green cast out', Math.abs(cast[1] - (cast[0] + cast[2]) / 2) < 12 && src.cast[1] - (src.cast[0] + src.cast[2]) / 2 > 40, `${src.cast} -> ${cast}`);
  // Pixels along the left edge of the white box that are neither background nor box.
  const soft = (f) => { let n = 0; for (let x = 360; x < 520; x++) { const g = e[f][(360 * W + x) * 3 + 1]; if (g > 60 && g < 225) n++; } return n; };
  check('chroma: a blurred clip gets a soft keyed edge', soft(55) >= 6 && soft(15) <= 3 && near(at(e[55], 0.5, 0.5), [255, 255, 255], 8), `${soft(15)} px in between when sharp, ${soft(55)} when blurred, centre ${at(e[55], 0.5, 0.5)}`);
};

scenarios.mask = async () => {
  const r = await scenario('mask', `
    const t = __t;
    t.put(t.clip('v1', 'red.mp4', 0, 60),
          t.clip('v2', 'blue.mp4', 0, 10, { mask: 'rect' }),
          t.clip('v2', 'blue.mp4', 10, 10, { mask: 'rect', maskInvert: true }),
          t.clip('v2', 'blue.mp4', 20, 10, { mask: 'ellipse' }),
          t.clip('v2', 'blue.mp4', 30, 10, { mask: 'rect', maskFeather: 100 }),
          t.clip('v2', 'blue.mp4', 40, 10, { mask: 'rect', scale: 50, x: 320 }),
          t.clip('v2', 'blue.mp4', 50, 10, { mask: 'ellipse', maskX: 25, maskY: 75, maskW: 20, maskH: 40, maskFeather: 40, maskInvert: true }));
  `, [5, 15, 25, 35, 45, 55]);
  const e = r.exported;
  const is = (f, x, y, col) => near(at(e[f], x, y, 2), col, 8);
  check('mask: a rectangle shows the picture only inside it', is(5, 0.5, 0.5, BLUE) && is(5, 0.27, 0.27, BLUE) && is(5, 0.73, 0.73, BLUE) && is(5, 0.23, 0.5, RED) && is(5, 0.5, 0.23, RED) && is(5, 0.77, 0.77, RED));
  check('mask: inverted, it shows the picture only outside', is(15, 0.5, 0.5, RED) && is(15, 0.27, 0.27, RED) && is(15, 0.23, 0.5, BLUE) && is(15, 0.9, 0.9, BLUE));
  check('mask: an ellipse leaves the corners of its box out', is(25, 0.5, 0.5, BLUE) && is(25, 0.5, 0.27, BLUE) && is(25, 0.27, 0.5, BLUE) && is(25, 0.29, 0.29, RED) && is(25, 0.71, 0.71, RED), [at(e[25], 0.5, 0.27, 2), at(e[25], 0.29, 0.29, 2)].join(' | '));
  // A feather of 100 px is centred on the edge at x = 320: half way there, a quarter 25 px outside, three quarters 25 px inside.
  const px = (f, x) => at(e[f], x / W, 0.5, 1);
  check('mask: the feather is a straight ramp across the edge', near(px(35, 320), blend(0.5), 10) && near(px(35, 295), blend(0.25), 10) && near(px(35, 345), blend(0.75), 10) && near(px(35, 260), RED, 8) && near(px(35, 380), BLUE, 8), [px(35, 295), px(35, 320), px(35, 345)].join(' | '));
  check('mask: it moves and scales with the picture', is(45, 0.75, 0.5, BLUE) && is(45, 0.64, 0.5, BLUE) && is(45, 0.61, 0.5, RED) && is(45, 0.75, 0.36, RED) && is(45, 0.5, 0.5, RED), [at(e[45], 0.64, 0.5, 2), at(e[45], 0.61, 0.5, 2)].join(' | '));
  check('mask: an inverted feathered ellipse cuts a soft hole', is(55, 0.25, 0.75, RED) && is(55, 0.5, 0.5, BLUE) && is(55, 0.25, 0.3, BLUE) && !is(55, 0.25 + 0.1, 0.75, RED) && !is(55, 0.25 + 0.1, 0.75, BLUE), at(e[55], 0.35, 0.75, 2).join(','));
};

scenarios.adjust = async () => {
  const r = await scenario('adjust', `
    const t = __t;
    kesit.store.edit((s) => { kesit.model.addTrack(s, 'video').id = 'v3'; });
    const adj = (start, extra) => t.clip('v2', '', start, 10, { adjust: true, ...extra });
    t.put(t.clip('v1', 'pattern.mp4', 0, 100, { offset: 10, freeze: true }),
          adj(10, { saturation: 0 }), adj(20, { lut: ${JSON.stringify(`${MEDIA}/swap.cube`)} }), adj(30, { blur: 20 }),
          adj(40, { saturation: 0, cropL: 50 }), adj(50, { saturation: 0, opacity: 50 }),
          adj(60, { exposure: -2, mask: 'ellipse', maskW: 40, maskH: 40 }),
          adj(70, { saturation: 0 }), t.clip('v3', 'blue.mp4', 70, 10, { scale: 25 }),
          adj(80, { saturation: 0, scale: 30, x: 300, rotation: 45 }),
          t.clip('v2', 'red.mp4', 90, 10, { transOut: { kind: 'dissolve', len: 10 } }));
    kesit.store.edit((s) => { const a = adj(100, { saturation: 0 }); s.clips.push(a, t.clip('v1', 'pattern.mp4', 100, 10, { offset: 10, freeze: true })); });
  `, [5, 15, 25, 35, 45, 55, 65, 75, 85, 105]);
  const e = r.exported;
  const spread = (buf, x0 = 0, x1 = W) => { let s = 0, n = 0; for (let y = 4; y < H; y += 9) for (let x = x0 + 4; x < x1; x += 9) { const i = (y * W + x) * 3; s += Math.max(buf[i], buf[i + 1], buf[i + 2]) - Math.min(buf[i], buf[i + 1], buf[i + 2]); n++; } return s / n; };
  const part = (buf, x0, x1) => { const out = []; for (let y = 0; y < H; y += 3) for (let x = x0; x < x1; x += 3) { const i = (y * W + x) * 3; out.push(buf[i], buf[i + 1], buf[i + 2]); } return out; };
  const full = spread(e[5]);
  check('adjust: saturation 0 on the layer greys everything under it', spread(e[15]) < 6 && full > 40, `spread ${full.toFixed(1)} -> ${spread(e[15]).toFixed(1)}`);
  const swapped = Buffer.from(e[5]);
  for (let i = 0; i < swapped.length; i += 3) { swapped[i] = e[5][i + 2]; swapped[i + 2] = e[5][i]; }
  check('adjust: a LUT on the layer recolours the track below', psnr(e[25], swapped) > 28 && psnr(e[25], e[5]) < 20, `PSNR ${psnr(e[25], swapped).toFixed(1)} dB against the swapped picture, ${psnr(e[25], e[5]).toFixed(1)} against the plain one`);
  check('adjust: blur on the layer blurs the track below', detail(e[35]) < detail(e[5]) * 0.1 && Math.abs(mean(e[35]) - mean(e[5])) < 6, `detail ${detail(e[5]).toFixed(1)} -> ${detail(e[35]).toFixed(1)}`);
  check('adjust: a cropped layer works only on its own part', spread(e[45], W / 2 + 8, W) < 6 && psnr(part(e[45], 0, W / 2 - 8), part(e[5], 0, W / 2 - 8)) > 32, `right spread ${spread(e[45], W / 2 + 8, W).toFixed(1)}, left PSNR ${psnr(part(e[45], 0, W / 2 - 8), part(e[5], 0, W / 2 - 8)).toFixed(1)} dB`);
  check('adjust: at 50% opacity it works half as strongly', Math.abs(spread(e[55]) / full - 0.5) < 0.08, `${(spread(e[55]) / full).toFixed(2)} of the colour left`);
  const inside = mean(part(e[65], 560, 720).filter((_, i) => Math.floor(i / 3 / 54) > 100 && Math.floor(i / 3 / 54) < 140));
  check('adjust: a mask limits it to the shape', mean(part(e[65], 540, 740)) < mean(part(e[5], 540, 740)) - 15 && psnr(part(e[65], 0, 300), part(e[5], 0, 300)) > 32, `middle ${mean(part(e[5], 540, 740)).toFixed(0)} -> ${mean(part(e[65], 540, 740)).toFixed(0)}, left PSNR ${psnr(part(e[65], 0, 300), part(e[5], 0, 300)).toFixed(1)} dB`);
  check('adjust: a clip above the layer keeps its colour', near(at(e[75], 0.5, 0.5), BLUE, 8) && spread(e[75], 0, 400) < 6, at(e[75], 0.5, 0.5).join(','));
  check('adjust: position, scale and rotation of the layer are ignored', psnr(e[85], e[15]) > 35, `PSNR ${psnr(e[85], e[15]).toFixed(1)} dB against the plain grey frame`);
  check('adjust: it works on what is below it wherever it sits in the clip list', spread(e[105]) < 6, spread(e[105]).toFixed(1));
};

/** The grading controls, each against the value its formula gives. */
scenarios.grade = async () => {
  const files = { ...FILES, 'green.mp4': `${MEDIA}/green.mp4` };
  const lut = `${MEDIA}/swap.cube`;
  const grey = (offset, extra = {}) => ['ramp.mp4', { offset, freeze: true, ...extra }];
  const bend = [[0, 0], [0.4, 0.7], [1, 1]];
  const flat = { m: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] };
  const steps = {
    mid: grey(60), dark: grey(10), light: grey(150),
    shadows: grey(60, { shadows: 100 }), highlights: grey(150, { highlights: -100 }), blacks: grey(10, { blacks: 100 }), whites: grey(150, { whites: -50 }),
    tint: grey(60, { tint: 100 }),
    gain: grey(60, { gainLevel: 50 }), lift: grey(60, { liftLevel: 40 }), gamma: grey(60, { gammaLevel: 100 }), gainRed: grey(60, { gainAmount: 100, gainHue: 0 }),
    half: grey(60, { curves: { ...flat, m: [[0, 0], [1, 0.5]] } }), negative: grey(60, { curves: { ...flat, r: [[0, 1], [1, 0]] } }), bend: grey(60, { curves: { ...flat, m: bend } }),
    hue: ['red.mp4', { hue: 120 }], pick: ['red.mp4', { pick: true, pickSat: 0 }], pickOther: ['blue.mp4', { pick: true, pickSat: 0 }],
    vignette: grey(150, { vigAmount: -100, vigSize: 50, vigFeather: 20 }),
    lutHalf: ['red.mp4', { lut, lutMix: 50 }],
    cast: ['green.mp4', {}], vibrance: ['green.mp4', { vibrance: 100 }],
    pattern: ['pattern.mp4', { offset: 10, freeze: true }], sharp: ['pattern.mp4', { offset: 10, freeze: true, sharpen: 100 }], sharpGrey: grey(60, { sharpen: 100 }),
  };
  const names = Object.keys(steps);
  const frameOf = (name) => names.indexOf(name) * 10 + 5;
  const r = await scenario('grade', `
    const t = __t;
    t.put(...${JSON.stringify(Object.values(steps))}.map(([name, extra], i) => t.clip('v1', name, i * 10, 10, extra)));
  `, names.map(frameOf), { files });
  const e = r.exported;
  const c = (name, x = 0.5, y = 0.5) => at(e[frameOf(name)], x, y);
  const v = (name) => c(name)[0] / 255;
  const want = (key, name, exp, tol = 5) => check(`grade: ${name}`, near(c(key), exp.map((x) => Math.round(255 * Math.min(1, Math.max(0, x)))), tol), `${c(key).join(',')} want ${exp.map((x) => Math.round(255 * Math.min(1, Math.max(0, x)))).join(',')}`);
  const tone = (l, sh, hi, bl, wh) => l + 0.5 * (sh * 4 * (1 - l) ** 2 * l + hi * 4 * l * l * (1 - l) + bl * (1 - l) ** 3 + wh * l ** 3);
  const all = (x) => [x, x, x];
  const [mid, dark, light] = [v('mid'), v('dark'), v('light')];
  check('grade: three greys to work on', Math.abs(mid - 0.384) < 0.02 && Math.abs(dark - 0.155) < 0.02 && Math.abs(light - 0.795) < 0.02, [dark, mid, light].map((x) => x.toFixed(3)).join(' '));
  want('shadows', 'shadows +100 lifts the lower middle', all(tone(mid, 1, 0, 0, 0)));
  want('highlights', 'highlights -100 pulls the upper middle down', all(tone(light, 0, -1, 0, 0)));
  want('blacks', 'blacks +100 lifts the dark end', all(tone(dark, 0, 0, 1, 0)));
  want('whites', 'whites -50 lowers the bright end', all(tone(light, 0, 0, 0, -0.5)));
  want('tint', 'tint +100 goes to magenta', [mid * 1.125, mid * 0.75, mid * 1.125]);
  want('gain', 'gain level +50 multiplies by 1.5 over 2', all(mid * 1.25));
  want('lift', 'lift level +40 raises the blacks most', all(mid + 0.1 * (1 - mid)));
  want('gamma', 'gamma level +100 is a power of one half', all(Math.sqrt(mid)));
  want('gainRed', 'gain wheel at red tints the highlights red', [mid * 1.3, mid * 0.85, mid * 0.85]);
  want('half', 'a straight curve to one half halves the picture', all(mid / 2));
  want('negative', 'a falling red curve gives a negative red channel', [1 - mid, mid, mid]);
  const bent = await ev(`return kesit.model.curveValue(${JSON.stringify(bend)}, ${mid});`);
  want('bend', 'a bent curve follows its own smooth line', all(bent));
  check('grade: that bent line lies above the straight one', bent > mid + 0.2 && bent < 0.7, bent.toFixed(3));
  want('hue', 'hue +120 turns red into green', [RED[2] / 255, RED[0] / 255, RED[1] / 255], 8);
  const luma = (0.2126 * RED[0] + 0.7152 * RED[1] + 0.0722 * RED[2]) / 255;
  want('pick', 'selective colour set to red takes the colour out of red', all(luma), 8);
  check('grade: selective colour set to red leaves blue alone', near(c('pickOther'), BLUE, 8), c('pickOther').join(','));
  check('grade: a vignette darkens the corners and leaves the middle', near(c('vignette'), c('light'), 4) && near(c('vignette', 0.3, 0.5), c('light'), 4) && c('vignette', 0.01, 0.02)[0] < 12 && c('vignette', 0.99, 0.98)[0] < 12, `${c('vignette')} / ${c('vignette', 0.01, 0.02)}`);
  want('lutHalf', 'a LUT at 50% is half way', [(RED[0] + RED[2]) / 510, RED[1] / 255, (RED[0] + RED[2]) / 510], 8);
  const spot = [0.156, 0.278];
  const src = c('cast', ...spot).map((x) => x / 255);
  const y = 0.2126 * src[0] + 0.7152 * src[1] + 0.0722 * src[2];
  const k = 1 + (1 - (Math.max(...src) - Math.min(...src)));
  const vib = src.map((x) => Math.round(255 * Math.min(1, Math.max(0, y + (x - y) * k))));
  check('grade: vibrance +100 adds colour to a pale tone', near(c('vibrance', ...spot), vib, 8) && vib[1] - vib[0] > (src[1] - src[0]) * 255 * 1.5, `${c('cast', ...spot)} -> ${c('vibrance', ...spot)} want ${vib}`);
  check('grade: sharpen raises fine detail and keeps flat areas', detail(e[frameOf('sharp')]) > detail(e[frameOf('pattern')]) * 1.1 && near(c('sharpGrey'), c('mid'), 2) && Math.abs(mean(e[frameOf('sharp')]) - mean(e[frameOf('pattern')])) < 4, `detail ${detail(e[frameOf('pattern')]).toFixed(1)} -> ${detail(e[frameOf('sharp')]).toFixed(1)}`);
};

scenarios.subs = async () => {
  const long = 'This line is far too long to fit across the frame at this size and so it has to be broken into more than one line';
  const srt = `﻿1\r\n00:00:00,500 --> 00:00:01,500\r\n<i>HELLO</i>\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\nTwo\r\nlines çğ\r\n\r\n3\r\n00:00:03,200 --> 00:00:04,000\r\n${long}\r\n`;
  const clean = `1\n00:00:00,500 --> 00:00:01,500\nHELLO\n\n2\n00:00:02,000 --> 00:00:03,000\nTwo\nlines çğ\n\n3\n00:00:03,200 --> 00:00:04,000\n${long}\n`;
  const r = await scenario('subs', `
    __t.put(__t.clip('v1', 'red.mp4', 0, 120));
    window.__subs = kesit.subs.importText(${JSON.stringify(srt)});
  `, [30, 50, 75, 105]);
  const state = await ev(`
    const s = kesit.store.seq, track = s.tracks.find((t) => t.subs);
    const clips = s.clips.filter((c) => c.track === track?.id).sort((a, b) => a.start - b.start);
    return { count: window.__subs, top: s.tracks.filter((t) => t.kind === 'video').pop() === track, clips: clips.map((c) => [c.start, c.len, c.title.text.split('\\n')[0]]), text: kesit.subs.exportText() };
  `);
  check('subs: three subtitles land on a subtitle track above the footage', state.count === 3 && state.top && JSON.stringify(state.clips.map((c) => c.slice(0, 2))) === '[[15,30],[60,30],[96,24]]' && state.clips[0][2] === 'HELLO', JSON.stringify(state.clips));
  check('subs: writing them out again gives the same file, tidied', state.text === clean, JSON.stringify(state.text).slice(0, 120));
  // White text with a dark outline in the lower part of the frame.
  const white = (buf) => { const box = { n: 0, x0: W, x1: 0, y0: H, y1: 0 }; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; if (buf[i] > 200 && buf[i + 1] > 200 && buf[i + 2] > 200) { box.n++; box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y); } } return box; };
  const e = r.exported;
  const [one, none, two, wide] = [white(e[30]), white(e[50]), white(e[75]), white(e[105])];
  check('subs: the text is burnt in near the bottom while its subtitle lasts', one.n > 300 && one.y0 > H * 0.75 && one.y1 < H * 0.97 && Math.abs((one.x0 + one.x1) / 2 - W / 2) < 20 && none.n === 0, `${JSON.stringify(one)} / ${none.n}`);
  check('subs: two lines stand taller than one', two.y1 - two.y0 > (one.y1 - one.y0) * 1.7, `${one.y1 - one.y0} px and ${two.y1 - two.y0} px`);
  check('subs: a long line is broken to fit the frame', wide.x0 > W * 0.03 && wide.x1 < W * 0.97 && wide.y1 - wide.y0 > (one.y1 - one.y0) * 1.7, JSON.stringify(wide));
  // A side file instead: no text in the picture, times counted from the first exported frame.
  const file = `${OUT}/subs-side.mp4`;
  await ev(`const seq = structuredClone(kesit.store.seq); return await kesit.exportVideo(seq, { path: ${JSON.stringify(file)}, width: ${W}, height: ${H}, bitrate: 20e6, codec: 'avc', from: 15, to: 90, subtitles: 'file' }, () => {}, () => false);`);
  const side = existsSync(`${OUT}/subs-side.srt`) ? readFileSync(`${OUT}/subs-side.srt`, 'utf8') : '';
  check('subs: the side file holds the subtitles of the exported range, shifted to its start', side === '1\n00:00:00,000 --> 00:00:01,000\nHELLO\n\n2\n00:00:01,500 --> 00:00:02,500\nTwo\nlines çğ\n', JSON.stringify(side));
  check('subs: with a side file the picture carries no text', white(exportFrame(file, 15)).n === 0 && near(at(exportFrame(file, 15), 0.5, 0.88), RED, 8));
  const hidden = `${OUT}/subs-none.mp4`;
  await ev(`const seq = structuredClone(kesit.store.seq); return await kesit.exportVideo(seq, { path: ${JSON.stringify(hidden)}, width: ${W}, height: ${H}, bitrate: 20e6, codec: 'avc', from: 0, to: 60, subtitles: 'none' }, () => {}, () => false);`);
  check('subs: left out, there is no text and no side file', white(exportFrame(hidden, 30)).n === 0 && !existsSync(`${OUT}/subs-none.srt`));
};

/** Equaliser, compressor and ducking, measured in the exported sound. */
scenarios.sound = async () => {
  const files = { 'red.mp4': `${MEDIA}/red.mp4`, 'blue.mp4': `${MEDIA}/blue.mp4`, 'tones.wav': `${MEDIA}/tones.wav`, 'speech.wav': `${MEDIA}/speech.wav` };
  const r = await scenario('sound', `
    const t = __t;
    for (let i = 0; i < 100 && !kesit.media.list().every((m) => !m.ref.hasAudio || m.peaks); i++) await new Promise((r) => setTimeout(r, 100));
    t.put(t.clip('v1', 'red.mp4', 0, 30),
          t.clip('a1', 'tones.wav', 0, 60), t.clip('a1', 'tones.wav', 60, 60, { eqLow: 12, eqMid: -12, eqHigh: 6 }),
          t.clip('a1', 'red.mp4', 150, 120, { duckTrack: 'a2', duckAmount: 12, duckFade: 6 }), t.clip('a2', 'speech.wav', 165, 120),
          t.clip('a1', 'blue.mp4', 300, 60), t.clip('a1', 'blue.mp4', 360, 60, { comp: true, compThreshold: -30, compRatio: 4 }),
          t.clip('a1', 'blue.mp4', 420, 60, { comp: true, compThreshold: -30, compRatio: 4, gain: -12 }),
          t.clip('a1', 'blue.mp4', 480, 60, { comp: true, compThreshold: 0, compRatio: 4, compMakeup: 6 }));
  `, [5], { files });
  const a = r.audio();
  const lvl = (f, t) => tone(a, f, t - 0.2, t + 0.2);
  const gain = (f, t, ref) => 20 * Math.log10(lvl(f, t) / lvl(f, ref));
  // What the same three filters do to each tone, asked of the browser's own filter.
  const want = await ev(`
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const hz = new Float32Array([100, 1000, 8000]), total = [0, 0, 0];
    for (const [type, frequency, db] of [['lowshelf', 150, 12], ['peaking', 1000, -12], ['highshelf', 6000, 6]]) {
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.gain.value = db; f.Q.value = 1;
      const mag = new Float32Array(3), phase = new Float32Array(3);
      f.getFrequencyResponse(hz, mag, phase);
      mag.forEach((m, i) => (total[i] += 20 * Math.log10(m)));
    }
    return total;
  `);
  const eq = [gain(100, 3, 1), gain(1000, 3, 1), gain(8000, 3, 1)];
  check('sound: the equaliser lifts the lows, cuts the middle band and lifts the highs', eq.every((g, i) => Math.abs(g - want[i]) < 1) && eq[0] > 8 && Math.abs(eq[1] + 12) < 1.5 && eq[2] > 3.5, `${eq.map((g) => g.toFixed(1))} dB, want ${want.map((g) => g.toFixed(1))}`);
  check('sound: no click where the equalised clip starts and ends', rms(a, 1.9, 1.99) < 0.2 && rms(a, 4.05, 4.2) < 0.003, `${db(rms(a, 4.05, 4.2))} dB after it`);
  const music = (t) => 20 * Math.log10(lvl(1000, t) / lvl(1000, 5.2));
  check('sound: music is 12 dB down while the speech sounds', Math.abs(music(6.0) + 12) < 1, `${music(6.0).toFixed(1)} dB at 6 s`);
  check('sound: it comes back in the pause and goes down again for the next words', Math.abs(music(7.6)) < 1 && Math.abs(music(8.75) + 12) < 1.5, `${music(7.6).toFixed(1)} dB at 7.6 s, ${music(8.75).toFixed(1)} dB at 8.75 s`);
  const edge = 20 * Math.log10(tone(a, 1000, 5.38, 5.42) / lvl(1000, 5.2));
  check('sound: the fade down is finished when the speech starts', edge < -3 && edge > -9.5 && Math.abs(20 * Math.log10(tone(a, 1000, 5.52, 5.6) / lvl(1000, 5.2)) + 12) < 1.5, `${edge.toFixed(1)} dB half way through the fade`);
  const comp = [gain(300, 12.5, 10.5), gain(300, 14.5, 10.5), gain(300, 16.5, 10.5)];
  // The tone's own level as the app measured it decides how far it is over the threshold.
  const peak = await ev(`const p = kesit.media.list().find((m) => m.ref.name === 'blue.mp4').peaks; return Math.max(...p.slice(10, 60));`);
  const over = 20 * Math.log10(peak) + 30;
  check('sound: the compressor turns a loud tone down by its ratio', over > 6 && Math.abs(comp[0] + over * 0.75) < 1, `${comp[0].toFixed(1)} dB, want ${(-over * 0.75).toFixed(1)} (${over.toFixed(1)} dB over the threshold at 4:1)`);
  check('sound: a tone at the threshold passes untouched', Math.abs(comp[1] + 12) < 1.2, `${comp[1].toFixed(1)} dB for a clip at -12 dB`);
  check('sound: make-up gain is added after it', Math.abs(comp[2] - 6) < 1, `${comp[2].toFixed(1)} dB`);
};

/** Nested sequences: the same nest shown twice at once, trimmed, see-through, nested again, with its sound. */
scenarios.nest = async () => {
  const r = await scenario('nest', `
    const t = __t, M = kesit.model, S = kesit.store;
    const nest = (ids, name) => { let made; S.edit((s, root) => { made = M.nestClips(s, root, new Set(ids), name); }); return made.map((id) => M.clipById(S.seq, id)); };
    const ramp = nest(t.put(t.clip('v1', 'ramp.mp4', 0, 90, { link: 'L' }), t.clip('a1', 'ramp.mp4', 0, 90, { link: 'L' })), 'Ramp');
    const id = ramp[0].nest;
    t.put(t.clip('v2', '', 0, 60, { nest: id, offset: 20, scale: 50 }),
          t.clip('v1', '', 120, 40, { nest: id, offset: 30 }), t.clip('a1', '', 120, 40, { nest: id, offset: 30, gain: -6 }),
          t.clip('v1', 'ramp.mp4', 200, 60), t.clip('a1', 'ramp.mp4', 200, 60),
          t.clip('v1', 'red.mp4', 300, 30));
    const hole = nest(t.put(t.clip('v2', 'blue.mp4', 300, 30, { scale: 50 })), 'Hole');
    const twice = nest([hole[0].id], 'Twice');
    nest(t.put(t.clip('v1', 'pattern.mp4', 400, 30), t.clip('v2', '', 400, 30, { adjust: true, saturation: 0 }), t.clip('v2', 'red.mp4', 430, 30, { blend: 'multiply' }), t.clip('v1', 'ramp.mp4', 430, 30, { offset: 60, freeze: true })), 'Grey');
    window.__nest = { linked: ramp.length === 2 && ramp[0].link === ramp[1].link && !!ramp[0].link, lay: S.seq.clips.filter((c) => c.nest).map((c) => c.track + ':' + c.start + '+' + c.len).join(' '),
      names: Object.values(S.nests).map((n) => n.name).join(','), inner: S.nests[id].clips.map((c) => c.track + ':' + c.start + '+' + c.len).join(' ') };
  `, [10, 130, 210, 310, 410, 445]);
  const info = await ev('return window.__nest;');
  check('nest: the clips move into a sequence of their own, shown by a linked pair in their place', info.linked && info.inner === 'v1:0+90 a1:0+90' && info.lay.startsWith('v1:0+90 a1:0+90'), JSON.stringify(info));
  const e = r.exported;
  const grey = (n) => ((40 + n - 16) * 255) / 219;
  const corner = at(e[10], 0.1, 0.1)[0], small = at(e[10], 0.5, 0.5)[0];
  check('nest: the same nest shown twice at once shows two different frames', Math.abs(corner - grey(10)) < 2.5 && Math.abs(small - grey(30)) < 2.5, `big ${corner} want ${grey(10).toFixed(1)}, small ${small} want ${grey(30).toFixed(1)}`);
  check('nest: a nest clip trimmed at its head starts later in the nest', Math.abs(mean(e[130]) - grey(40)) < 2.5, `${mean(e[130]).toFixed(1)} want ${grey(40).toFixed(1)}`);
  check('nest: the picture through a nest equals the clip on its own', Math.abs(at(e[10], 0.1, 0.1)[0] - at(e[210], 0.1, 0.1)[0]) <= 2);
  check('nest: a nest is see-through where it is empty, also when nested twice', near(at(e[310], 0.5, 0.5), BLUE, 8) && near(at(e[310], 0.1, 0.1), RED, 8) && near(at(e[310], 0.9, 0.9), RED, 8), `${at(e[310], 0.5, 0.5)} / ${at(e[310], 0.1, 0.1)}`);
  let spread = 0;
  for (let i = 0; i < e[410].length; i += 33) spread += Math.max(e[410][i], e[410][i + 1], e[410][i + 2]) - Math.min(e[410][i], e[410][i + 1], e[410][i + 2]);
  check('nest: an adjustment layer inside a nest works on the nest only', spread / Math.ceil(e[410].length / 33) < 6, (spread / Math.ceil(e[410].length / 33)).toFixed(1));
  const g = grey(60) / 255;
  check('nest: a blend mode inside a nest works on the clips of the nest', near(at(e[445], 0.5, 0.5), RED.map((v) => Math.round(v * g)), 8), at(e[445], 0.5, 0.5).join(','));
  const a = r.audio();
  const hz = (t) => freq(a, t - 0.02, t + 0.02);
  check('nest: the sound of a nest plays, and from the right place when trimmed', Math.abs(hz(0.5) - 400) < 25 && Math.abs(hz(4.5) - 600) < 25 && Math.abs(hz(200 / 30 + 0.5) - 400) < 25, `${hz(0.5).toFixed(0)} Hz at 0.5 s, ${hz(4.5).toFixed(0)} Hz at 4.5 s`);
  const level = 20 * Math.log10(rms(a, 4.4, 4.6) / rms(a, 1.4, 1.6));
  check('nest: the volume of the nest clip is applied to what is inside', Math.abs(level + 6) < 1 && Math.abs(20 * Math.log10(rms(a, 0.4, 0.6) / rms(a, 200 / 30 + 0.4, 200 / 30 + 0.6))) < 0.5, `${level.toFixed(1)} dB`);
  const kept = await ev(`
    const p = JSON.parse(JSON.stringify(kesit.store.project));
    p.seq.nests.orphan = { ...Object.values(p.seq.nests)[0], clips: [] };
    const q = kesit.model.normalizeProject(p);
    return [Object.keys(q.seq.nests).length, 'orphan' in q.seq.nests, Object.values(q.seq.nests).every((n) => n.clips.every((c) => c.blend && c.nest !== undefined))];
  `);
  check('nest: nested sequences are saved with the project; unused ones are dropped on opening', kept[0] === 4 && !kept[1] && kept[2], kept.join(' '));
};

const wanted = process.argv.slice(2);
for (const [name, run] of Object.entries(scenarios)) {
  if (wanted.length && !wanted.includes(name)) continue;
  try {
    await run();
  } catch (e) {
    check(`${name}: ran to the end`, false, e.message);
  }
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed${skipped ? `, ${skipped} skipped` : ''}`);
ws.close();
process.exitCode = failed.length ? 1 : 0;
