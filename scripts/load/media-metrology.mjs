// Shared metrology helpers for load-test scripts. Kept separate from the
// executable scripts so the percentile/statistics and pass-summary logic can
// be unit-tested without booting a server.

export function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

export function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: sorted[sorted.length - 1] ?? 0,
  };
}

// Summarize one measurement pass over per-player result arrays. Each result
// record has { method, status, error, bytes, headerMs, totalMs }. Returns a
// structured summary plus a list of human-readable failure strings; an empty
// failure list means the pass met its acceptance checks.
export function summarizePassResults(passResults, playersExpected, imagesExpected) {
  const all = passResults.flat();
  const heads = all.filter((r) => r.method === "HEAD");
  const gets = all.filter((r) => r.method === "GET");
  const byStatus = new Map();
  for (const r of all) {
    const key = r.error ? `error:${r.error}` : String(r.status);
    byStatus.set(key, (byStatus.get(key) ?? 0) + 1);
  }
  const totalBytes = gets.reduce((sum, r) => sum + r.bytes, 0);
  const getOk = gets.filter((r) => r.status === 200 && r.bytes > 0).length;
  const imagesExpectedTotal = playersExpected * imagesExpected;
  const perPlayer = passResults.map((results) => {
    const playerGets = results.filter((r) => r.method === "GET");
    return playerGets.filter((r) => r.status === 200 && r.bytes > 0).length;
  });
  const playersWithAll = perPlayer.filter((n) => n >= imagesExpected).length;

  const failures = [];
  if (passResults.length !== playersExpected) {
    failures.push(`only ${passResults.length}/${playersExpected} players produced results`);
  }
  if (getOk !== imagesExpectedTotal) {
    failures.push(`${imagesExpectedTotal - getOk} image reads did not return a non-empty 200`);
  }
  const limited = byStatus.get("429") ?? 0;
  if (limited > 0) failures.push(`${limited} requests were rate-limited (429) under nominal load`);
  const errorCount = [...byStatus.entries()]
    .filter(([k]) => k.startsWith("error:"))
    .reduce((sum, [, v]) => sum + v, 0);
  if (errorCount > 0) failures.push(`${errorCount} requests failed with network errors`);
  const badStatus = [...byStatus.entries()]
    .filter(([k]) => !k.startsWith("error:") && k !== "200")
    .reduce((sum, [, v]) => sum + v, 0);
  if (badStatus > 0) failures.push(`${badStatus} requests returned non-200 statuses`);

  return {
    playersReady: passResults.length,
    playersExpected,
    imagesOk: getOk,
    imagesExpected: imagesExpectedTotal,
    playersWithAll,
    totalBytes,
    byStatus,
    headHeaders: stats(heads.map((r) => r.headerMs ?? 0)),
    getHeaders: stats(gets.map((r) => r.headerMs ?? 0)),
    getTotal: stats(gets.map((r) => r.totalMs)),
    failures,
  };
}
