// Talks to the running desktop app: runs JavaScript in it, takes screenshots and sends real mouse and key input.
// Start the app with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223, then:
//   node --experimental-websocket tools/cdp.mjs eval "return document.title"
//   node --experimental-websocket tools/cdp.mjs evalfile script.js
//   node --experimental-websocket tools/cdp.mjs shot out.png
//   node --experimental-websocket tools/cdp.mjs key Ctrl+KeyK
//   node --experimental-websocket tools/cdp.mjs click 400 300
//   node --experimental-websocket tools/cdp.mjs drag 400 300 600 300 [Ctrl+Shift]
// Other scripts import connect() and use the same calls.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PORT = process.env.CDP_PORT ?? '9223';
const TIMEOUT_MS = 240_000;

const VK = {
  Space: 32, Delete: 46, Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35,
  Enter: 13, Escape: 27, Tab: 9, Comma: 188, Period: 190, Equal: 187, Minus: 189, Backslash: 220, Slash: 191,
  BracketLeft: 219, BracketRight: 221, Semicolon: 186, Quote: 222, Backquote: 192,
};
const KEY_TEXT = { Space: ' ', Comma: ',', Period: '.', Equal: '=', Minus: '-', Backslash: '\\', Slash: '/', Enter: '\r' };
const MOD_BITS = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 };

const modBits = (mods = '') => mods.split('+').filter(Boolean).reduce((bits, m) => bits | (MOD_BITS[m] ?? 0), 0);

function keyInfo(code) {
  if (/^Key[A-Z]$/.test(code)) return { vk: code.charCodeAt(3), key: code[3].toLowerCase(), text: code[3].toLowerCase() };
  if (/^Digit\d$/.test(code)) return { vk: code.charCodeAt(5), key: code[5], text: code[5] };
  return { vk: VK[code] ?? 0, key: KEY_TEXT[code] ?? code, text: KEY_TEXT[code] };
}

export async function connect(port = PORT) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Runs the body of an async function in the page and returns its value. */
  async function ev(code) {
    const timer = setTimeout(() => {
      console.error('eval timed out');
      process.exit(2);
    }, TIMEOUT_MS);
    const { result } = await send('Runtime.evaluate', {
      expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    clearTimeout(timer);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }

  const mouse = (type, x, y, mods = '', extra = {}) =>
    send('Input.dispatchMouseEvent', { type, x, y, modifiers: modBits(mods), ...extra });

  async function click(x, y, mods = '', count = 1) {
    await mouse('mouseMoved', x, y, mods);
    for (let i = 1; i <= count; i++) {
      await mouse('mousePressed', x, y, mods, { button: 'left', buttons: 1, clickCount: i });
      await mouse('mouseReleased', x, y, mods, { button: 'left', buttons: 0, clickCount: i });
    }
    await sleep(60);
  }

  /** Presses at the first point, moves through the others and releases at the last one. */
  async function drag(points, mods = '', steps = 8) {
    const [[x0, y0]] = points;
    await mouse('mouseMoved', x0, y0, mods);
    await mouse('mousePressed', x0, y0, mods, { button: 'left', buttons: 1, clickCount: 1 });
    let [px, py] = [x0, y0];
    for (const [x, y] of points.slice(1)) {
      for (let i = 1; i <= steps; i++) {
        await mouse('mouseMoved', px + ((x - px) * i) / steps, py + ((y - py) * i) / steps, mods, { button: 'left', buttons: 1 });
        await sleep(12);
      }
      [px, py] = [x, y];
    }
    await sleep(40);
    await mouse('mouseReleased', px, py, mods, { button: 'left', buttons: 0, clickCount: 1 });
    await sleep(80);
  }

  const wheel = (x, y, deltaY, mods = '') =>
    mouse('mouseWheel', x, y, mods, { deltaX: 0, deltaY });

  /** Presses a combination such as "Ctrl+Shift+KeyK", written with physical key codes. */
  async function key(combo, holdMs = 0) {
    const parts = combo.split('+');
    const code = parts.pop();
    const modifiers = modBits(parts.join('+'));
    const { vk, key: name, text } = keyInfo(code);
    const base = { modifiers, code, key: name, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    const typed = text && !(modifiers & (MOD_BITS.Ctrl | MOD_BITS.Alt)) ? { text, unmodifiedText: text } : {};
    await send('Input.dispatchKeyEvent', { type: text && typed.text ? 'keyDown' : 'rawKeyDown', ...base, ...typed });
    if (holdMs) await sleep(holdMs);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(50);
  }

  /** Types text into the focused field. */
  async function type(text) {
    await send('Input.insertText', { text });
    await sleep(40);
  }

  async function shot(file) {
    const { result } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(file, Buffer.from(result.data, 'base64'));
    return file;
  }

  return { send, ev, mouse, click, drag, wheel, key, type, shot, sleep, close: () => ws.close() };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...args] = process.argv.slice(2);
  const app = await connect();
  try {
    if (mode === 'shot') console.log(`saved ${await app.shot(args[0])}`);
    else if (mode === 'key') await app.key(args[0]);
    else if (mode === 'click') await app.click(Number(args[0]), Number(args[1]), args[2]);
    else if (mode === 'drag') await app.drag([[Number(args[0]), Number(args[1])], [Number(args[2]), Number(args[3])]], args[4]);
    else console.log(JSON.stringify(await app.ev(mode === 'evalfile' ? readFileSync(args[0], 'utf8') : args[0]), null, 1));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
  app.close();
}
