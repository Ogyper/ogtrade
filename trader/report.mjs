// Day report from the running bot and its journal: node trader/report.mjs [YYYY-MM-DD]   (local day, default today)
import { readFileSync } from "node:fs";
import { meanRange, POTS, START } from "./desk.mjs";

const arg = process.argv[2], from = arg ? new Date(`${arg}T00:00`) : new Date(new Date().setHours(0, 0, 0, 0));
const to = new Date(from); to.setDate(to.getDate() + 1);
const rows = readFileSync(new URL("../data/bot/v4/journal.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const day = rows.filter((r) => r.t >= +from && r.t < +to), hour = (list) => list.filter((r) => r.type === "hour").at(-1);
const live = Date.now() < +to ? await fetch("http://localhost:4477/api/state").then((r) => r.json()).catch(() => null) : null;
const usd = (x) => `${x < 0 ? "-" : "+"}$${Math.abs(x).toFixed(2)}`, side = (s) => (s > 0 ? "long" : "short"), time = (t) => new Date(t).toLocaleTimeString("en-US");
const before = hour(rows.filter((r) => r.t < +from)), end = live ? { equity: live.equity, hold: live.hold, pots: Object.fromEntries(live.pots.map((p) => [p.pot, p.equity])) } : hour(day);
console.log(`Day ${from.toLocaleDateString("en-CA")}${live ? `, live prices, bot ${live.status}, last price ${Math.round((live.now - live.lastTick) / 1000)} s ago` : ", from the journal's last hourly row (bot not reachable or day over)"}`);
if (end) {
  console.log(`team: day ${usd(end.equity - (before?.equity ?? START))}, since start ${usd(end.equity - START)}, account $${end.equity.toFixed(2)}`);
  console.log(`just holding all 11 markets: day ${usd(end.hold - (before?.hold ?? START))}, since start ${usd(end.hold - START)}`);
  for (const [k, p] of Object.entries(POTS)) console.log(`  ${p.label}: $${end.pots[k].toFixed(2)} of $${p.start}, day ${usd(end.pots[k] - (before?.pots[k] ?? p.start))}`);
} else console.log("No hourly record for this day.");
const of = (...types) => day.filter((r) => types.includes(r.type));
console.log(`\nOpened: ${of("open").length}. Closed: ${of("close").length}`);
for (const c of of("close")) console.log(`  closed ${side(c.side)} ${c.coin} (${POTS[c.pot].label}, ${c.setup}) ${c.entry} to ${c.price}: ${usd(c.net)}, ${c.r.toFixed(2)} R (${c.why})`);
for (const r of of("review")) console.log(`  review ${r.coin}: ${r.what}`);
for (const p of live?.positions ?? []) console.log(`  open ${side(p.side)} ${p.coin} (${POTS[p.pot].label}${p.leverage ? ` ${p.leverage}x` : ""}) from ${p.entry}: ${usd(p.pnl)} before costs, stop ${p.stop}, target ${p.target}`);
for (const p of live?.plans ?? []) console.log(`  waiting ${side(p.side)} ${p.coin} (${POTS[p.pot].label}) ${p.entry.type} ${p.entry.lo}-${p.entry.hi}, stop ${p.stop}, target ${p.target}`);
const calls = of("agent");
console.log(`\nMeetings: ${calls.filter((r) => r.role === "head").length}. Agent calls: ${calls.length}, list price $${calls.reduce((s, r) => s + r.listPriceUsd, 0).toFixed(2)} (uses the Claude plan, not a bill)`);
for (const r of calls.filter((r) => r.role === "head")) console.log(`  ${time(r.t)} Fable: ${r.output.message}`);
for (const l of live?.lessons.filter((x) => x.t >= +from) ?? []) console.log(`  lesson: ${l.text}`);
const sk = live?.skeptic, sc = (s) => `${s.closed} finished of ${s.reviewed}, ${s.meanR === null ? "no average yet" : `${s.meanR.toFixed(2)} R on average`}`;
if (sk) console.log(`  skeptic: accepted plans ${sc(sk.accepted)}; rejected plans ${sc(sk.rejected)}`);
for (const r of of("research")) for (const m of r.messages) console.log(`  research, ${m.from}: ${m.text}`);
const all = rows.filter((r) => r.type === "close" && r.t < +to), sum = (l, f) => l.reduce((s, x) => s + f(x), 0), R = (x) => (Number.isFinite(x) ? `${x.toFixed(2)} R` : "not known");
if (all.length) {
  console.log(`\nSince start: ${all.length} closed, ${all.filter((c) => c.net > 0).length} won, ${usd(sum(all, (c) => c.net))}: price ${usd(sum(all, (c) => c.net + c.costs - c.funding))}, costs ${usd(-sum(all, (c) => c.costs))}, funding ${usd(sum(all, (c) => c.funding))}`);
  for (const v of new Set(all.map((c) => c.rules ?? "v4"))) { const l = all.filter((c) => (c.rules ?? "v4") === v), m = meanRange(l.map((c) => c.r)); console.log(`  rules ${v}: ${l.length} trades, ${R(m.mean)} on average, 95% range ${R(m.lo)} to ${R(m.hi)}${m.lo > 0 ? "" : ": no edge shown"}`); }
  const twin = new Map(rows.filter((r) => r.type === "followed plan" && r.id && r.state === "closed").map((r) => [r.id, r.r]));
  for (const c of all.slice(-10)) console.log(`  ${c.id ?? "-"} ${c.coin} ${side(c.side)}: ${R(c.r)}, best ${R(c.bestR)}, worst ${R(c.worstR)}${c.fees === undefined ? "" : `, fees $${c.fees.toFixed(2)}, slippage $${c.slippage.toFixed(2)}`}${twin.has(c.id) ? `, left alone ${R(twin.get(c.id))}` : ""}`);
}
const other = of("agent failed", "meeting failed", "research failed", "error", "gap", "limit", "no data", "refused", "plan dropped", "event added");
console.log(`\nProblems, limits and dropped plans: ${other.length}`);
for (const r of other) console.log(`  ${time(r.t)} ${r.type} ${r.role ?? r.pot ?? ""} ${r.coin ?? ""} ${r.what ?? r.why ?? `${r.minutes} min`}`);
