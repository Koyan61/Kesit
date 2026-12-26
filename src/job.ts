import { parseProject } from './actions';
import { LOW_BITRATE_SHARE, exportVideo, suggestMbps } from './exporter';
import { media } from './media';
import { Sequence, seqEnd } from './model';
import { ExportJob, fileExists, jobExit, jobLog, readText } from './platform';
import { store } from './store';

const FAILED = 1;
const MISSING_MEDIA = 3;

/** Makes a video for the command line: writes progress to the log and ends the program with an exit code. */
export async function runExportJob(job: ExportJob): Promise<void> {
  try {
    await jobExit(await make(job));
  } catch (e) {
    await jobLog(`failed: ${e instanceof Error ? e.message : String(e)}`);
    await jobExit(FAILED);
  }
}

async function make(job: ExportJob): Promise<number> {
  await jobLog(`project ${job.project}`);
  if (await fileExists(`${job.project}.autosave`)) await jobLog('warning: the project has unsaved changes that are not in this video');
  store.load(parseProject(await readText(job.project)), job.project);
  if (store.project.media.some((m) => samePath(m.path, job.video))) throw new Error('the video would replace a file that the project uses');
  await media.restore();

  const seq = store.root;
  const used = new Set<string>();
  const visited = new Set<Sequence>();
  const collect = (s: Sequence | undefined) => {
    if (!s || visited.has(s)) return;
    visited.add(s);
    for (const c of s.clips) {
      used.add(c.media);
      if (c.nest) collect(store.nests[c.nest]);
    }
  };
  collect(seq);
  const bad = media.list().filter((m) => used.has(m.ref.id) && m.status !== 'ready');
  for (const m of bad) await jobLog(`missing: ${m.ref.path}${m.error ? ` (${m.error})` : ''}`);
  if (bad.length) return MISSING_MEDIA;

  const width = job.width ?? seq.width;
  const height = job.height ?? seq.height;
  const mbps = job.mbps ?? suggestMbps(width, height, seq.fps);
  const from = seq.inPoint ?? 0;
  const to = seq.outPoint ?? seqEnd(seq);
  await jobLog(`video ${job.video}, ${width}x${height}, ${seq.fps} fps, ${mbps} Mbps, ${to - from} frames`);

  let logged = 0;
  let got = 0;
  await exportVideo({ ...seq, nests: store.nests }, { path: job.video, width, height, bitrate: mbps * 1e6, codec: 'avc', from, to }, (done) => {
    const percent = Math.floor(done * 10) * 10;
    if (percent > logged) void jobLog(`progress ${(logged = percent)}%`);
  }, () => false, (bits) => (got = bits / 1e6));
  if (got < mbps * LOW_BITRATE_SHARE) await jobLog(`warning: the bitrate came out at ${got.toFixed(1)} Mbps`);
  await jobLog(`done ${got.toFixed(1)} Mbps`);
  return 0;
}

const samePath = (a: string, b: string) => a.replaceAll('/', '\\').toLowerCase() === b.replaceAll('/', '\\').toLowerCase();
