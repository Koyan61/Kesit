// Runs JavaScript in, or takes a screenshot of, the running desktop app.
// Start the app with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223, then:
//   node --experimental-websocket tools/cdp.mjs eval "document.title"
//   node --experimental-websocket tools/cdp.mjs evalfile script.js
//   node --experimental-websocket tools/cdp.mjs shot out.png
import { readFileSync, writeFileSync } from 'node:fs';

const PORT = process.env.CDP_PORT ?? '9223';
const TIMEOUT_MS = 120_000;
const [mode, arg] = process.argv.slice(2);

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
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

const timer = setTimeout(() => {
  console.error('timed out');
  process.exit(2);
}, TIMEOUT_MS);

if (mode === 'shot') {
  const { result } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(arg, Buffer.from(result.data, 'base64'));
  console.log(`saved ${arg}`);
} else {
  const expression = mode === 'evalfile' ? readFileSync(arg, 'utf8') : arg;
  const { result } = await send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    console.error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(result.result.value, null, 1));
  }
}
clearTimeout(timer);
ws.close();
