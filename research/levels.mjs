// Backtest of the support/resistance setups in trader/chart.mjs, after costs. Usage: node research/levels.mjs [5m]
// 1h uses data/perp. 5m (scalping) downloads one year of BTC and ETH into data/perp5m the first time.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COST } from "./engine.mjs";
import { atrs, LOOKBACK, setupAt, SWING, swings, zones } from "../trader/chart.mjs";

const scalp = process.argv[2] === "5m", dir = (d) => fileURLToPath(new URL(`../data/${d}/`, import.meta.url));
// Rules tried so far in this project: R1 to R7, then 4 setups with and without a trend filter on two timeframes.
export const TRIALS = 7 + 16, EXAM = Date.UTC(2026, 10, 1);

async function fiveMinutes(s) {
  const file = `${dir("perp5m")}${s}.json`;
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  mkdirSync(dir("perp5m"), { recursive: true });
  const step = 1000 * 3e5, from = Date.UTC(2025, 11, 22), starts = [];
  for (let t = from; t < Date.now(); t += step) starts.push(t);
  const rows = [];
  for (let i = 0; i < starts.length; i += 6) {
    const got = await Promise.all(starts.slice(i, i + 6).map((t) => fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${s}USDT&interval=5m&limit=1000&startTime=${t}&endTime=${t + step - 1}`).then((r) => { if (!r.ok) throw new Error(`Binance ${r.status}`); return r.json(); })));
    rows.push(...got.flat().map((x) => [x[0], +x[1], +x[2], +x[3], +x[4]]));
  }
  writeFileSync(file, JSON.stringify(rows)); return rows;
}
/** Enter at the next open, stop at the setup's stop, target 2R, out after 72 bars. Stop first when one bar touches both. */
function trades(b, cost) {
  const atr = atrs(b), sw = swings(b), out = [], busy = {}; let a = 0, z = 0, sum = 0;
  for (let i = 0; i < b.length - 1; i++) {
    sum += b[i][4]; if (i >= 200) sum -= b[i - 200][4];
    while (z < sw.length && sw[z].i + SWING < i) z++;
    while (a < z && sw[a].i < i - LOOKBACK) a++;
    if (i < LOOKBACK) continue;
    const s = setupAt(b[i - 1][4], b[i], zones(sw.slice(a, z), atr[i]), atr[i]);
    if (!s || i < (busy[s.setup] ?? 0)) continue;
    const entry = b[i + 1][1], risk = s.side * (entry - s.stop); if (!(risk > 0)) continue;
    let j = i + 1, exit = null;
    for (; j < Math.min(b.length, i + 73); j++) {
      if (s.side > 0 ? b[j][3] <= s.stop : b[j][2] >= s.stop) { exit = s.side > 0 ? Math.min(s.stop, b[j][1]) : Math.max(s.stop, b[j][1]); break; }
      const goal = entry + s.side * 2 * risk;
      if (s.side > 0 ? b[j][2] >= goal : b[j][3] <= goal) { exit = goal; break; }
    }
    if (exit === null) { j = Math.min(b.length - 1, i + 72); exit = b[j][4]; }
    busy[s.setup] = j;
    out.push({ t: b[i][0], setup: s.setup, withTrend: s.side * (b[i][4] - sum / 200) > 0, r: (s.side * (exit - entry)) / risk - (cost * (entry + exit)) / risk, costR: (cost * (entry + exit)) / risk });
  }
  return out;
}
const names = scalp ? ["BTC", "ETH"] : ["BTC", "ETH", "xyz_TSLA", "xyz_SPCX"], all = [];
for (const n of names) {
  const b = scalp ? await fiveMinutes(n) : JSON.parse(readFileSync(`${dir("perp")}${n}.json`, "utf8"));
  all.push(...trades(b, n.startsWith("xyz") ? COST.stock : COST.crypto).map((x) => ({ ...x, n })));
}
const line = (label, l) => {
  if (l.length < 2) return console.log(label.padEnd(34), "too few trades");
  const m = l.reduce((s, x) => s + x.r, 0) / l.length, sd = Math.sqrt(l.reduce((s, x) => s + (x.r - m) ** 2, 0) / l.length);
  console.log(label.padEnd(34), String(l.length).padStart(6), "trades  win", `${Math.round((100 * l.filter((x) => x.r > 0).length) / l.length)}%`.padStart(4), " net", m.toFixed(3).padStart(7), "R  before costs", (m + l.reduce((s, x) => s + x.costR, 0) / l.length).toFixed(3).padStart(7), "R  t", ((m / sd) * Math.sqrt(l.length)).toFixed(2));
};
console.log(`${scalp ? "5 minute" : "1 hour"} bars, target 2R. Pass needs t above 3 and a positive exam part. Rules tried so far: ${TRIALS}`);
for (const setup of ["bounce", "reject", "breakout", "breakdown"]) for (const f of [false, true]) {
  const l = all.filter((x) => x.setup === setup && (!f || x.withTrend));
  line(`${setup}${f ? ", with the trend" : ""}`, l); line("  exam, from 2026-11-01", l.filter((x) => x.t >= EXAM));
}
for (const n of names) line(`all setups, ${n}`, all.filter((x) => x.n === n));
