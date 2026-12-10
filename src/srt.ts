/** One subtitle; times are in seconds. */
export interface Cue {
  start: number;
  end: number;
  text: string;
}

const TIME = /(\d+):(\d\d):(\d\d)[,.](\d{1,3})/g;

/** Reads SubRip text. Styling tags are dropped; blocks without a time line are skipped. */
export function parseSrt(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/^﻿/, '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const times = [...lines[at].matchAll(TIME)].map((m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000);
    const body = lines.slice(at + 1).join('\n').replace(/<\/?[^>]+>|\{\\[^}]*\}/g, '').trim();
    if (times.length < 2 || times[1] <= times[0] || !body) continue;
    cues.push({ start: times[0], end: times[1], text: body });
  }
  return cues.sort((p, q) => p.start - q.start);
}

function stamp(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const p = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

export function formatSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text.trim()}\n`).join('\n');
}
