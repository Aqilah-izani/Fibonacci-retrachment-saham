"use strict";
/* ===== Inti algoritma 0/1 Knapsack (dipakai di thread utama DAN Web Worker) =====
   Semua fungsi mandiri (tanpa variabel luar) agar bisa diserialisasi lewat toString(). */

function mulberry32(a) {                       // PRNG berbiji: data sintetis terkontrol & repeatable
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function genItems(n, seed) {                   // w_i: 5..40, v_i berkorelasi dengan w_i
  const r = mulberry32(seed), w = [], v = [];
  for (let i = 0; i < n; i++) {
    const wi = 5 + Math.floor(r() * 36);
    w.push(wi); v.push(Math.max(1, Math.round(wi * (0.6 + 0.8 * r()) + r() * 10)));
  }
  return { w, v };
}

// Iteratif bottom-up, tabel 2D: waktu O(nW), ruang O(nW). Backtracking: ambil i jika dp[i][c] != dp[i-1][c]
function knapIter2D(w, v, W, track) {
  const n = w.length, cols = W + 1, dp = new Int32Array((n + 1) * cols);
  for (let i = 1; i <= n; i++) {
    const wi = w[i - 1], vi = v[i - 1], base = i * cols, prev = base - cols;
    for (let c = 0; c <= W; c++) {
      let best = dp[prev + c];
      if (c >= wi) { const t = dp[prev + c - wi] + vi; if (t > best) best = t; }
      dp[base + c] = best;
    }
  }
  const out = { best: dp[n * cols + W], chosen: [] };
  if (track) {
    let c = W;
    for (let i = n; i >= 1; i--) if (dp[i * cols + c] !== dp[(i - 1) * cols + c]) { out.chosen.push(i - 1); c -= w[i - 1]; }
    out.chosen.sort((a, b) => a - b);
  }
  return out;
}

// Baris DP 1D untuk k item pertama: waktu O(kW), ruang O(W)
function dp1dRow(w, v, k, W) {
  const row = new Int32Array(W + 1);
  for (let i = 0; i < k; i++) {
    const wi = w[i], vi = v[i];
    for (let c = W; c >= wi; c--) { const t = row[c - wi] + vi; if (t > row[c]) row[c] = t; }
  }
  return row;
}
// Iteratif 1D hemat ruang O(W). Pelacakan item (track): hitung ulang baris prefiks -> waktu O(n^2 W), ruang tetap O(W)
function knapIter1D(w, v, W, track) {
  const n = w.length, row = dp1dRow(w, v, n, W), out = { best: row[W], chosen: [] };
  if (track) {
    let c = W, cur = out.best;
    for (let i = n; i >= 1; i--) {
      const prev = dp1dRow(w, v, i - 1, W);
      if (prev[c] !== cur) { out.chosen.push(i - 1); c -= w[i - 1]; cur -= v[i - 1]; }
    }
    out.chosen.sort((a, b) => a - b);
  }
  return out;
}

// Rekursif naif: T(n) = 2T(n-1) + c -> O(2^n), ruang tumpukan O(n)
function knapRecNaive(w, v, W, track) {
  function f(i, c) {
    if (i === 0 || c <= 0) return 0;
    let a = f(i - 1, c);
    if (w[i - 1] <= c) { const b = v[i - 1] + f(i - 1, c - w[i - 1]); if (b > a) a = b; }
    return a;
  }
  const n = w.length, out = { best: f(n, W), chosen: [] };
  if (track) {
    let c = W, cur = out.best;
    for (let i = n; i >= 1; i--) if (f(i - 1, c) !== cur) { out.chosen.push(i - 1); c -= w[i - 1]; cur -= v[i - 1]; }
    out.chosen.sort((a, b) => a - b);
  }
  return out;
}
// Varian dengan penghitung pemanggilan (hanya studi kasus, bukan benchmark)
function knapRecCount(w, v, W) {
  let calls = 0;
  function f(i, c) {
    calls++;
    if (i === 0 || c <= 0) return 0;
    let a = f(i - 1, c);
    if (w[i - 1] <= c) { const b = v[i - 1] + f(i - 1, c - w[i - 1]); if (b > a) a = b; }
    return a;
  }
  const n = w.length, best = f(n, W), total = calls, chosen = [];
  let c = W, cur = best;
  for (let i = n; i >= 1; i--) if (f(i - 1, c) !== cur) { chosen.push(i - 1); c -= w[i - 1]; cur -= v[i - 1]; }
  return { best, chosen: chosen.sort((a, b) => a - b), calls: total };
}
// Rekursif Top-Down + memoization: (n+1)(W+1) keadaan, tiap keadaan O(1) -> O(nW)
function knapRecMemo(w, v, W, track) {
  const n = w.length, cols = W + 1, memo = new Int32Array((n + 1) * cols).fill(-1);
  function f(i, c) {
    if (i === 0 || c <= 0) return 0;
    const k = i * cols + c;
    if (memo[k] >= 0) return memo[k];
    let a = f(i - 1, c);
    if (w[i - 1] <= c) { const b = v[i - 1] + f(i - 1, c - w[i - 1]); if (b > a) a = b; }
    return (memo[k] = a);
  }
  const out = { best: f(n, W), chosen: [] };
  if (track) {
    let c = W, cur = out.best;
    for (let i = n; i >= 1; i--) if (f(i - 1, c) !== cur) { out.chosen.push(i - 1); c -= w[i - 1]; cur -= v[i - 1]; }
    out.chosen.sort((a, b) => a - b);
  }
  return out;
}

// Pengukuran: ulangi panggilan hingga >= 2 ms (performance.now kasar); S.sink mencegah dead-code elimination
function timeOnce(call, S) {
  let m = 1;
  for (;;) {
    const t0 = performance.now();
    for (let i = 0; i < m; i++) S.sink += call() & 1;
    const dt = performance.now() - t0;
    if (dt >= 2 || m >= 1e6) return dt / m;
    m *= 2;
  }
}
// Satu tugas benchmark: bangkitkan data, warmup (panggilan pertama sekaligus hasil), lalu rata-rata ulangan
function runTask(m, S) {
  try {
    const it = genItems(m.n, m.seed);
    let W = m.W;
    if (m.wmode === "prop") { let s = 0; for (const x of it.w) s += x; W = Math.max(1, Math.floor(s * 0.5)); }
    if ((m.algo === "iter2d" || m.algo === "recmemo") && (m.n + 1) * (W + 1) > 6e7)
      return { error: "tabel DP terlalu besar (n x W > 6e7)", W };
    const call = () => {
      switch (m.algo) {
        case "iter2d": return knapIter2D(it.w, it.v, W, false).best;
        case "iter1d": return knapIter1D(it.w, it.v, W, false).best;
        case "recnaive": return knapRecNaive(it.w, it.v, W, false).best;
        default: return knapRecMemo(it.w, it.v, W, false).best;
      }
    };
    const best = call();                      // warmup + nilai optimal
    let total = 0, reps = 0;
    for (let r = 0; r < m.repeats; r++) { const t = timeOnce(call, S); total += t; reps++; if (t > 1000) break; }
    return { ms: total / reps, reps, best, W };
  } catch (e) { return { error: String((e && e.message) || e) }; }
}
const WORKER_FUNCS = [mulberry32, genItems, knapIter2D, dp1dRow, knapIter1D, knapRecNaive, knapRecMemo, timeOnce, runTask];
function workerSource() {
  return WORKER_FUNCS.map(f => f.toString()).join("\n") +
    "\nconst S = { sink: 0 }; onmessage = e => postMessage(runTask(e.data, S));";
}
if (typeof module !== "undefined") module.exports = { mulberry32, genItems, knapIter2D, knapIter1D, knapRecNaive, knapRecCount, knapRecMemo, dp1dRow, timeOnce, runTask, workerSource };
