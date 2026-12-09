// Makes the demanding test clips in test-media/qa. Needs FFmpeg on the PATH.
//   node tools/qa-media.mjs
// Every picture carries its own frame number as a strip of 16 black or white cells along the top edge (lowest bit
// first), then a white cell, a black cell and a cell that is white on the first frame of every second. The sound has
// a one-frame 1 kHz beep on that same frame over a quiet 220 Hz tone, so cuts and sync can be measured in an export.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../test-media/qa').split('\\').join('/');
mkdirSync(`${DIR}/seq`, { recursive: true });

const ff = (args, timeout = 600_000) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args], { timeout });
const lavfi = (graph) => ['-f', 'lavfi', '-i', graph];

/** A test picture with the frame-number strip on top. The strip is 1/27 of the height. */
function picture(w, h, fps, seconds, base = 'testsrc2') {
  const cells = 20;
  const strip = `nullsrc=s=${cells}x1:r=${fps}:d=${seconds},format=gray,` +
    `geq=lum='if(lt(X,16),255*mod(floor(N/pow(2,X)),2),if(eq(X,16),255,if(eq(X,18),255*lt(mod(N,${Math.round(fps)}),1),0)))',` +
    `scale=${w}:${Math.round(h / 27)}:flags=neighbor`;
  return [`${base}=s=${w}x${h}:r=${fps}:d=${seconds}`, strip];
}
const beeps = (fps, seconds, rate = 48000) =>
  `aevalsrc='0.5*sin(2*PI*1000*t)*lt(mod(t,1),1/${Math.round(fps)})+0.1*sin(2*PI*220*t)':s=${rate}:d=${seconds}`;
const OVERLAY = ['-filter_complex', '[0:v][1:v]overlay=0:0,format=yuv420p[v]', '-map', '[v]'];
const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];
const AAC = ['-c:a', 'aac', '-b:a', '192k'];

function make(name, build) {
  const out = `${DIR}/${name}`;
  if (existsSync(out)) return;
  build(out);
  console.log(`made ${name}`);
}

// The everyday clip: 1080p, 30 fps, x264 defaults (long GOP with B-frames).
make('num1080.mp4', (out) => {
  const [video, strip] = picture(1920, 1080, 30, 12);
  ff([...lavfi(video), ...lavfi(strip), ...lavfi(beeps(30, 12)), ...OVERLAY, '-map', '2:a', ...X264, ...AAC, out]);
});
make('uhd60.mp4', (out) => {
  const [video, strip] = picture(3840, 2160, 60, 6);
  ff([...lavfi(video), ...lavfi(strip), ...lavfi(beeps(60, 6)), ...OVERLAY, '-map', '2:a', ...X264, ...AAC, out]);
});
// Variable frame rate: every third frame for the first five seconds of a 60 fps picture, then every frame.
make('vfr.mp4', (out) => {
  const [video, strip] = picture(1280, 720, 60, 10);
  ff([...lavfi(video), ...lavfi(strip), ...lavfi(beeps(60, 10)),
    '-filter_complex', "[0:v][1:v]overlay=0:0,select='not(mod(n,3))+gte(n,300)',format=yuv420p[v]", '-map', '[v]', '-map', '2:a',
    '-fps_mode', 'vfr', ...X264, ...AAC, out]);
});
// First timestamp seven seconds in, as recorders and stream captures write them.
make('offset.mkv', (out) => ff(['-i', `${DIR}/num1080.mp4`, '-t', '6', '-c', 'copy', '-output_ts_offset', '7', out]));
make('offset.ts', (out) => ff(['-i', `${DIR}/num1080.mp4`, '-t', '6', '-c', 'copy', '-output_ts_offset', '7', '-f', 'mpegts', out]));
make('tone441.wav', (out) => ff([...lavfi(beeps(30, 8, 44100)), '-ac', '2', out]));
make('mono.wav', (out) => ff([...lavfi(beeps(30, 8)), '-ac', '1', out]));
make('mono441.mp3', (out) => ff([...lavfi(beeps(30, 8, 44100)), '-ac', '1', '-b:a', '128k', out]));
make('long.mp4', (out) => {
  const [video, strip] = picture(640, 360, 30, 660);
  ff([...lavfi(video), ...lavfi(strip), ...lavfi(beeps(30, 660)), ...OVERLAY, '-map', '2:a', ...X264, '-crf', '30', '-c:a', 'aac', '-b:a', '96k', out], 900_000);
});
// Stored as 1920x1080 with a note to turn it a quarter turn, as a phone writes a portrait video.
make('portrait.mp4', (out) => ff(['-display_rotation', '90', '-i', `${DIR}/num1080.mp4`, '-t', '6', '-c', 'copy', out]));
make('alpha.png', (out) => ff([...lavfi("color=c=black:s=640x360,format=rgba,geq=r=255:g=64:b=0:a='255*lt(hypot(X-320,Y-180),120)'"), '-frames:v', '1', out]));
make('prores.mov', (out) => {
  const [video, strip] = picture(1920, 1080, 30, 4);
  ff([...lavfi(video), ...lavfi(strip), ...lavfi(beeps(30, 4)), '-filter_complex', '[0:v][1:v]overlay=0:0,format=yuv422p10le[v]', '-map', '[v]', '-map', '2:a',
    '-c:v', 'prores_ks', '-profile:v', '3', '-c:a', 'pcm_s16le', out]);
});
make('seq/shot.0001.png', () => {
  const [video, strip] = picture(1280, 720, 30, 2);
  ff([...lavfi(video), ...lavfi(strip), '-filter_complex', '[0:v][1:v]overlay=0:0[v]', '-map', '[v]', '-start_number', '1', `${DIR}/seq/shot.%04d.png`]);
});
console.log('test media ready');
