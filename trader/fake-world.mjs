// For bot.test.mjs only: node --import ./trader/fake-world.mjs trader/bot.mjs. A made-up exchange and made-up agents,
// so the whole bot runs without the network and without one paid call. FAKE is a JSON file that the test may change while the bot runs.
import child from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { appendFileSync, readFileSync } from "node:fs";
import { TEAM } from "./agents.mjs";

const HOUR = 36e5, world = () => JSON.parse(readFileSync(process.env.FAKE, "utf8"));
const MAIN = ["BTC", "ETH", "HYPE"], XYZ = ["SP500", "NVDA", "TSLA", "META", "AAPL", "SPCX", "ANT", "GOLD", "XYZ100", "TLT", "JP225", "KR200", "CL"].map((c) => `xyz:${c}`);
const price = (c) => world().px?.[c] ?? 100;
const universe = (dex) => (dex ? XYZ.map((name) => ({ name, maxLeverage: 20, deployerFeeScale: "1.0", growthMode: name === "xyz:GOLD" ? undefined : "enabled" })) : MAIN.map((name) => ({ name, maxLeverage: 25 })));
function answer(q) {
  if (q.type === "allMids") { const gone = world().gone ?? []; return Object.fromEntries((q.dex ? XYZ : MAIN).filter((c) => !gone.includes(c)).map((c) => [c, String(price(c))])); }
  if (q.type === "metaAndAssetCtxs") { const u = universe(q.dex); return [{ universe: u }, u.map((x) => ({ midPx: String(price(x.name)), prevDayPx: "100", dayNtlVlm: "9000000", funding: "0", openInterest: "1", impactPxs: ["99.99", "100.01"] }))]; }
  if (q.type === "perpConciseAnnotations") return XYZ.map((c) => [c, { displayName: c.slice(4), category: "stocks" }]);
  if (q.type === "fundingHistory") return [];
  if (q.type === "l2Book") { const s = world().spread ?? 0.0002, p = price(q.coin); return { levels: [[{ px: String(p * (1 - s / 2)), sz: "5" }], [{ px: String(p * (1 + s / 2)), sz: "5" }]] }; }
  if (q.type === "candleSnapshot") {
    const { interval, startTime, endTime } = q.req, step = { "1m": 6e4, "1h": HOUR, "1d": 24 * HOUR }[interval], out = [];
    for (let t = Math.ceil(startTime / step) * step; t <= endTime; t += step) out.push({ t, T: t + step - 1, o: "100", h: "101", l: "99", c: "100", v: "1" });
    return out;
  }
  throw new Error(`fake world: ${q.type}`);
}
// "live": real public prices with made-up agents, to try a copy of the real record.
if (!world().live) globalThis.fetch = async (url, o) => { if (!String(url).startsWith("https://api.hyperliquid.xyz/")) throw new Error("no network in the test"); const x = answer(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => x }; };
globalThis.WebSocket = class extends EventTarget { send() {} close() {} };

const PLAN = { side: "long", entry: { type: "now", lo: null, hi: null }, basis: { lo: null, hi: null }, stop: 95, target: 115, strength: "normal", leverage: null, expiresHours: 24, exitBy: null, setup: "news", thesis: "t", wrongIf: "w" };
function speak(role, data) {
  const w = world();
  if (role === "news") return { message: "The news was read, nothing new.", items: [], releases: [], fed: [], ripples: [], precedents: [], candidates: [], sectors: [], events: [] };
  if (role === "chart") return { message: "The charts were read, nothing new.", markets: [] };
  if (role === "head") return { message: "The plans for this meeting are made.", bigPicture: {}, plans: (w.plans ?? []).map((p) => ({ ...PLAN, ...p })), cancel: [], manage: [], extraMeetings: [] };
  if (role === "skeptic") return w.skeptic === "silent" ? null : { message: "Every plan of this meeting is judged.", verdicts: data.plans.filter((p) => p.n !== w.skip).map((p) => ({ n: p.n, accept: w.skeptic !== "no", why: "because" })) };
  if (role === "coach") return { message: "The closed trade is reviewed.", lesson: "" };
  return null;
}
const JOBS = [["head", "extraMeetings"], ["skeptic", "verdicts"], ["news", "ripples"], ["chart", "markets"], ["coach", "lesson"]];
child.spawn = (_, args) => {
  const c = new EventEmitter(); let sent = "";
  c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {};
  c.stdin = { on() {}, end(x) {
    sent = x; const fields = JSON.parse(args[args.indexOf("--json-schema") + 1]).properties, role = JOBS.find(([, f]) => f in fields)?.[0];
    setTimeout(() => {
      appendFileSync(`${process.env.FAKE}.calls`, `${role}\n`);
      if (world().hang === role) return; // never answers
      if (world().broken === role) { c.stdout.emit("data", '{"structured_output": {"plans": ['); return c.emit("close", 0); }
      const out = speak(role, JSON.parse(sent.slice(sent.indexOf("Data (JSON):\n") + 13)));
      c.stdout.emit("data", JSON.stringify(out ? { structured_output: out, total_cost_usd: 0, usage: { server_tool_use: { web_search_requests: 1 } }, num_turns: 3 } : { is_error: true, result: "no answer" })); c.emit("close", 0);
    }, 50);
  } };
  return c;
};
syncBuiltinESMExports();
for (const a of Object.values(TEAM)) a.minutes = 0.05; // three seconds, so that a test can wait for a timeout
