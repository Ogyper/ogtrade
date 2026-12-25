// The rule tester. A rule is data, never code: conditions on known features, a side and a holding time.
// { name, side: "long"|"short", markets: [coin], when: [{ feature, op: ">"|"<", value }], holdHours }
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COST } from "./engine.mjs";

export const HOUR = 36e5, MARKETS = { BTC: "crypto", ETH: "crypto", "xyz:TSLA": "stock", "xyz:SPCX": "stock", "xyz:ANT": "stock" };
const MIN_TRADES = 60, WARM = 720;
/** Every feature uses only bars and funding known at the close of bar i. */
export const FEATURES = {
  fundingRank: "average funding of the last 24 h, ranked 0-100 against its previous 90 days",
  fundingDay: "average funding of the last 24 h, in percent per day",
  ret4: "price change over 4 h, percent", ret24: "price change over 24 h, percent", ret72: "price change over 72 h, percent", ret168: "price change over 7 days, percent", ret672: "price change over 28 days, percent",
  z24: "distance from the 24 h average, in standard deviations", z168: "distance from the 7 day average, in standard deviations",
  pos120: "place in the 5 day range, 0 low to 100 high", pos480: "place in the 20 day range, 0 low to 100 high",
  volRatio: "volatility of the last 24 h divided by that of the last 30 days", hourUtc: "hour of day, UTC, 0-23", weekday: "0 Sunday to 6 Saturday, UTC",
};

/** bars: [ms, o, h, l, c]; funding: Map of hour start -> hourly rate. */
export function features(b, funding) {
  const n = b.length, out = Object.fromEntries(Object.keys(FEATURES).map((k) => [k, new Array(n).fill(null)]));
  const c = b.map((r) => r[4]), day = new Array(n).fill(null);
  const cum = (f) => { const s = [0]; for (let i = 0; i < n; i++) s.push(s[i] + f(i)); return s; };
  const S = cum((i) => c[i]), Q = cum((i) => c[i] * c[i]), R = cum((i) => (i ? Math.log(c[i] / c[i - 1]) ** 2 : 0)), F = cum((i) => funding.get(b[i][0]) ?? 0), K = cum((i) => (funding.has(b[i][0]) ? 1 : 0));
  const span = (A, i, w) => A[i + 1] - A[i + 1 - w];
  const sorted = [], find = (v) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < v) lo = m + 1; else hi = m; } return lo; };
  for (let i = 0; i < n; i++) {
    const d = new Date(b[i][0] + HOUR); out.hourUtc[i] = d.getUTCHours(); out.weekday[i] = d.getUTCDay();
    for (const w of [4, 24, 72, 168, 672]) if (i >= w) out[`ret${w}`][i] = (c[i] / c[i - w] - 1) * 100;
    for (const w of [24, 168]) if (i >= w) { const m = span(S, i, w) / w, v = span(Q, i, w) / w - m * m; out[`z${w}`][i] = v > 0 ? (c[i] - m) / Math.sqrt(v) : 0; }
    for (const w of [120, 480]) if (i >= w) { let hi = -Infinity, lo = Infinity; for (let j = i - w + 1; j <= i; j++) { hi = Math.max(hi, b[j][2]); lo = Math.min(lo, b[j][3]); } out[`pos${w}`][i] = hi > lo ? ((c[i] - lo) / (hi - lo)) * 100 : 50; }
    if (i > 720) out.volRatio[i] = Math.sqrt(span(R, i, 24) / 24 / (span(R, i, 720) / 720 || 1));
    if (i >= 24 && span(K, i, 24) >= 20) day[i] = (span(F, i, 24) / span(K, i, 24)) * 2400;
    out.fundingDay[i] = day[i];
    // Rank against the previous 90 days only, then add today to the sorted window.
    if (day[i] !== null && sorted.length >= 1440) { const below = find(day[i]); let same = 0; while (sorted[below + same] === day[i]) same++; out.fundingRank[i] = ((below + same / 2) / sorted.length) * 100; }
    if (i >= 2160 && day[i - 2160] !== null) sorted.splice(find(day[i - 2160]), 1);
    if (day[i] !== null) sorted.splice(find(day[i]), 0, day[i]);
  }
  return out;
}

/** Throws on anything that is not a plain rule over known features. */
export function checkRule(r) {
  if (!r || !["long", "short"].includes(r.side)) throw new Error("side must be long or short");
  const markets = [...new Set(r.markets ?? [])]; if (!markets.length || !markets.every((m) => Object.hasOwn(MARKETS, m))) throw new Error("unknown market");
  const when = (r.when ?? []).map((w) => { if (!Object.hasOwn(FEATURES, w?.feature ?? "") || ![">", "<"].includes(w.op) || !Number.isFinite(w.value)) throw new Error(`bad condition ${JSON.stringify(w)}`); return { feature: w.feature, op: w.op, value: w.value }; });
  if (!when.length || when.length > 4) throw new Error("a rule needs 1 to 4 conditions");
  if (!(Number.isInteger(r.holdHours) && r.holdHours >= 4 && r.holdHours <= 336)) throw new Error("holdHours must be a whole number from 4 to 336");
  return { name: String(r.name ?? "rule").slice(0, 100), side: r.side, markets, when, holdHours: r.holdHours };
}
/** What simply holding for `hold` hours returned on average, per UTC year, in percent. */
function drift(b, hold) {
  const by = new Map();
  for (let i = WARM + 1; i + hold < b.length; i++) if (b[i + hold][0] - b[i][0] === hold * HOUR) { const y = new Date(b[i][0]).getUTCFullYear(), g = by.get(y) ?? [0, 0]; g[0] += (b[i + hold][1] / b[i][1] - 1) * 100; g[1]++; by.set(y, g); }
  return new Map([...by].map(([y, [sum, n]]) => [y, sum / n]));
}
/** Signal at the close of a bar, entry at the next open, exit at the open holdHours later. No overlap per market. Returns are net, in percent of the position; `excess` also takes away what the market did anyway in that year. */
export function replay(rule, coin, b, f, funding, from = 0) {
  const side = rule.side === "long" ? 1 : -1, cost = 200 * COST[MARKETS[coin]], usual = drift(b, rule.holdHours), out = [];
  for (let i = WARM; i + 1 + rule.holdHours < b.length; i++) {
    if (b[i][0] < from || !rule.when.every((w) => { const v = f[w.feature][i]; return v !== null && (w.op === ">" ? v > w.value : v < w.value); })) continue;
    const a = i + 1, z = a + rule.holdHours; if (b[z][0] - b[a][0] !== rule.holdHours * HOUR) continue; // a gap in the candles
    let paid = 0; for (let j = a; j < z; j++) paid += (funding.get(b[j][0]) ?? 0) * 100;
    const gross = side * (b[z][1] / b[a][1] - 1) * 100;
    const net = gross - cost - side * paid;
    out.push({ t: b[a][0], coin, gross, net, excess: net - side * usual.get(new Date(b[a][0]).getUTCFullYear()) });
    i = z - 1;
  }
  return out;
}
export function summary(trades, field = "net") {
  const n = trades.length; if (n < 2) return { n, mean: n ? trades[0][field] : 0, gross: n ? trades[0].gross : 0, win: 0, t: 0 };
  // Trades that start on the same day in two markets move together, so they count as one observation.
  const days = new Map(); for (const x of trades) { const k = Math.floor(x.t / (24 * HOUR)); if (!days.has(k)) days.set(k, []); days.get(k).push(x[field]); }
  const v = [...days.values()].map((l) => l.reduce((a, x) => a + x, 0) / l.length), avg = (l) => l.reduce((a, x) => a + x, 0) / l.length, m = avg(v), sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, v.length - 1));
  return { n, mean: avg(trades.map((x) => x[field])), gross: avg(trades.map((x) => x.gross)), win: trades.filter((x) => x[field] > 0).length / n, t: sd ? (m / sd) * Math.sqrt(v.length) : 0 };
}
/** Expected best t of `trials` worthless rules (Bailey and others, 2014), never below 3. */
export function bar(trials) {
  const g = 0.5772156649, inv = (p) => { let lo = -9, hi = 9; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (cdf(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; };
  return trials < 2 ? 3 : Math.max(3, (1 - g) * inv(1 - 1 / trials) + g * inv(1 - 1 / (trials * Math.E)));
}
function cdf(x) { // Zelen and Severo
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), p = 1 - 0.3989422804 * Math.exp((-x * x) / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? p : 1 - p;
}
/** The full test: all trades, both halves of the period, each market, and the pass mark. `data` is { coin: { bars, features, funding } }. */
export function judge(rule, data, trials) {
  const all = rule.markets.flatMap((c) => replay(rule, c, data[c].bars, data[c].features, data[c].funding)).sort((a, b) => a.t - b.t);
  const mid = all.length ? (all[0].t + all.at(-1).t) / 2 : 0, total = summary(all), halves = [summary(all.filter((x) => x.t < mid)), summary(all.filter((x) => x.t >= mid))], markets = Object.fromEntries(rule.markets.map((c) => [c, summary(all.filter((x) => x.coin === c))])), need = bar(trials);
  const why = [];
  if (total.n < MIN_TRADES) why.push(`only ${total.n} trades`);
  if (!(total.t > need)) why.push(`t is ${total.t.toFixed(2)}, needs ${need.toFixed(2)}`);
  if (!halves.every((h) => h.mean > 0)) why.push("not positive in both halves");
  if (!Object.values(markets).every((m) => m.mean > 0)) why.push("not positive in every market");
  // The same marks again without the market's own move, so that a long rule cannot pass just because prices rose.
  const excess = summary(all, "excess"), left = [all.filter((x) => x.t < mid), all.filter((x) => x.t >= mid), ...rule.markets.map((c) => all.filter((x) => x.coin === c))];
  if (!(excess.t > need)) why.push(`t without the market's own move is ${excess.t.toFixed(2)}, needs ${need.toFixed(2)}`);
  if (!left.every((l) => summary(l, "excess").mean > 0)) why.push("not better than the market's own move in every half and market");
  return { total, excess, halves, markets, need, from: all[0]?.t ?? null, pass: !why.length, why };
}

const DIR = fileURLToPath(new URL("../data/", import.meta.url));
async function post(body) {
  for (let i = 0; ; i++) {
    const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r?.ok) return r.json();
    if (i === 5) throw new Error(`Hyperliquid ${body.type} failed`);
    await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
  }
}
/** Hourly candles and funding, kept in data/lab and extended on every run. BTC and ETH start from the Binance history in data/perp. */
export async function load(coin, now = Date.now()) {
  mkdirSync(`${DIR}lab`, { recursive: true });
  const file = coin.replace(":", "_"), read = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
  const barFile = `${DIR}lab/${file}.bars.json`, fundFile = `${DIR}lab/${file}.funding.json`;
  let bars = read(barFile, null) ?? read(`${DIR}perp/${file}.json`, []), fund = read(fundFile, []);
  const fresh = await post({ type: "candleSnapshot", req: { coin, interval: "1h", startTime: bars.length ? bars.at(-1)[0] + HOUR : now - 5000 * HOUR, endTime: now } });
  bars = [...bars, ...fresh.filter((k) => k.T < now).map((k) => [k.t, +k.o, +k.h, +k.l, +k.c])];
  for (let from = fund.length ? fund.at(-1)[0] + HOUR : Date.UTC(2023, 4, 1); from < now - HOUR; ) {
    const l = await post({ type: "fundingHistory", coin, startTime: from }); if (!l.length) break;
    // The rate stamped at an hour is paid for the hour before it.
    fund.push(...l.map((x) => [Math.round(x.time / HOUR) * HOUR - HOUR, Number(x.fundingRate)])); from = l.at(-1).time + 1;
    if (l.length < 500) break;
    await new Promise((ok) => setTimeout(ok, 3000)); // the first run reads years, and the live prices share the exchange's request limit
  }
  writeFileSync(barFile, JSON.stringify(bars)); writeFileSync(fundFile, JSON.stringify(fund));
  const funding = new Map(fund); return { bars, funding, features: features(bars, funding) };
}
