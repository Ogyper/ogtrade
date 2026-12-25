// Usage: node research/replay.mjs dev | holdout R? R? | stocks R? R?
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COST, hold, RULES, run, sizes, stats } from "./engine.mjs";

const DIR = fileURLToPath(new URL("../data/perp/", import.meta.url)), SPLIT = Date.UTC(2025, 0, 1);
const [mode, ...picked] = process.argv.slice(2);
const load = (n) => JSON.parse(readFileSync(DIR + n + ".json", "utf8"));
let seed = 11; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const f = (x, d = 1) => x.toFixed(d).padStart(7), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

// Average hourly return of several markets, equal weight.
const combine = (rs) => { const n = Math.min(...rs.map((r) => r.length)); return Array.from({ length: n }, (_, i) => mean(rs.map((r) => r[r.length - n + i]))); };
function shiftP(items, real, n = 500) { // items: {b, sig, size, cost, from, to}
  let better = 0;
  for (let k = 0; k < n; k++) {
    const u = 0.05 + 0.9 * rnd();
    const rs = items.map(({ b, sig, size, cost, from, to }) => { const seg = sig.slice(from, to), s = Math.floor(u * seg.length), moved = Array(b.length).fill(0); seg.forEach((v, i) => { moved[from + ((i + s) % seg.length)] = v; }); return run(b, moved, size, cost, from, to).ret; });
    if (stats(combine(rs)).sharpe >= real) better++;
  }
  return better / n;
}
function report(name, rule, markets, range) {
  const items = markets.map(({ n, cost }) => { const b = load(n), [from, to] = range(b); return { n, b, sig: rule(b), size: sizes(b), cost, from, to }; });
  const rs = items.map((x) => run(x.b, x.sig, x.size, x.cost, x.from, x.to)), all = stats(combine(rs.map((r) => r.ret)));
  const p = name === "hold" ? NaN : shiftP(items, all.sharpe);
  console.log(`${name.padEnd(5)} Sharpe ${f(all.sharpe, 2)}  year ${f(all.year * 100)}%  maxDD ${f(all.dd * 100)}%  p ${f(p, 3)}  | ` + (items.length <= 4 ? items.map((x, i) => { const s = stats(rs[i].ret); return `${x.n}: S ${s.sharpe.toFixed(2)} tot ${(s.total * 100).toFixed(0)}% trades ${rs[i].trades}`; }).join("  ") : `${items.length} markets, positive ${rs.filter((r) => stats(r.ret).total > 0).length}`));
}
const crypto = ["BTC", "ETH"].map((n) => ({ n, cost: COST.crypto })), cut = (b) => b.findIndex((x) => x[0] >= SPLIT);
if (mode === "dev") for (const [n, r] of [...Object.entries(RULES), ["hold", hold]]) report(n, r, crypto, (b) => [672, cut(b)]);
if (mode === "holdout") for (const n of [...picked, "hold"]) report(n, RULES[n] ?? hold, crypto, (b) => [cut(b), b.length]);
if (mode === "stocks") {
  const names = readdirSync(DIR).filter((x) => x.startsWith("xyz_")).map((x) => ({ n: x.slice(0, -5), cost: COST.stock }));
  for (const n of [...picked, "hold"]) { report(n, RULES[n] ?? hold, names.filter((x) => x.n !== "xyz_ANT"), (b) => [672, b.length]); for (const m of ["xyz_SPCX", "xyz_ANT"]) report(n, RULES[n] ?? hold, names.filter((x) => x.n === m), (b) => [672, b.length]); }
}
