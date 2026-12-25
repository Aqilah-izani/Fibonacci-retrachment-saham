"use strict";
/* Spontan - antarmuka, data saham, studi kasus portofolio, benchmark (butuh algo.js) */

const STOCKS = ["ADRO", "BBCA", "GOTO", "ITMG", "TLKM"];
const NAMES = { ADRO: "Adaro Energy Indonesia Tbk", BBCA: "Bank Central Asia Tbk", GOTO: "GoTo Gojek Tokopedia Tbk",
                ITMG: "Indo Tambangraya Megah Tbk", TLKM: "Telkom Indonesia Tbk" };
const PRESET_N = [1, 5, 10, 15, 20, 25, 28, 50, 100, 200, 500, 1000];
const MAX_NAIVE = 28, MAX_CASE_NAIVE = 22, MAX_CELLS = 6e7;
const PALETTE = ["#22d3ee", "#10b981", "#f59e0b", "#a78bfa", "#f87171", "#60a5fa", "#34d399", "#fbbf24", "#f472b6", "#94a3b8"];
const store = {}, charts = {};
const S_main = { sink: 0 };
const ui = { algo: "Keduanya", scale: "linear", cands: [], sel: new Set(), benchSel: new Set([1, 5, 10, 15, 20, 25]), res: null, wTouched: false };
let bench = null, worker = null, pending = null, stopFlag = false, running = false;

/* ---------------- Data CSV ---------------- */
function parseCSV(text) {
  const lines = text.trim().split(/\r?\n/);
  const head = lines[0].split(",").map(s => s.trim().toLowerCase());
  const idx = c => head.indexOf(c);
  const ti = ["timestamp", "datetime", "date", "time"].map(idx).find(i => i >= 0);
  const li = idx("low"), hi = idx("high"), ci = idx("close");
  if (ti === undefined || hi < 0 || li < 0 || ci < 0) throw new Error("Kolom wajib tidak lengkap. Kolom ada: " + head.join(", "));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(",");
    const t = new Date(p[ti].trim().replace(" ", "T")), c = +p[ci];
    if (isNaN(t) || !(c > 0) || !(+p[hi] > 0) || !(+p[li] > 0)) continue;   // buang baris rusak/harga 0
    rows.push({ t, c });
  }
  if (!rows.length) throw new Error("File tidak berisi data harga yang valid.");
  return rows.sort((a, b) => a.t - b.t);
}
async function loadStock(code) {
  if (store[code]) return store[code];
  if (window.STOCK_CSV && window.STOCK_CSV[code]) return (store[code] = parseCSV(window.STOCK_CSV[code]));
  let res; try { res = await fetch(`data/${code}.csv`); } catch (e) { res = null; }
  if (!res || !res.ok) throw new Error(`Data ${code} tidak ditemukan. Pakai tombol unggah CSV.`);
  return (store[code] = parseCSV(await res.text()));
}
// Pemetaan ke knapsack: return & volatilitas tahunan dari harga penutupan harian
function stockMetrics(rows) {
  const byDay = new Map();
  for (const r of rows) byDay.set(r.t.getFullYear() * 10000 + (r.t.getMonth() + 1) * 100 + r.t.getDate(), r.c);
  const cl = [...byDay.values()], rets = [];
  for (let i = 1; i < cl.length; i++) rets.push(cl[i] / cl[i - 1] - 1);
  if (rets.length < 10) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
  return { ret: mean * 252 * 100, vol: sd * Math.sqrt(252) * 100 };
}
const mkItem = (code, name, ret, vol, syn) => ({ code, name, ret, vol, w: Math.max(1, Math.round(vol)), v: Math.round(ret * 10), syn: !!syn });
function genStocks(k, seed) {
  const r = mulberry32(seed + 7), out = [];
  for (let i = 0; i < k; i++) {
    const vol = 15 + r() * 55, ret = vol * (0.1 + 0.8 * r()) - 8;
    out.push(mkItem("SYN" + String(i + 1).padStart(2, "0"), "Saham sintetis (seed " + seed + ")", ret, vol, true));
  }
  return out;
}

/* ---------------- Util UI ---------------- */
const $ = id => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const fmt = v => v == null ? "-" : Number(v).toPrecision(4);
const table = (h, rows) => "<table><thead><tr>" + h.map(x => `<th>${x}</th>`).join("") + "</tr></thead><tbody>" +
  rows.map(r => "<tr>" + r.map(c => `<td>${c}</td>`).join("") + "</tr>").join("") + "</tbody></table>";
const metric = (l, b, s, cls = "") => `<div class="mcard ${cls}"><small>${l}</small><b>${b}</b><span>${s || "&nbsp;"}</span></div>`;
function setMsg(t) { const m = $("msg"); m.hidden = !t; m.textContent = t || ""; }
function showTab(name) {
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  ["dash", "bench", "case", "teori"].forEach(t => { $("tab-" + t).hidden = t !== name; });
  Object.values(charts).forEach(c => c.resize());
}
function drawChart(id, cfg) {
  if (typeof Chart === "undefined") return setMsg("Library grafik (lib/chart.umd.js) tidak termuat.");
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart($(id), cfg);
}
function timeMs(call) { let t = 0; for (let i = 0; i < 5; i++) t += timeOnce(call, S_main); return t / 5; }
const sameArr = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/* ---------------- Studi kasus portofolio ---------------- */
async function buildCandidates() {
  const from = $("from").value ? new Date($("from").value + "T00:00:00") : null;
  const to = $("to").value ? new Date($("to").value + "T23:59:59") : null;
  const out = [];
  for (const c of [...new Set([...STOCKS, ...Object.keys(store)])]) {
    try {
      let rows = await loadStock(c);
      rows = rows.filter(r => (!from || r.t >= from) && (!to || r.t <= to));
      const m = stockMetrics(rows);
      if (m) out.push(mkItem(c, NAMES[c] || "Data unggahan", m.ret, m.vol));
    } catch (e) { setMsg(`${c}: ${e.message}`); }
  }
  const k = clamp(parseInt($("synCount").value) || 0, 0, 25);
  return out.concat(genStocks(k, parseInt($("seed").value) || 42));
}
async function runCase() {
  try {
    setMsg("");
    const old = new Set(ui.cands.map(c => c.code));
    ui.cands = await buildCandidates();
    ui.cands.forEach(c => { if (!old.has(c.code)) ui.sel.add(c.code); });
    ui.sel = new Set([...ui.sel].filter(c => ui.cands.some(x => x.code === c)));
    if (!ui.wTouched) $("capW").value = Math.max(1, Math.floor(0.5 * ui.cands.filter(c => ui.sel.has(c.code)).reduce((s, c) => s + c.w, 0)));
    renderChips(); optimize();
  } catch (e) { setMsg("Error: " + e.message); console.error(e); }
}
function renderChips() {
  $("candChips").innerHTML = "";
  ui.cands.forEach(c => {
    const b = document.createElement("button");
    b.className = "chip " + (ui.sel.has(c.code) ? "sel" : "off"); b.textContent = c.code;
    b.addEventListener("click", () => { ui.sel.has(c.code) ? ui.sel.delete(c.code) : ui.sel.add(c.code); renderChips(); optimize(); });
    $("candChips").appendChild(b);
  });
}
function optimize() {
  const items = ui.cands.filter(c => ui.sel.has(c.code)), n = items.length, W = parseInt($("capW").value);
  if (!n) return setMsg("Pilih minimal satu saham kandidat.");
  if (!(W >= 1)) return setMsg("Kapasitas W harus bilangan bulat ≥ 1.");
  if ((n + 1) * (W + 1) > MAX_CELLS) return setMsg("Ukuran n × W terlalu besar untuk tabel DP.");
  setMsg("");
  const w = items.map(i => i.w), v = items.map(i => i.v), naiveOk = n <= MAX_CASE_NAIVE;
  const r2 = knapIter2D(w, v, W, true), r1 = knapIter1D(w, v, W, true), rm = knapRecMemo(w, v, W, true);
  const rn = naiveOk ? knapRecCount(w, v, W) : null;
  const all = [r2, r1, rm].concat(rn ? [rn] : []);
  const valid = all.every(r => r.best === r2.best && sameArr(r.chosen, r2.chosen));
  const primary = ui.algo === "Rekursif" ? (rn || rm) : r2;
  const chosen = new Set(primary.chosen.map(i => items[i].code));
  const used = primary.chosen.reduce((s, i) => s + w[i], 0);
  const tIter = timeMs(() => knapIter2D(w, v, W, false).best);
  const tRec = naiveOk ? timeMs(() => knapRecNaive(w, v, W, false).best) : timeMs(() => knapRecMemo(w, v, W, false).best);
  ui.res = { items, W, n, best: primary.best, used, chosen, valid, tIter, tRec, naiveOk, calls: rn && rn.calls };
  renderCase();
}
function renderCase() {
  const r = ui.res, picked = r.items.filter(i => r.chosen.has(i.code));
  const rec = ui.algo !== "Iteratif", it = ui.algo !== "Rekursif";
  $("metrics").innerHTML =
    metric("Return Maksimum", (r.best / 10).toFixed(1) + "%", "Σ ekspektasi return tahunan") +
    metric("Risiko Terpakai", `${r.used} / ${r.W}`, "poin risiko (Σ volatilitas %)") +
    metric("Saham Terpilih", picked.length ? picked.map(p => p.code).join(", ") : "-", `dari ${r.n} kandidat`) +
    metric(`Waktu Iteratif`, it ? fmtShort(r.tIter) + " ms" : "-", `DP 2D • n=${r.n}, W=${r.W}`, "ti") +
    metric(r.naiveOk ? "Waktu Rekursif Naif" : "Waktu Memoization", rec ? fmtShort(r.tRec) + " ms" : "-",
      r.naiveOk ? `O(2^n) • ${r.calls.toLocaleString("id-ID")} pemanggilan` : `n > ${MAX_CASE_NAIVE}: naif dilewati`, "tr");
  $("selTable").innerHTML = picked.length ? table(["Kode", "w (risiko)", "v (×0,1%)", "Return %/thn", "Vol %/thn"],
    picked.map(p => [`<b>${p.code}</b>`, p.w, p.v, p.ret.toFixed(1), p.vol.toFixed(1)])) : "<p class='note'>Tidak ada saham yang muat dalam kapasitas W.</p>";
  $("validation").innerHTML = ui.algo === "Keduanya"
    ? `<div class="valid ${r.valid ? "" : "bad"}">${r.valid ? "✓ Validasi Berhasil: Iteratif (2D & 1D), Rekursif" + (r.naiveOk ? " naif" : "") + " & Memoization menghasilkan nilai optimal dan himpunan saham yang 100% identik" : "✗ Validasi gagal: hasil berbeda"}</div>` : "";
  $("caseNote").textContent = r.naiveOk ? "" : `n > ${MAX_CASE_NAIVE}: rekursif naif tidak dijalankan pada studi kasus (gunakan tab Benchmark, maks n=${MAX_NAIVE}).`;
  $("candTable").innerHTML = table(["Kode", "Nama", "Return %/thn", "Vol %/thn", "w", "v", "x<sub>i</sub>"],
    ui.cands.map(c => [`<b>${c.code}</b>`, c.name, c.ret.toFixed(1), c.vol.toFixed(1), c.w, c.v,
      !ui.sel.has(c.code) ? '<span class="tag n">dikeluarkan</span>' : r.chosen.has(c.code) ? '<span class="tag y">1</span>' : '<span class="tag n">0</span>']));
  for (const id of ["riskChart", "riskChart2"]) drawChart(id, riskConfig());
  for (const id of ["compChart", "compChart2"]) drawChart(id, compConfig(picked));
}
const fmtShort = v => v >= 100 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toPrecision(2);
function riskConfig() {
  const r = ui.res, pt = c => ({ x: c.vol, y: c.ret, code: c.code });
  const ds = (label, arr, color, size) => ({ label, data: arr.map(pt), backgroundColor: color, pointRadius: size });
  return { type: "scatter", data: { datasets: [
    ds("Terpilih", ui.cands.filter(c => r.chosen.has(c.code)), "#10b981", 8),
    ds("Tidak dipilih", ui.cands.filter(c => ui.sel.has(c.code) && !r.chosen.has(c.code)), "#94a3b8", 6),
    ds("Dikeluarkan", ui.cands.filter(c => !ui.sel.has(c.code)), "#475569", 4)] },
    options: { responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { tooltip: { callbacks: { label: c => `${c.raw.code}: risiko ${c.raw.x.toFixed(1)}%, return ${c.raw.y.toFixed(1)}%` } } },
      scales: { x: { title: { display: true, text: "Volatilitas tahunan (%) = risiko" } }, y: { title: { display: true, text: "Return tahunan (%)" } } } } };
}
function compConfig(picked) {
  const r = ui.res, labels = picked.map(p => p.code), data = picked.map(p => p.w);
  if (r.W > r.used) { labels.push("Sisa kapasitas"); data.push(r.W - r.used); }
  return { type: "doughnut", data: { labels, datasets: [{ data, backgroundColor: labels.map((l, i) => l === "Sisa kapasitas" ? "#1c2538" : PALETTE[i % PALETTE.length]), borderColor: "#111a2b" }] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { title: { display: true, text: "Alokasi poin risiko (W)" } } } };
}

/* ---------------- Benchmark (Web Worker + guard) ---------------- */
function makeWorker() {
  if (typeof Worker === "undefined" || typeof Blob === "undefined") return null;
  try { return new Worker(URL.createObjectURL(new Blob([workerSource()], { type: "text/javascript" }))); } catch (e) { return null; }
}
function execTask(task, timeoutMs) {
  return new Promise(resolve => {
    if (!worker) worker = makeWorker();
    if (!worker) { setTimeout(() => resolve(runTask(task, S_main)), 10); return; }   // cadangan: tanpa guard
    const t = setTimeout(() => { pending = null; worker.terminate(); worker = null; resolve({ timeout: true }); }, timeoutMs);
    pending = { resolve, t };
    worker.onmessage = e => { clearTimeout(t); pending = null; resolve(e.data); };
    worker.onerror = e => { clearTimeout(t); pending = null; worker.terminate(); worker = null; resolve({ error: e.message || "error worker" }); };
    worker.postMessage(task);
  });
}
function stopBench() {
  stopFlag = true;
  if (pending) { clearTimeout(pending.t); pending.resolve({ stopped: true }); pending = null; }
  if (worker) { worker.terminate(); worker = null; }
}
function benchAlgos() {
  const a = ui.algo, list = [];
  if (a !== "Rekursif") list.push({ key: "iter", algo: $("iterVar").value, label: $("iterVar").value === "iter2d" ? "Iteratif 2D" : "Iteratif 1D" });
  if (a !== "Iteratif") {
    const rv = $("recVar").value;
    list.push({ key: "rec", algo: rv, label: rv === "recnaive" ? "Rekursif naif" : "Rekursif memo" });
    if ($("incMemo").checked && rv === "recnaive") list.push({ key: "memo", algo: "recmemo", label: "Memoization" });
  }
  return list;
}
async function runBench() {
  if (running) return;
  running = true; stopFlag = false; $("btnBench").disabled = true; $("btnStop").disabled = false;
  try { await runBenchInner(); } catch (e) { setMsg("Error: " + e.message); console.error(e); }
  running = false; $("btnBench").disabled = false; $("btnStop").disabled = true;
}
async function runBenchInner() {
  setMsg("");
  const ns = [...ui.benchSel].sort((a, b) => a - b);
  if (!ns.length) return setMsg("Pilih minimal satu ukuran n.");
  const W = Math.max(1, parseInt($("benchW").value) || 200), wmode = $("wmode").value, seed = parseInt($("seed").value) || 42;
  const repeats = clamp(parseInt($("repeats").value) || 5, 1, 20), timeout = clamp(parseFloat($("timeout").value) || 20, 1, 300) * 1000;
  const algos = benchAlgos(), rows = [], total = ns.length * algos.length;
  let done = 0, stopped = false;
  outer: for (const n of ns) {
    const row = { n, notes: [], bests: [] }; rows.push(row);
    for (const a of algos) {
      if (stopFlag) { stopped = true; break outer; }
      $("progress").textContent = `Mengukur ${a.label} n=${n} (${++done}/${total})...`;
      if (a.algo === "recnaive" && n > MAX_NAIVE) { row.notes.push(`${a.label}: dilewati (n > ${MAX_NAIVE})`); continue; }
      const res = await execTask({ algo: a.algo, n, W, wmode, seed, repeats }, timeout);
      if (res.stopped) { stopped = true; break outer; }
      if (res.timeout) { row.notes.push(`${a.label}: timeout > ${timeout / 1000} dtk`); continue; }
      if (res.error) { row.notes.push(`${a.label}: ${res.error}`); continue; }
      row[a.key] = res.ms; row["reps_" + a.key] = res.reps; row.W = res.W; row.bests.push(res.best);
    }
  }
  $("progress").textContent = stopped ? "Dihentikan pengguna." : "Selesai.";
  if (rows.some(r => r.iter != null || r.rec != null || r.memo != null)) { bench = { rows: rows.filter(r => r.iter != null || r.rec != null || r.memo != null || r.notes.length), algos }; renderBench(); }
}
function slope(xs, ys) {
  const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  let nu = 0, de = 0; xs.forEach((x, i) => { nu += (x - mx) * (ys[i] - my); de += (x - mx) ** 2; });
  return nu / de;
}
function empirical(rows) {
  const out = [];
  const r = rows.filter(x => x.rec != null && x.n >= 15 && x.rec > 1 && x.notes.every(n => !n.startsWith("Rekursif memo")));
  if (r.length >= 2 && benchAlgos().some(a => a.algo === "recnaive"))
    out.push(["Faktor pertumbuhan rekursif naif per kenaikan n (teori ≤ 2)", Math.exp(slope(r.map(x => x.n), r.map(x => Math.log(x.rec)))).toFixed(3)]);
  const it = rows.filter(x => x.iter != null && x.n >= 50);
  if (it.length >= 2) out.push(["Kemiringan log-log iteratif terhadap n (W tetap; teori ≈ 1)", slope(it.map(x => Math.log(x.n)), it.map(x => Math.log(x.iter))).toFixed(3)]);
  return out;
}
function renderBench() {
  const { rows } = bench, has = k => rows.some(r => r[k] != null);
  const heads = ["n", "W", ...(has("iter") ? ["Iteratif (ms)"] : []), ...(has("rec") ? ["Rekursif (ms)"] : []), ...(has("memo") ? ["Memo (ms)"] : []),
    "Rasio Rek/Iter", "Nilai optimal", "Valid", "Ulangan", "Catatan"];
  $("benchTable").innerHTML = table(heads, rows.map(r => [r.n, r.W ?? "-", ...(has("iter") ? [fmt(r.iter)] : []), ...(has("rec") ? [fmt(r.rec)] : []), ...(has("memo") ? [fmt(r.memo)] : []),
    r.iter != null && r.rec != null ? (r.rec / r.iter).toLocaleString("en-US", { maximumFractionDigits: 1 }) : "-",
    r.bests.length ? r.bests[0] : "-", r.bests.length < 2 ? "-" : r.bests.every(b => b === r.bests[0]) ? '<span class="okc">✓</span>' : '<span class="badc">✗</span>',
    ["iter", "rec", "memo"].filter(k => r["reps_" + k]).map(k => r["reps_" + k]).join("/") || "-", r.notes.join("; ") || ""]));
  const sum = empirical(rows).map(([l, v]) => metric(l, v)).join("");
  $("summary").innerHTML = $("empirical").innerHTML = sum || '<p class="note">Butuh ≥ 2 ukuran n (rekursif n ≥ 15, iteratif n ≥ 50) untuk estimasi.</p>';
  drawRuntime();
}
function rtConfig(type, common, title) {
  const rows = common ? bench.rows.filter(r => r.n <= MAX_NAIVE) : bench.rows, ds = [];
  for (const [k, label, color] of [["iter", "Iteratif", "#22d3ee"], ["rec", "Rekursif", "#ef4444"], ["memo", "Memoization", "#f59e0b"]])
    if (rows.some(r => r[k] != null)) ds.push({ label, borderColor: color, backgroundColor: color, tension: 0.2, data: rows.filter(r => r[k] != null).map(r => ({ x: r.n, y: r[k] })) });
  return { type: "line", data: { datasets: ds }, options: { responsive: true, maintainAspectRatio: false, animation: false,
    plugins: { title: { display: !!title, text: title } },
    scales: { x: { type: "linear", title: { display: true, text: "Ukuran input n" } }, y: { type, title: { display: true, text: "Waktu (ms)" } } } } };
}
function drawRuntime() {
  if (!bench) return;
  const common = $("common").checked;
  drawChart("rtChart", rtConfig(ui.scale, true, ""));
  drawChart("linChart", rtConfig("linear", common, "Running time (skala linear)"));
  drawChart("logChart", rtConfig("logarithmic", common, "Running time (skala log)"));
}
function downloadCsv() {
  if (!bench) return setMsg("Jalankan benchmark dulu sebelum mengekspor CSV.");
  const lines = ["n,W,iteratif_ms,rekursif_ms,memoization_ms,rasio_rek_iter,nilai_optimal,valid,ulangan,catatan"].concat(bench.rows.map(r => [
    r.n, r.W ?? "", r.iter ?? "", r.rec ?? "", r.memo ?? "", r.iter != null && r.rec != null ? r.rec / r.iter : "", r.bests[0] ?? "",
    r.bests.length < 2 ? "" : r.bests.every(b => b === r.bests[0]), ["iter", "rec", "memo"].map(k => r["reps_" + k] || "").join("/"), `"${r.notes.join("; ")}"`].join(",")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })); a.download = "running_time.csv"; a.click();
}

/* ---------------- Init ---------------- */
function buildNChips() {
  PRESET_N.forEach(n => {
    const b = document.createElement("button"); b.className = "chip" + (ui.benchSel.has(n) ? " on" : ""); b.textContent = n;
    b.addEventListener("click", () => {
      if (ui.benchSel.has(n)) { if (ui.benchSel.size > 1) ui.benchSel.delete(n); } else ui.benchSel.add(n);
      b.classList.toggle("on", ui.benchSel.has(n)); updateWarn();
    });
    $("nChips").appendChild(b);
  });
}
function updateWarn() {
  const a = ui.algo, naive = a !== "Iteratif" && $("recVar").value === "recnaive", big = [...ui.benchSel].some(n => n >= 26);
  $("recWarn").hidden = !naive; $("recWarn").style.borderColor = naive && big ? "#ef4444" : "";
  document.querySelectorAll("#algoSeg button").forEach(b => b.classList.toggle("on", b.dataset.algo === a));
}
async function onUpload(ev) {
  for (const f of ev.target.files) {
    try { store[f.name.replace(/\.csv$/i, "").toUpperCase()] = parseCSV(await f.text()); $("uploadName").textContent = f.name; }
    catch (e) { return setMsg(`${f.name}: ${e.message}`); }
  }
  runCase();
}
async function init() {
  if (typeof Chart !== "undefined") { Chart.defaults.color = "#9fb0c8"; Chart.defaults.borderColor = "#22304a"; }
  buildNChips(); updateWarn();
  $("upload").addEventListener("change", onUpload);
  ["from", "to", "synCount", "seed"].forEach(id => $(id).addEventListener("change", runCase));
  $("capW").addEventListener("change", () => { ui.wTouched = true; optimize(); });
  $("btnCase").addEventListener("click", () => { ui.wTouched = true; runCase(); });
  document.querySelectorAll("#algoSeg button").forEach(b => b.addEventListener("click", () => { ui.algo = b.dataset.algo; updateWarn(); if (ui.res) optimize(); }));
  $("recVar").addEventListener("change", updateWarn);
  document.querySelectorAll("#scaleSeg button").forEach(b => b.addEventListener("click", () => {
    ui.scale = b.dataset.scale; document.querySelectorAll("#scaleSeg button").forEach(x => x.classList.toggle("on", x === b)); drawRuntime(); }));
  $("btnBench").addEventListener("click", runBench);
  $("btnStop").addEventListener("click", stopBench);
  $("btnCsv").addEventListener("click", downloadCsv);
  $("btnPdf").addEventListener("click", () => window.print());
  $("common").addEventListener("change", drawRuntime);
  document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
  await runCase(); await runBench();
}
if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", init);
else module.exports = { parseCSV, stockMetrics, mkItem, genStocks };
