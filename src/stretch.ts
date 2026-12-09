const GRAIN_SECONDS = 0.04;
const REACH_SECONDS = 0.012;
const YIELD_EVERY = 24;

const pause = () => new Promise((r) => setTimeout(r, 0));

/**
 * Makes a sound longer or shorter without changing its pitch. `rate` is source seconds per output second.
 * Short overlapping grains are laid down at the new spacing; each one is taken from where the source best
 * continues the grain before it, so the waveform stays in step. The first and the last grain sit exactly on the
 * ends of the source, which lets pieces stretched one after another join without a seam.
 */
export async function stretch(channels: Float32Array[], sampleRate: number, rate: number): Promise<Float32Array[]> {
  const inLen = channels[0].length;
  const outLen = Math.max(1, Math.round(inLen / rate));
  const size = 2 * Math.round((GRAIN_SECONDS * sampleRate) / 2);
  const hop = size / 2;
  const out = channels.map(() => new Float32Array(outLen));
  if (inLen < 2 * size || outLen < 2 * size) {
    // Too short for grains: read the source at the new rate instead.
    for (let ch = 0; ch < out.length; ch++) {
      for (let i = 0; i < outLen; i++) out[ch][i] = channels[ch][Math.min(inLen - 1, Math.floor(i * rate))];
    }
    return out;
  }
  const mono = new Float32Array(inLen);
  for (const data of channels) for (let i = 0; i < inLen; i++) mono[i] += data[i] / channels.length;
  const window = new Float32Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  const weight = new Float32Array(outLen);
  const reach = Math.round(REACH_SECONDS * sampleRate);
  const last = inLen - size;

  /** How well the source at `from` matches the source at `want`, loudness aside. */
  const match = (from: number, want: number) => {
    let dot = 0;
    let energy = 1e-9;
    for (let i = 0; i < size; i += 8) {
      const v = mono[from + i];
      dot += v * mono[want + i];
      energy += v * v;
    }
    return dot / Math.sqrt(energy);
  };

  let prev = 0;
  for (let pos = 0, grain = 0; ; pos += hop, grain++) {
    const final = pos + size >= outLen;
    const at = final ? outLen - size : pos;
    let from = 0;
    if (final) {
      from = last;
    } else if (grain > 0) {
      const ideal = Math.min(last, Math.round(at * rate));
      const natural = prev + hop;
      const lo = Math.max(0, ideal - reach);
      const hi = Math.min(last, ideal + reach);
      from = ideal;
      if (natural >= lo && natural <= hi) {
        from = natural;
      } else if (natural <= last) {
        // A coarse pass over the whole reach, then sample by sample around its best place.
        let best = -Infinity;
        const tryAt = (cand: number) => {
          const score = match(cand, natural);
          if (score > best) {
            best = score;
            from = cand;
          }
        };
        for (let cand = lo; cand <= hi; cand += 4) tryAt(cand);
        const coarse = from;
        for (let cand = Math.max(lo, coarse - 3); cand <= Math.min(hi, coarse + 3); cand++) tryAt(cand);
      }
    }
    for (let i = 0; i < size; i++) {
      const w = (grain === 0 && i < hop) || (final && i >= hop) ? 1 : window[i];
      weight[at + i] += w;
      for (let ch = 0; ch < out.length; ch++) out[ch][at + i] += channels[ch][from + i] * w;
    }
    prev = from;
    if (final) break;
    if (grain % YIELD_EVERY === YIELD_EVERY - 1) await pause();
  }
  for (const data of out) for (let i = 0; i < outLen; i++) if (weight[i] > 1e-6) data[i] /= weight[i];
  return out;
}
