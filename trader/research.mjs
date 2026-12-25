// The weekly research run: follow the watched rules forward, ask the researcher for at most 2 ideas, test them, let the referee attack a survivor.
// The bot starts it as a separate process. By hand: node trader/research.mjs   (add "check" to only update the watched rules)
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bar, checkRule, FEATURES, judge, load, MARKETS, replay, summary } from "../research/lab.mjs";
import { call } from "./agents.mjs";

const DIR = process.env.BOT_DATA ?? fileURLToPath(new URL("../data/bot/v4", import.meta.url)), FILE = `${DIR}/research.json`;
const FINDINGS = JSON.parse(readFileSync(new URL("../research/findings.json", import.meta.url), "utf8"));
// A damaged file stops the run on purpose: the count of tried rules must never restart.
const R = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { trials: FINDINGS.trials, ideas: [], messages: [], usd: 0 };
const now = Date.now(), r2 = (x) => Math.round(x * 100) / 100, small = (s) => ({ trades: s.n, netPct: r2(s.mean), winPct: Math.round(s.win * 100), t: r2(s.t) });
const say = (from, to, text, data = null) => R.messages.push({ from, to, text, data });
R.messages = [];
const save = () => { writeFileSync(`${FILE}.tmp`, JSON.stringify(R)); renameSync(`${FILE}.tmp`, FILE); };

const data = Object.fromEntries(await Promise.all(Object.keys(MARKETS).map(async (c) => [c, await load(c, now)])));
// Forward results count only trades that start after the rule was fixed.
for (const x of R.ideas.filter((i) => ["watching", "ready"].includes(i.status))) {
  const l = x.rule.markets.flatMap((c) => replay(x.rule, c, data[c].bars, data[c].features, data[c].funding, x.t)), s = summary(l), e = summary(l, "excess"); x.forward = { ...small(s), withoutMarketMove: small(e) };
  if (x.status === "watching" && s.n >= 20 && s.t > 2 && s.mean > 0 && e.t > 2) { x.status = "ready"; say("research", "all", `"${x.name}" also worked on new prices: ${s.n} trades, ${r2(s.mean)}% net each. It waits for the owner's approval.`); }
  else if (x.status === "watching" && s.n >= 20 && s.mean < 0) { x.status = "failed forward"; say("research", "all", `"${x.name}" failed on new prices after ${s.n} trades. Dropped.`); }
}
save();
if (process.argv[2] !== "check") {
  const state = existsSync(`${DIR}/state.json`) ? JSON.parse(readFileSync(`${DIR}/state.json`, "utf8")) : null;
  const { out, usd } = await call("research", { utc: new Date(now).toISOString(), features: FEATURES, markets: Object.fromEntries(Object.entries(data).map(([c, d]) => [c, { hourlyCandlesFrom: new Date(d.bars[0][0]).toISOString().slice(0, 10), fundingFrom: new Date(d.funding.keys().next().value).toISOString().slice(0, 10) }])),
    alreadyTested: [...FINDINGS.results, ...R.ideas.map((i) => ({ name: i.name, rule: i.rule, status: i.status, result: i.result?.total, why: i.why }))], rulesTriedSoFar: R.trials, tMustBeAbove: r2(bar(R.trials + 2)), deskLessons: state?.lessons.map((l) => l.text) ?? [], resultsPerSetup: state?.desk.setups ?? {} });
  R.usd += usd; say("research", "all", out.message);
  for (const idea of out.ideas.slice(0, 2)) {
    R.trials++; // every test counts, also a broken one
    const row = { t: now, name: String(idea.name).slice(0, 100), reason: String(idea.reason).slice(0, 600), source: String(idea.source).slice(0, 200), status: "rejected", why: [] };
    try {
      row.rule = checkRule({ ...idea, name: row.name });
      const j = judge(row.rule, data, R.trials);
      row.result = { total: small(j.total), withoutMarketMove: small(j.excess), halves: j.halves.map(small), markets: Object.fromEntries(Object.entries(j.markets).map(([c, s]) => [c, small(s)])), beforeCostsPct: r2(j.total.gross), need: r2(j.need), from: j.from }; row.why = j.why;
      if (j.pass) {
        const v = await call("referee", { idea: { name: row.name, reason: row.reason, source: row.source }, rule: row.rule, result: row.result, rulesTriedSoFar: R.trials, features: FEATURES }); R.usd += v.usd;
        if (v.out.accept) row.status = "watching"; else row.why = [v.out.why.slice(0, 400)];
        say("skeptic", "research", v.out.why);
      }
    } catch (e) { row.why = [e.message.slice(0, 200)]; }
    R.ideas.push(row);
    say("code", "research", `Tested "${row.name}": ${row.status === "watching" ? "passed, now watched on new prices without trading" : `rejected, ${row.why.join("; ")}`}.${row.result ? ` ${row.result.total.trades} trades, ${row.result.total.netPct}% net each.` : ""}`);
    save();
  }
}
R.lastRun = now; save();
console.log(R.messages.map((m) => `${m.from}: ${m.text}`).join("\n"));
