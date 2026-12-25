// Test U from PLAN.md: price around the first major lock-up release of large US IPOs. Usage: node research/unlocks.mjs
// Dates and sources are in unlocks.json. Daily closes come from Yahoo and are cached in data/unlocks.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../data/unlocks/", import.meta.url)), DAY = 864e5;
mkdirSync(DIR, { recursive: true });
async function daily(ticker) {
  const file = `${DIR}${ticker}.json`; if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${Date.UTC(2012, 0, 1) / 1000}&period2=${Math.floor(Date.now() / 1000)}&interval=1d`, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${ticker} ${r.status}`);
  const q = (await r.json()).chart.result[0], c = q.indicators.adjclose[0].adjclose, v = q.indicators.quote[0].volume;
  const rows = q.timestamp.map((t, i) => [new Date(t * 1000).toISOString().slice(0, 10), c[i], v[i]]).filter((x) => x[1] > 0);
  writeFileSync(file, JSON.stringify(rows)); return rows;
}
const list = JSON.parse(readFileSync(new URL("./unlocks.json", import.meta.url), "utf8")), bench = new Map((await daily("QQQ")).map((r) => [r[0], r[1]]));
const WINDOWS = { "before, day -11 to -2": [-11, -2], "event, day -2 to +1": [-2, 1], "after, day +1 to +11": [1, 11] }, rows = [];
await Promise.all(list.map(async (e) => {
  try {
    const d = await daily(e.ticker), i = d.findIndex((r) => r[0] >= e.unlock), ipo = d[0][0];
    if (i < 12 || i + 11 >= d.length || Date.parse(d[i][0]) - Date.parse(e.unlock) > 5 * DAY || Math.abs(Date.parse(ipo) - Date.parse(e.ipo)) > 10 * DAY) return console.log(`skipped ${e.ticker}: price history starts ${ipo}, IPO ${e.ipo}, release ${e.unlock}`);
    const ret = (m, a, b) => m(d[i + b]) / m(d[i + a]) - 1, own = (r) => r[1], market = (r) => bench.get(r[0]), vol = (a, b) => d.slice(i + a, i + b).reduce((s, r) => s + r[2], 0) / (b - a);
    rows.push({ ...e, raw: Object.values(WINDOWS).map(([a, b]) => ret(own, a, b) * 100), ab: Object.values(WINDOWS).map(([a, b]) => (ret(own, a, b) - ret(market, a, b)) * 100), volume: vol(0, 3) / vol(-11, -1) });
  } catch (x) { console.log(`skipped ${e.ticker}: ${x.message}`); }
}));
const stat = (v) => { const n = v.length, m = v.reduce((a, x) => a + x, 0) / n, sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)), s = [...v].sort((a, b) => a - b); return `mean ${m.toFixed(2)}%  median ${s[Math.floor(n / 2)].toFixed(2)}%  down ${v.filter((x) => x < 0).length}/${n}  middle half ${s[Math.floor(n / 4)].toFixed(1)} to ${s[Math.floor((3 * n) / 4)].toFixed(1)}%  t ${((m / sd) * Math.sqrt(n)).toFixed(2)}`; };
const show = (label, l) => { console.log(`\n${label}, ${l.length} releases`); Object.keys(WINDOWS).forEach((k, i) => { console.log(`  ${k.padEnd(24)} vs QQQ: ${stat(l.map((r) => r.ab[i]))}`); if (label === "All") console.log(`  ${"".padEnd(24)} alone:  ${stat(l.map((r) => r.raw[i]))}`); }); };
rows.sort((a, b) => a.unlock.localeCompare(b.unlock));
show("All", rows); const half = Math.floor(rows.length / 2);
show("First half", rows.slice(0, half)); show("Second half", rows.slice(half)); show("Date stated by a source", rows.filter((r) => r.confidence === "sourced"));
console.log(`\nVolume on the first 3 days against the 10 days before: median ${rows.map((r) => r.volume).sort((a, b) => a - b)[half].toFixed(2)}x`);
if (process.argv[2] === "list") for (const r of rows) console.log(r.unlock, r.ticker.padEnd(5), r.ab.map((x) => x.toFixed(1).padStart(7)).join(""));
