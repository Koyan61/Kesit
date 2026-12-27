// Checks how the built program starts: the command-line export with its exit codes and log, opening a project from
// Windows, the single window and what closing it does to an autosave. Works on copies and a profile of its own.
//   node --experimental-websocket tools/qa-cli.mjs [path to kesit.exe]
// Needs a release build and the clips that tools/check.mjs makes.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exe = resolve(process.argv[2] ?? `${ROOT}/src-tauri/target/release/kesit.exe`);
const MEDIA = `${ROOT}/test-media/check`.split('\\').join('/');
const DIR = `${ROOT}/test-media/cli`;
const PORT = '9352';
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });

let failed = 0;
function check(name, pass, detail = '') {
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  [${typeof detail === 'string' ? detail : JSON.stringify(detail)}]`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: `${DIR}/profile` };
const start = (args, extra = {}) => {
  const child = spawn(exe, args, { env: { ...env, ...extra }, cwd: DIR });
  let text = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (text += d));
  const done = new Promise((r) => child.on('exit', (code) => r({ code, text })));
  return { child, done };
};
const windowDo = (child, what) => new Promise((r) => spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `${ROOT}/tools/window.ps1`, child.pid, what]).on('exit', r));
/** Starts the program with a window on the second screen and connects to its page. */
async function open(args, port, profile) {
  const app = start(args, { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, WEBVIEW2_USER_DATA_FOLDER: profile });
  void windowDo(app.child, 'park');
  const { connect } = await import('./cdp.mjs');
  let page;
  for (let i = 0; i < 60 && !page; i++) { await sleep(300); page = await connect(port).catch(() => null); }
  return { ...app, page };
}
const run = (...args) => start(args, { WEBVIEW2_USER_DATA_FOLDER: `${DIR}/export-profile` }).done;

function project(name, media, clips, extra = {}) {
  const base = { offset: 0, link: null };
  writeFileSync(`${DIR}/${name}.kesit`, JSON.stringify({
    app: 'kesit', format: 1,
    media: media.map((path, i) => ({ id: `m${i}`, name: path.split('/').pop(), path, kind: 'video', duration: 4, width: 1280, height: 720, fps: 30, hasVideo: true, hasAudio: true })),
    seq: { width: 1280, height: 720, fps: 30, autoSize: false, inPoint: null, outPoint: null,
      tracks: [{ id: 'v1', kind: 'video', muted: false }, { id: 'a1', kind: 'audio', muted: false }],
      clips: clips.map((c, i) => ({ id: `c${i}`, ...base, ...c })), ...extra },
  }));
  return `${DIR}/${name}.kesit`;
}
const both = [{ track: 'v1', media: 'm0', start: 0, len: 60 }, { track: 'a1', media: 'm0', start: 0, len: 60 }];
const good = project('good one', [`${MEDIA}/pattern.mp4`], both);
const missing = project('missing', [`${MEDIA}/not-there.mp4`], both);
const long = project('long', [`${MEDIA}/pattern.mp4`], Array.from({ length: 2000 }, (_, i) => ({ track: 'v1', media: 'm0', start: i * 100, len: 100 })));
const probe = (file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames', '-of', 'csv=p=0', file]).toString().trim();

async function exportsWork() {
  const [ok, tall, gone, type, option, none, over] = await Promise.all([
    run('export', good, 'plain.mp4'), run('export', good, `${DIR}/tall.mp4`, '--size', '1080x1920', '--mbps', '20', '--log', `${DIR}/tall log.txt`),
    run('export', missing, `${DIR}/missing.mp4`), run('export', good, `${DIR}/a.avi`), run('export', good, `${DIR}/a.mp4`, '--fast', '1'),
    run('export', `${DIR}/nothing.kesit`, `${DIR}/a.mp4`), run('export', good, `${MEDIA}/pattern.mp4`, '--log', `${DIR}/over.log`),
  ]);
  check('export makes the video and ends with 0', ok.code === 0 && existsSync(`${DIR}/plain.mp4`) && probe(`${DIR}/plain.mp4`) === '1280,720,60', [ok, existsSync(`${DIR}/plain.mp4`) && probe(`${DIR}/plain.mp4`)]);
  const log = existsSync(`${DIR}/plain.log`) ? readFileSync(`${DIR}/plain.log`, 'utf8') : '';
  check('the log beside it has progress and the end', log.includes('progress 50%') && log.includes('done') && log.trim() === ok.text.trim(), log);
  check('size, bitrate and log options', tall.code === 0 && probe(`${DIR}/tall.mp4`) === '1080,1920,60' && readFileSync(`${DIR}/tall log.txt`, 'utf8').includes('20 Mbps'), tall);
  check('missing media: ends with 3, names the file, makes no video', gone.code === 3 && gone.text.includes('not-there.mp4') && !existsSync(`${DIR}/missing.mp4`), gone);
  check('wrong arguments end with 2 and a message', [type, option, none].every((r) => r.code === 2 && r.text.length > 20), [type.code, option.code, none.code]);
  check('a video never replaces a source of the project', over.code === 1 && statSync(`${MEDIA}/pattern.mp4`).size > 10_000, over);
}

async function timeCap() {
  const at = Date.now();
  const r = await run('export', long, `${DIR}/long.mp4`, '--minutes', '1');
  check('an export that takes too long ends with 4 and leaves nothing behind', r.code === 4 && !existsSync(`${DIR}/long.mp4`) && !existsSync(`${DIR}/long.mp4.part`), [r.code, Date.now() - at, r.text.split('\n').slice(-2)]);
}

async function oneWindow() {
  const second = project('second', [`${MEDIA}/red.mp4`], both);
  const first = await open([good], PORT, env.WEBVIEW2_USER_DATA_FOLDER);
  const { page } = first;
  const title = async (part) => {
    for (let i = 0; i < 40; i++) { if ((await page.ev('return document.title;')).includes(part)) return true; await sleep(150); }
    return false;
  };
  check('a project given at the start opens', await title('good one.kesit'), await page.ev('return document.title;'));
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await start([second]).done).code);
  check('a second project goes to the window that is open', await title('second.kesit') && codes.every((c) => c === 0), codes);
  for (let i = 0; i < 3; i++) codes.push((await start([]).done).code);
  const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((p) => p.type === 'page').length;
  check('six more starts end at once and leave one window', codes.length === 6 && codes.every((c) => c === 0) && pages === 1 && first.child.exitCode === null, [codes, pages]);
  // Handing over a project while there are unsaved changes asks once and keeps the work on Cancel.
  await page.click(...(await page.ev("const r = document.querySelector('.track-header .name').getBoundingClientRect(); return [r.left + 9, r.top + 9];")));
  for (let i = 0; i < 3; i++) await start([good]).done;
  await sleep(700);
  const dialogs = await page.ev("return document.querySelectorAll('dialog[open]').length;");
  await page.key('Escape');
  await sleep(300);
  check('unsaved changes: asks once, and Escape keeps the project', dialogs === 1 && await title('second.kesit'), [dialogs, await page.ev('return document.title;')]);
  page.close();
  first.child.kill();
  await first.done;
}

/** An autosave left by a crash goes away only when it was restored or deleted on purpose. */
async function autosaves() {
  const UNTITLED = `${process.env.APPDATA}/com.bakkal.kesit/untitled.kesit.autosave`;
  const untitled = existsSync(UNTITLED) && readFileSync(UNTITLED, 'utf8');
  const one = async (name, port, leftover, steps, kept, saved = false) => {
    const file = project(name, [`${MEDIA}/pattern.mp4`], both);
    const backup = `${file}.autosave`;
    const before = readFileSync(file, 'utf8');
    if (leftover) writeFileSync(backup, before.replace('"start":0', '"start":30'));
    const { page, child, done } = await open([file], port, `${DIR}/profile-${name}`);
    const asked = async (n) => {
      for (let i = 0; i < 60; i++) { if (await page.ev("return document.querySelectorAll('dialog[open]').length;") === n) return; await sleep(150); }
      throw new Error(`${name}: expected ${n} open questions`);
    };
    const answer = (n) => page.ev(`document.querySelectorAll('dialog[open] footer button')[${n}].click();`);
    const close = () => windowDo(child, 'close');
    await steps({ page, asked, answer, close, backup });
    const ended = await Promise.race([done.then(() => true), sleep(8000).then(() => false)]);
    page.close();
    if (!ended) child.kill();
    check(`autosave, ${name}: ${kept ? 'kept' : 'removed'}, and the window closes`, ended && existsSync(backup) === kept && (readFileSync(file, 'utf8') !== before) === saved, [ended, existsSync(backup)]);
  };
  const write = async (a) => {
    for (let i = 0; i < 60 && !(await a.page.ev("return document.title.includes('written') && !!document.querySelector('.track-header .name');")); i++) await sleep(200);
    await a.page.click(...(await a.page.ev("const r = document.querySelector('.track-header .name').getBoundingClientRect(); return [r.left + 9, r.top + 9];")));
    for (let i = 0; i < 80 && !existsSync(a.backup); i++) await sleep(500);
    if (!existsSync(a.backup)) throw new Error('no autosave was written');
  };
  await Promise.all([
    one('closed at the question', 9353, true, async (a) => { await a.asked(1); await a.close(); }, true),
    one('question dismissed', 9354, true, async (a) => { await a.asked(1); await a.page.key('Escape'); await a.asked(0); await sleep(800); await a.close(); }, true),
    one('deleted at the question', 9355, true, async (a) => { await a.asked(1); await a.answer(0); await a.asked(0); await sleep(800); await a.close(); }, false),
    one('restored, then discarded', 9356, true, async (a) => { await a.asked(1); await a.answer(1); await a.asked(0); await sleep(800); await a.close(); await a.asked(1); await a.answer(1); }, false),
    one('written in this session, then discarded', 9357, false, async (a) => {
      await write(a);
      await a.close(); await a.asked(1); await a.answer(1);
    }, false),
    one('written in this session, then saved', 9358, false, async (a) => {
      await write(a);
      await a.page.key('Ctrl+KeyS'); await sleep(1000);
      if (existsSync(a.backup)) throw new Error('the autosave is still there after saving');
      await a.close();
    }, false, true),
  ]);
  check('autosave: the one of an unsaved project is left alone', !untitled || (existsSync(UNTITLED) && readFileSync(UNTITLED, 'utf8') === untitled), untitled ? '' : 'there was none');
}

const parts = { export: exportsWork, time: timeCap, window: oneWindow, autosave: autosaves };
const wanted = process.argv.slice(3);
await Promise.all(Object.entries(parts).filter(([n]) => !wanted.length || wanted.includes(n)).map(([n, f]) => f().catch((e) => check(`${n}: ran to the end`, false, e.message))));
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
