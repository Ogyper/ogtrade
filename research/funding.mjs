// Test F from PLAN.md: extreme funding on BTC and ETH. Usage: node research/funding.mjs
import { judge, load } from "./lab.mjs";

const data = Object.fromEntries(await Promise.all(["BTC", "ETH"].map(async (c) => {
  const d = await load(c), first = d.funding.keys().next().value; console.log(c, d.bars.length, "bars,", d.funding.size, "funding hours from", new Date(first).toISOString().slice(0, 10)); return [c, d];
})));
const p = (s) => `${String(s.n).padStart(4)} trades, win ${Math.round(s.win * 100)}%, net ${s.mean.toFixed(3)}%, before costs and funding ${s.gross.toFixed(3)}%, t ${s.t.toFixed(2)}`;
for (const [side, op, value] of [["short", ">", 95], ["long", "<", 5]]) for (const holdHours of [24, 72]) {
  const r = judge({ side, markets: ["BTC", "ETH"], when: [{ feature: "fundingRank", op, value }], holdHours }, data, 30);
  console.log(`\n${side}, funding rank ${op} ${value}, hold ${holdHours} h: ${r.pass ? "PASS" : `REJECT (${r.why.join("; ")})`}`);
  console.log("  all        ", p(r.total)); r.halves.forEach((h, i) => console.log(`  half ${i + 1}     `, p(h))); for (const c in r.markets) console.log(`  ${c}        `, p(r.markets[c]));
}
