// Builds the program for publishing, without the folder names of this computer in it.
//   node tools/release.mjs
// The compiler writes the source paths of every library into the program, for its error messages. They are shortened
// here, and the finished file is searched for the user folder.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cargo = process.env.CARGO_HOME ?? resolve(homedir(), '.cargo');
const rustup = process.env.RUSTUP_HOME ?? resolve(homedir(), '.rustup');
const remap = [[homedir(), 'home'], [ROOT, 'kesit'], [rustup, 'rustup'], [cargo, 'cargo']];
const flags = remap.map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join('\x1f');

const build = spawnSync('npx tauri build --no-bundle', { cwd: ROOT, shell: true, stdio: 'inherit', env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags } });
if (build.status !== 0) process.exit(build.status ?? 1);

const file = `${ROOT}/src-tauri/target/release/kesit.exe`;
const data = readFileSync(file);
const found = [homedir(), homedir().replaceAll('\\', '/'), userInfo().username, ROOT].filter((text) => ['utf8', 'utf16le'].some((enc) => data.toString('latin1').toLowerCase().includes(Buffer.from(text, enc).toString('latin1').toLowerCase())));
if (found.length) {
  console.error(`${file} still contains: ${found.join(', ')}`);
  process.exit(1);
}
console.log(`${file} has no folder names of this computer`);
