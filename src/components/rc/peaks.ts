/** Waveform peak helpers (pure). */
/** Placeholder bars, stable per `seed` so a row does not flicker between renders. */
export function placeholderPeaks(seed: string, n: number): number[] {
  let h = 2166136261; for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let x = (h >>> 0) || 1;
  const rnd = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  return Array.from({ length: n }, (_, k) => 0.18 + 0.7 * Math.abs(Math.sin(k / 3.1)) * (0.45 + 0.55 * rnd()));
}
/** Max-abs peaks of a decoded buffer, normalised to 0–1, `n` buckets. */
export function peaksFrom(data: Float32Array, n: number): number[] {
  const size = Math.max(1, Math.floor(data.length / n)); const out: number[] = [];
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * size, e = Math.min(data.length, j + size); j < e; j++) { const v = Math.abs(data[j]); if (v > m) m = v; } out.push(m); }
  const top = Math.max(...out, 1e-6);
  return out.map((v) => Math.max(0.08, v / top));
}
