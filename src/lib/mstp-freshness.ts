/** Freshness means elapsed time since the last successful read completed, not sensor sample age.
 * No initial cached value is assumed. Before the first completion, freshness is unknown.
 */
export function summarizeRefreshes(updates: number[], sampleMs: number) {
  const intervals = updates.map((time, i) => Math.max(0, (updates[i + 1] ?? sampleMs) - time));
  const knownMs = intervals.reduce((sum, length) => sum + length, 0);
  const maxAgeMs = intervals.length ? intervals.reduce((max, length) => Math.max(max, length), 0) : null;
  let low = 0, high = maxAgeMs ?? 0;
  // Time-weighted age distribution: each interval rises linearly from zero.
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    const below = intervals.reduce((sum, length) => sum + Math.min(mid, length), 0);
    if (below < knownMs * .95) low = mid; else high = mid;
  }
  return { updates: updates.length, unknownMs: updates[0] ?? sampleMs,
    meanAgeMs: knownMs > 0 ? intervals.reduce((sum, length) => sum + length * length / 2, 0) / knownMs : null,
    p95AgeMs: knownMs > 0 ? (low + high) / 2 : null, maxAgeMs,
    endAgeMs: updates.length ? sampleMs - updates[updates.length - 1] : null };
}
