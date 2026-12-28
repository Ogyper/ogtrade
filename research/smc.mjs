// Backtest of two "smart money" signals, after costs: the fair value gap and the liquidity sweep. Usage: node research/smc.mjs
// Every number below was fixed before the first run. Do not tune them on the result.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COST } from "./engine.mjs";
import { atrs, SWING, swings } from "../trader/chart.mjs";

const MIN_GAP = 0.25 /* ATR */, WAIT = 48 /* bars for the price to come back into the gap */, OLD = 12 /* bars a swing must stand */, LOOK = 300, HOLD = 72, TARGET = 2 /* R */;

/** Three bars that leave a hole between the first and the third. Enter at the middle of the hole when the price comes back, stop behind the middle bar. */
export function gaps(b, atr = atrs(b)) {
  const out = [];
  for (let i = LOOK; i < b.length; i++) {
    const up = b[i][3] - b[i - 2][2], down = b[i - 2][3] - b[i][2];
    if (up >= MIN_GAP * atr[i]) out.push({ i, side: 1, limit: b[i][3] - up / 2, stop: b[i - 1][3] });
    else if (down >= MIN_GAP * atr[i]) out.push({ i, side: -1, limit: b[i][2] + down / 2, stop: b[i - 1][2] });
  }
  return out;
}
/** A bar goes through an old swing that nobody has touched since, and closes back inside. Enter at the next open, stop behind the wick. */
export function sweeps(b, atr = atrs(b), sw = swings(b)) {
  const out = []; let open = [], z = 0;
  for (let i = 1; i < b.length; i++) {
    while (z < sw.length && sw[z].i + SWING < i) open.push(sw[z++]);
    const [, , h, l, c] = b[i], hit = { 1: null, "-1": null }; // key: side of the trade
    open = open.filter((s) => {
      if (s.i < i - LOOK) return false;
      if (s.side > 0 ? h <= s.px : l >= s.px) return true;
      if (i - s.i >= OLD && (s.side > 0 ? c < s.px : c > s.px)) hit[-s.side] = s;
      return false;
    });
    if (i < LOOK || (hit[1] && hit[-1])) continue; // through both sides in one bar says nothing
    if (hit[1]) out.push({ i, side: 1, stop: l - 0.1 * atr[i] });
    if (hit[-1]) out.push({ i, side: -1, stop: h + 0.1 * atr[i] });
  }
  return out;
}
/** Result in R after costs, or null when the order never filled. The stop counts first when one bar touches both. */
export function play(b, s, cost) {
  let j = s.i + 1, entry;
  if (j >= b.length) return null;
  if (s.limit === undefined) entry = b[j][1];
  else {
    while (j < b.length && j <= s.i + WAIT && (s.side > 0 ? b[j][3] > s.limit : b[j][2] < s.limit)) j++;
    if (j >= b.length || j > s.i + WAIT) return null;
    entry = s.side > 0 ? Math.min(s.limit, b[j][1]) : Math.max(s.limit, b[j][1]);
  }
  const risk = s.side * (entry - s.stop), first = j, end = j + HOLD - 1; if (!(risk > 0) || end >= b.length) return null;
  const goal = entry + s.side * TARGET * risk; let exit = b[end][4];
  for (; j <= end; j++) {
    if (s.side > 0 ? b[j][3] <= s.stop : b[j][2] >= s.stop) { exit = j === first ? s.stop : s.side > 0 ? Math.min(s.stop, b[j][1]) : Math.max(s.stop, b[j][1]); break; }
    if (s.limit !== undefined && j === first) continue; // the order inside the bar of the fill is unknown, so its high does not count as a win
    if (s.side > 0 ? b[j][2] >= goal : b[j][3] <= goal) { exit = goal; break; }
  }
  const costR = (cost * (entry + exit)) / risk;
  return { t: b[first][0], r: (s.side * (exit - entry)) / risk - costR, costR, risk };
}
export function four(b) {
  const out = [];
  for (const [t, o, h, l, c] of b) { const k = t - (t % 144e5), x = out.at(-1); if (x?.[0] === k) { x[2] = Math.max(x[2], h); x[3] = Math.min(x[3], l); x[4] = c; } else out.push([k, o, h, l, c]); }
  return out;
}
const mean = (l) => l.reduce((s, x) => s + x, 0) / l.length;
/** t value with one week as one observation: trades of the same week, also in other markets, are not independent. */
export function weekly(l, m = mean(l.map((x) => x.r))) {
  const w = {}; for (const x of l) w[Math.floor(x.t / 6048e5)] = (w[Math.floor(x.t / 6048e5)] ?? 0) + x.r - m;
  return m / (Math.sqrt(Object.values(w).reduce((s, x) => s + x * x, 0)) / l.length);
}

async function main() {
  const dir = fileURLToPath(new URL("../data/perp/", import.meta.url)), HL = ["HYPE"];
  for (const n of HL) if (!existsSync(`${dir}${n}.json`)) {
    const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin: n, interval: "1h", startTime: Date.now() - 5000 * 36e5, endTime: Date.now() } }) });
    if (!r.ok) throw new Error(`Hyperliquid ${r.status}`);
    writeFileSync(`${dir}${n}.json`, JSON.stringify((await r.json()).filter((x) => x.t + 36e5 <= Date.now()).map((x) => [x.t, +x.o, +x.h, +x.l, +x.c])));
  }
  const names = ["BTC", "ETH", "HYPE", ...["SP500", "NVDA", "TSLA", "META", "AAPL", "SPCX", "ANT", "GOLD"].map((x) => `xyz_${x}`)], all = [];
  let seed = 7; const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (const n of names) for (const tf of ["1h", "4h"]) {
    const h = JSON.parse(readFileSync(`${dir}${n}.json`, "utf8")), b = tf === "1h" ? h : four(h), cost = n.startsWith("xyz") ? COST.stock : COST.crypto, atr = atrs(b);
    const sum = [0]; for (const x of b) sum.push(sum.at(-1) + x[4]);
    for (const [signal, list] of [["gap", gaps(b, atr)], ["sweep", sweeps(b, atr)]]) for (const s of list) {
      const x = play(b, s, cost); if (!x) continue;
      // Control: the same side and the same stop distance in ATR, at ten random moments within 30 days of the trade.
      const luck = []; for (let k = 0; k < 10; k++) {
        const span = tf === "1h" ? 720 : 180, i = Math.max(LOOK, Math.min(b.length - HOLD - 2, s.i + Math.round((random() * 2 - 1) * span))), y = play(b, { i, side: s.side, stop: b[i + 1]?.[1] - s.side * (x.risk / atr[s.i]) * atr[i] }, cost); if (y) luck.push(y.r);
      }
      all.push({ ...x, n, tf, signal, side: s.side, trend: s.side * (b[s.i][4] - (sum[s.i + 1] - sum[s.i - 199]) / 200) > 0, luck: luck.length ? mean(luck) : 0 });
    }
  }
  const line = (label, l) => {
    if (l.length < 20) return console.log(label.padEnd(26), `only ${l.length} trades`);
    const m = mean(l.map((x) => x.r)), edge = l.map((x) => ({ t: x.t, r: x.r - x.luck }));
    console.log(label.padEnd(26), String(l.length).padStart(6), "trades  win", `${Math.round((100 * l.filter((x) => x.r > 0).length) / l.length)}%`, " net", m.toFixed(3).padStart(6), "R  t", weekly(l).toFixed(1).padStart(5), "  before costs", (m + mean(l.map((x) => x.costR))).toFixed(3).padStart(6), "  random", mean(l.map((x) => x.luck)).toFixed(3).padStart(6), "  better than random", mean(edge.map((x) => x.r)).toFixed(3).padStart(6), "t", weekly(edge).toFixed(1));
  };
  console.log("Pass: net above 0 with t above 3, better than random, and above 0 in every part. 8 new rules.");
  for (const signal of ["gap", "sweep"]) for (const tf of ["1h", "4h"]) for (const trend of [false, true]) {
    const l = all.filter((x) => x.signal === signal && x.tf === tf && (!trend || x.trend)), cut = Date.UTC(2024, 0, 1), big = (x) => x.n === "BTC" || x.n === "ETH";
    line(`${signal} ${tf}${trend ? ", with trend" : ""}`, l);
    line("   BTC ETH 2020-2023", l.filter((x) => big(x) && x.t < cut)); line("   BTC ETH 2024-2026", l.filter((x) => big(x) && x.t >= cut)); line("   other 9 markets", l.filter((x) => !big(x)));
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
