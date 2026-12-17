"use strict";
/* Tugas Besar Analisis Kompleksitas Algoritma - Topik 210
   Fibonacci Retracement: Fibonacci Rekursif Naif O(2^n) vs Iteratif O(n) */

const STOCKS = ["ADRO", "BBCA", "GOTO", "ITMG", "TLKM"];   // file data/KODE.csv
const MAX_ITER = 10000, MAX_REC = 35;
const COLORS = ["#8e44ad", "#2980b9", "#16a085", "#f39c12", "#c0392b"];
const store = {};          // cache data: kode -> baris harga
const charts = {};         // cache objek Chart.js
let sink = 0;              // mencegah optimasi membuang pemanggilan saat benchmark
let bench = null;          // hasil benchmark terakhir

/* ---------------- 1. Dua algoritma Fibonacci ---------------- */
// Iteratif: n penjumlahan -> Theta(n). Number cukup sampai F(70); di atasnya BigInt
// (F(10000) ~ 2000 digit melebihi batas Number).
function fibIter(n) {
  if (n <= 70) { let a = 0, b = 1; for (let i = 0; i < n; i++) { const t = a + b; a = b; b = t; } return a; }
  let a = 0n, b = 1n;
  for (let i = 0; i < n; i++) { const t = a + b; a = b; b = t; }
  return a;
}
// Rekursif naif: T(n) = T(n-1) + T(n-2) + c -> Theta(phi^n) = O(2^n)
function fibRec(n) { return n < 2 ? n : fibRec(n - 1) + fibRec(n - 2); }
const ALGOS = { Iteratif: fibIter, Rekursif: fibRec };

/* ---------------- 2. Logika Fibonacci retracement ---------------- */
// 61,8% = F(k)/F(k+1); 38,2% = F(k)/F(k+2); 23,6% = F(k)/F(k+3);
// 78,6% = akar(61,8%); 50% = konvensi (bukan rasio Fibonacci murni)
function fibRatios(fib, k) {
  const fk = fib(k), r618 = fk / fib(k + 1);
  return { "23.6%": fk / fib(k + 3), "38.2%": fk / fib(k + 2), "50%": 0.5,
           "61.8%": r618, "78.6%": Math.sqrt(r618) };
}
function findSwings(rows) {
  let hi = 0, lo = 0;
  rows.forEach((r, i) => { if (r.h > rows[hi].h) hi = i; if (r.l < rows[lo].l) lo = i; });
  return { high: rows[hi].h, low: rows[lo].l, iHigh: hi, iLow: lo,
           tHigh: rows[hi].t, tLow: rows[lo].t, uptrend: rows[lo].t < rows[hi].t };
}
// Uptrend: High - r*(High-Low). Downtrend: Low + r*(High-Low)
function retracementLevels(sw, ratios) {
  const rng = sw.high - sw.low, out = {};
  for (const [k, r] of Object.entries(ratios)) out[k] = sw.uptrend ? sw.high - r * rng : sw.low + r * rng;
  return out;
}

/* ---------------- 3. Data ---------------- */
function parseCSV(text) {
  const lines = text.trim().split(/\r?\n/);
  const head = lines[0].split(",").map(s => s.trim().toLowerCase());   // tidak peka huruf besar/kecil
  const idx = c => head.indexOf(c);
  const ti = ["timestamp", "datetime", "date", "time"].map(idx).find(i => i >= 0);
  const hi = idx("high"), li = idx("low"), ci = idx("close");
  if (ti === undefined || hi < 0 || li < 0 || ci < 0)
    throw new Error("Kolom wajib tidak lengkap. Kolom ada: " + head.join(", "));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(",");
    const t = new Date(p[ti].trim().replace(" ", "T"));
    const h = +p[hi], l = +p[li], c = +p[ci];
    if (isNaN(t) || !(h > 0) || !(l > 0) || !(c > 0)) continue;   // buang baris rusak/harga 0
    rows.push({ t, h, l, c });
  }
  if (!rows.length) throw new Error("File tidak berisi data harga yang valid.");
  return rows.sort((a, b) => a.t - b.t);
}
async function loadStock(code) {
  if (store[code]) return store[code];
  // 1) data tertanam (data/stocks.js) -> jalan tanpa server
  if (typeof window !== "undefined" && window.STOCK_CSV && window.STOCK_CSV[code])
    return (store[code] = parseCSV(window.STOCK_CSV[code]));
  // 2) fallback: baca data/KODE.csv (butuh server lokal)
  let res;
  try { res = await fetch(`data/${code}.csv`); } catch (e) { res = null; }
  if (!res || !res.ok)
    throw new Error(`Data ${code} tidak ditemukan. Pastikan data/stocks.js ada, atau pakai tombol "Unggah CSV".`);
  return (store[code] = parseCSV(await res.text()));
}

/* ---------------- 4. Benchmark ---------------- */
function parseSizes(text, max) {
  const vals = [...new Set(text.split(/[,;]/).map(s => s.trim()).filter(Boolean).map(Number))].sort((a, b) => a - b);
  if (!vals.length) return { err: "Isi minimal satu ukuran input." };
  if (vals.some(v => !Number.isInteger(v))) return { err: "Ukuran input harus bilangan bulat dipisah koma." };
  const bad = vals.filter(v => v < 0 || v > max);
  return bad.length ? { err: `Di luar batas 0-${max}: ${bad.join(", ")}` } : { vals };
}
// Waktu per panggilan (ms). performance.now() kasar (puluhan us), jadi panggilan cepat
// diulang sampai total >= 2 ms lalu dibagi jumlah panggilan.
function timeOnce(fn, n) {
  let m = 1;
  for (;;) {
    const t0 = performance.now();
    for (let i = 0; i < m; i++) sink += fn(n) === -1 ? 1 : 0;
    const dt = performance.now() - t0;
    if (dt >= 2 || m >= 1e6) return dt / m;
    m *= 2;
  }
}
function measure(fn, n, repeats) {
  let total = 0;
  for (let i = 0; i < repeats; i++) total += timeOnce(fn, n);
  return total / repeats;
}
function slope(xs, ys) {   // regresi linear sederhana
  const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
  return num / den;
}
function empiricalSummary(rows) {
  const out = [];
  const r = rows.filter(x => x.rec != null && x.n >= 20 && x.rec > 1);
  if (r.length >= 2) out.push(["Faktor pertumbuhan rekursif per kenaikan n (teori φ = 1,618)",
    Math.exp(slope(r.map(x => x.n), r.map(x => Math.log(x.rec)))).toFixed(3)]);
  const it = rows.filter(x => x.iter != null && x.n >= 50);
  if (it.length >= 2) out.push(["Kemiringan log-log iteratif (linear = 1)",
    slope(it.map(x => Math.log(x.n)), it.map(x => Math.log(x.iter))).toFixed(3)]);
  return out;
}

/* ---------------- 5. UI ---------------- */
const $ = id => document.getElementById(id);
const PRESET_ITER = [1, 10, 50, 100, 500, 1000, 5000, 10000];
const PRESET_REC = [1, 5, 10, 15, 20, 25, 30, 35];
const NAMES = { ADRO: "Adaro Energy Indonesia Tbk", BBCA: "Bank Central Asia Tbk", GOTO: "GoTo Gojek Tokopedia Tbk",
                ITMG: "Indo Tambangraya Megah Tbk", TLKM: "Telkom Indonesia Tbk" };
const LEVEL_COLOR = { "23.6%": "#a78bfa", "38.2%": "#60a5fa", "50%": "#34d399", "61.8%": "#fbbf24", "78.6%": "#f87171" };
const ui = { algo: "Keduanya", recSel: new Set(PRESET_REC), scale: "linear", sw: null, code: "" };

const fmtIdr = v => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = d => d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
const fmtShort = v => v >= 100 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toPrecision(2);
const fmtMs = v => v == null ? "-" : Number(v).toPrecision(4);
const setHtml = (ids, html) => ids.forEach(i => { $(i).innerHTML = html; });
const table = (h, rows) => "<table><thead><tr>" + h.map(x => `<th>${x}</th>`).join("") + "</tr></thead><tbody>" +
  rows.map(r => "<tr>" + r.map(c => `<td>${c}</td>`).join("") + "</tr>").join("") + "</tbody></table>";

function setMsg(text) { const m = $("msg"); m.hidden = !text; m.textContent = text || ""; }
function showTab(name) {
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  ["dash", "rt", "case", "teori", "tim"].forEach(t => { $("tab-" + t).hidden = t !== name; });
  Object.values(charts).forEach(c => c.resize());          // grafik di tab tersembunyi perlu di-resize
}
function addStockOption(code) {
  if ([...$("stock").options].some(o => o.value === code)) return;
  const o = document.createElement("option"); o.value = code;
  o.textContent = `${code} (${NAMES[code] || "data unggahan"})`; $("stock").appendChild(o);
}
function drawChart(id, config) {
  if (typeof Chart === "undefined") { setMsg("Library grafik (lib/chart.umd.js) tidak termuat. Pastikan folder lib/ ikut diekstrak."); return; }
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart($(id), config);
}
function updateVisibility() {
  const a = ui.algo;
  $("grpIter").classList.toggle("dim", a === "Rekursif");
  $("grpRec").classList.toggle("dim", a === "Iteratif");
  document.querySelectorAll("#algoSeg button").forEach(b => b.classList.toggle("on", b.dataset.algo === a));
}
function buildChips() {
  $("recChips").innerHTML = "";
  PRESET_REC.forEach(n => {
    const b = document.createElement("button"); b.className = "chip on"; b.textContent = n;
    b.addEventListener("click", () => {
      if (ui.recSel.has(n)) { if (ui.recSel.size > 1) ui.recSel.delete(n); } else ui.recSel.add(n);
      b.classList.toggle("on", ui.recSel.has(n));
    });
    $("recChips").appendChild(b);
  });
}

async function onStockChange() {
  setMsg("");
  try {
    const rows = await loadStock($("stock").value);
    const iso = d => { const p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
    $("from").value = iso(rows[0].t); $("to").value = iso(rows[rows.length - 1].t);
    if (STOCKS.includes($("stock").value)) $("uploadName").textContent = "Data bawaan terpasang";
    $("uploadInfo").textContent = `${rows.length.toLocaleString("id-ID")} baris (setelah pembersihan)`;
    await runCase();
  } catch (e) { setMsg("Error: " + e.message); }
}
async function onUpload(ev) {
  for (const f of ev.target.files) {
    try {
      const code = f.name.replace(/\.csv$/i, "").toUpperCase();
      store[code] = parseCSV(await f.text()); addStockOption(code); $("stock").value = code;
      $("uploadName").textContent = f.name;
    } catch (e) { setMsg(`${f.name}: ${e.message}`); return; }
  }
  onStockChange();
}

/* ---- Studi kasus retracement ---- */
async function runCase() { try { await runCaseInner(); } catch (e) { setMsg("Error: " + e.message); console.error(e); } }
async function runCaseInner() {
  setMsg("");
  const code = $("stock").value; ui.code = code;
  let rows = await loadStock(code);
  const from = $("from").value ? new Date($("from").value + "T00:00:00") : rows[0].t;
  const to = $("to").value ? new Date($("to").value + "T23:59:59") : rows[rows.length - 1].t;
  rows = rows.filter(r => r.t >= from && r.t <= to);
  if (rows.length < 2) return setMsg("Data pada periode ini kurang dari 2 baris.");
  const k = Math.min(25, Math.max(5, parseInt($("k").value) || 20));
  const names = ui.algo === "Keduanya" ? ["Iteratif", "Rekursif"] : [ui.algo];

  const sw = ui.sw = findSwings(rows), ratios = {}, levels = {}, tms = {};
  for (const nm of names) {
    const t0 = performance.now();
    ratios[nm] = fibRatios(ALGOS[nm], k); tms[nm] = performance.now() - t0;
    levels[nm] = retracementLevels(sw, ratios[nm]);
  }
  const main = names[0], keys = Object.keys(ratios[main]);
  let same = null;
  if (names.length === 2) {
    const okFib = [0, 1, 2, 3].every(i => fibIter(k + i) === fibRec(k + i));
    const okLvl = keys.every(x => Math.abs(levels.Iteratif[x] - levels.Rekursif[x]) <= 1e-9 * Math.max(1, Math.abs(levels.Iteratif[x])));
    same = okFib && okLvl;
  }
  $("tabCaseLabel").textContent = `↘ Retracement Saham (${code})`;
  $("ttlTable").textContent = $("ttlTable2").textContent = `Tabel Fibonacci Retracement (${code})`;
  $("ttlPrice").textContent = `Grafik Harga Saham & Level Fibonacci Retracement (${code})`;
  const head = ["Rasio", "Nilai Rasio", ...names.map(n => "Level " + n), ...(same === null ? [] : ["Status Validasi"])];
  const html = table(head, keys.map(x => [x, ratios[main][x].toFixed(3), ...names.map(n => "Rp " + fmtIdr(levels[n][x])),
    ...(same === null ? [] : [same ? '<span class="okc">Identik ✓</span>' : '<span class="badc">Berbeda ✗</span>'])]));
  setHtml(["levelTable", "levelTable2"], html);
  $("validation").innerHTML = same === null ? "" :
    `<div class="valid ${same ? "" : "bad"}">${same ? "✓ Validasi Berhasil: Hasil Iteratif & Rekursif 100% Identik" : "✗ Validasi gagal: hasil berbeda"}</div>`;
  $("caseNote").textContent = "Waktu hitung rasio: " + names.map(n => `${n} ${tms[n].toFixed(4)} ms`).join(", ") +
    ". Catatan: 50% adalah konvensi, bukan rasio Fibonacci murni.";
  renderCards();

  const labels = rows.map(r => r.t.toLocaleString("sv-SE").slice(0, 16));
  const marks = rows.map((_, i) => i === sw.iHigh ? sw.high : i === sw.iLow ? sw.low : null);
  for (const id of ["priceChart", "priceChart2"]) {
    const ds = [{ label: "Close", data: rows.map(r => r.c), borderColor: "#94a3b8", borderWidth: 1.2, pointRadius: 0 },
      { label: "Swing High/Low", data: marks, showLine: false, pointRadius: 6, pointBackgroundColor: "#ef4444", borderColor: "#ef4444" }];
    keys.forEach(x => ds.push({ label: `${x}: Rp ${fmtIdr(levels[main][x])}`, data: rows.map(() => levels[main][x]),
      borderColor: LEVEL_COLOR[x], borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0 }));
    drawChart(id, { type: "line", data: { labels, datasets: ds }, options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { labels: { boxWidth: 12 } } },
      scales: { x: { ticks: { maxTicksLimit: 6 } }, y: { title: { display: true, text: "Harga (IDR)" } } } } });
  }
}

/* ---- Kartu metrik ---- */
function renderCards() {
  const sw = ui.sw; if (!sw) return;
  const last = key => bench ? [...bench.rows].reverse().find(r => r[key] != null) : null;
  const li = last("iter"), lr = last("rec");
  const down = !sw.uptrend;
  $("metrics").innerHTML =
    `<div class="mcard"><small>Swing High</small><b>Rp ${sw.high.toLocaleString("id-ID")}</b><span>${fmtDate(sw.tHigh)}</span></div>` +
    `<div class="mcard"><small>Swing Low</small><b>Rp ${sw.low.toLocaleString("id-ID")}</b><span>${fmtDate(sw.tLow)}</span></div>` +
    `<div class="mcard ${down ? "bear" : "bull"}"><small>Tren Saham</small><b>${down ? "Bearish / Turun ↘" : "Bullish / Naik ↗"}</b><span>&nbsp;</span></div>` +
    `<div class="mcard ti"><small>Waktu Iteratif${li ? ` (n=${li.n.toLocaleString("id-ID")})` : ""}</small><b>${li ? fmtShort(li.iter) + " ms" : "-"}</b><span>O(n) Linier</span></div>` +
    `<div class="mcard tr"><small>Waktu Rekursif${lr ? ` (n=${lr.n})` : ""}</small><b>${lr ? fmtShort(lr.rec) + " ms" : "-"}</b><span>O(2^n) Eksponensial</span></div>`;
}

/* ---- Benchmark ---- */
async function runBench() { try { await runBenchInner(); } catch (e) { $("btnRun").disabled = false; setMsg("Error: " + e.message); console.error(e); } }
async function runBenchInner() {
  const repeats = Math.min(20, Math.max(1, parseInt($("repeats").value) || 5));
  const maxIter = PRESET_ITER[+$("iterSlider").value];
  const sizes = {};
  if (ui.algo !== "Rekursif") sizes.Iteratif = PRESET_ITER.filter(v => v <= maxIter);
  if (ui.algo !== "Iteratif") sizes.Rekursif = [...ui.recSel].sort((a, b) => a - b);
  const tasks = Object.entries(sizes).flatMap(([nm, v]) => v.map(n => [nm, n]));
  const byN = {};
  $("btnRun").disabled = true;
  for (let i = 0; i < tasks.length; i++) {
    const [nm, n] = tasks[i];
    $("progress").textContent = `Mengukur ${nm} n=${n} (${i + 1}/${tasks.length})...`;
    await new Promise(r => setTimeout(r, 20));
    const row = byN[n] = byN[n] || { n };
    row[nm === "Iteratif" ? "iter" : "rec"] = measure(ALGOS[nm], n, repeats);
  }
  $("btnRun").disabled = false; $("progress").textContent = "Selesai.";
  bench = { rows: Object.values(byN).sort((a, b) => a.n - b.n), repeats };
  renderBench();
}
function rtConfig(type, common, title) {
  const rows = common ? bench.rows.filter(r => r.n <= MAX_REC) : bench.rows, ds = [];
  for (const [key, label, color] of [["iter", "O(n) Iteratif", "#22d3ee"], ["rec", "O(2^n) Rekursif Naif", "#ef4444"]])
    if (rows.some(r => r[key] != null)) ds.push({ label, borderColor: color, backgroundColor: color, tension: 0.2,
      data: rows.filter(r => r[key] != null).map(r => ({ x: r.n, y: r[key] })) });
  return { type: "line", data: { datasets: ds }, options: { responsive: true, maintainAspectRatio: false, animation: false,
    plugins: { title: { display: !!title, text: title }, legend: { display: !!title } },
    scales: { x: { type: "linear", title: { display: true, text: "Ukuran input n" } },
              y: { type, title: { display: true, text: "Waktu (ms)" } } } } };
}
function renderBench() {
  const { rows, repeats } = bench;
  $("benchTable").innerHTML = table(["n", "Iteratif (ms)", "Rekursif (ms)", "Rasio Rek/Iter", "Ulangan"],
    rows.map(r => [r.n, fmtMs(r.iter), fmtMs(r.rec),
      r.iter != null && r.rec != null ? (r.rec / r.iter).toLocaleString("en-US", { maximumFractionDigits: 1 }) : "-", repeats]));
  const sum = empiricalSummary(rows).map(([l, v]) => `<div class="mcard"><small>${l}</small><b>${v}</b></div>`).join("");
  setHtml(["summary", "empirical"], sum || '<p class="note">Butuh minimal 2 ukuran n (rekursif n ≥ 20, iteratif n ≥ 50) untuk estimasi.</p>');
  drawRuntime(); renderCards();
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
  const lines = ["n,iteratif_ms,rekursif_ms,rasio_rek_iter"].concat(bench.rows.map(r =>
    [r.n, r.iter ?? "", r.rec ?? "", r.iter != null && r.rec != null ? r.rec / r.iter : ""].join(",")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = "running_time.csv"; a.click();
}

async function runAll() { await runCase(); await runBench(); }
async function init() {
  if (typeof Chart !== "undefined") { Chart.defaults.color = "#9fb0c8"; Chart.defaults.borderColor = "#22304a"; }
  STOCKS.forEach(addStockOption);
  buildChips(); updateVisibility();
  $("stock").addEventListener("change", onStockChange);
  $("upload").addEventListener("change", onUpload);
  $("from").addEventListener("change", runCase); $("to").addEventListener("change", runCase);
  $("k").addEventListener("change", runCase);
  $("iterSlider").addEventListener("input", () => { $("iterVal").textContent = PRESET_ITER[+$("iterSlider").value].toLocaleString("id-ID"); });
  document.querySelectorAll("#algoSeg button").forEach(b => b.addEventListener("click", () => { ui.algo = b.dataset.algo; updateVisibility(); runCase(); }));
  document.querySelectorAll("#scaleSeg button").forEach(b => b.addEventListener("click", () => {
    ui.scale = b.dataset.scale; document.querySelectorAll("#scaleSeg button").forEach(x => x.classList.toggle("on", x === b)); drawRuntime(); }));
  $("btnRun").addEventListener("click", runAll);
  $("btnCsv").addEventListener("click", downloadCsv);
  $("btnPdf").addEventListener("click", () => window.print());
  $("common").addEventListener("change", drawRuntime);
  document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
  await onStockChange(); await runBench();
}
if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", init);
else module.exports = { fibIter, fibRec, fibRatios, findSwings, retracementLevels, parseCSV, parseSizes, empiricalSummary };
