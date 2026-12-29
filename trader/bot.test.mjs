// The whole bot against a made-up exchange and made-up agents (fake-world.mjs), on a throwaway record. No network, no paid call.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = (f) => fileURLToPath(new URL(f, import.meta.url)), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let port = 41000 + (process.pid % 2000);
async function desk(t, world) {
  const dir = mkdtempSync(`${tmpdir()}/desk-`), fake = `${dir}/world.json`, mine = port++; let bot;
  const set = (o) => writeFileSync(fake, JSON.stringify((world = { ...world, ...o }))), state = () => JSON.parse(readFileSync(`${dir}/state.json`, "utf8"));
  const rows = (type) => (existsSync(`${dir}/journal.jsonl`) ? readFileSync(`${dir}/journal.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => !type || r.type === type) : []);
  const start = () => { bot = spawn(process.execPath, ["--import", pathToFileURL(here("./fake-world.mjs")).href, here("./bot.mjs")], { env: { ...process.env, BOT_DATA: dir, BOT_PORT: String(mine), FAKE: fake }, stdio: "ignore" }); };
  const stop = () => new Promise((ok) => { if (bot.exitCode !== null || bot.signalCode) return ok(); bot.on("exit", ok); bot.kill(); });
  const until = async (what, f) => { for (let i = 0; i < 240; i++) { try { if (f()) return; } catch { /* not written yet */ } if (bot.exitCode !== null) break; await sleep(250); } assert.fail(`${what} never came: ${JSON.stringify(rows().slice(-3)).slice(0, 700)}`); };
  t.after(async () => { await stop(); rmSync(dir, { recursive: true, force: true }); });
  set({}); start();
  return { set, state, rows, start, stop, until, dir, view: () => fetch(`http://127.0.0.1:${mine}/api/state`).then((r) => r.json()) };
}
const buy = { coin: "BTC", pot: "day" };

test("whole bot", { concurrency: true }, async (t) => {
  await Promise.all([
    t.test("the skeptic does not answer [2]: the plan opens at half size", async (t) => {
      const d = await desk(t, { plans: [buy], skeptic: "silent" }); await d.until("an open trade", () => d.rows("open").length);
      const [o] = d.rows("open"), [p] = d.rows("plan"); assert.ok(Math.abs(o.maxRisk - 7.5) < 0.05, String(o.maxRisk)); assert.equal(o.half, true); assert.equal(p.skeptic, "no verdict"); assert.equal(o.id, "P1"); assert.equal(d.state().shadows.length, 0);
    }),
    t.test("a yes opens at full size, a plan without a verdict at half", async (t) => {
      const d = await desk(t, { plans: [buy, { ...buy, coin: "xyz:GOLD" }], skip: 2 }); await d.until("two open trades", () => d.rows("open").length === 2);
      const [a, b] = ["BTC", "xyz:GOLD"].map((c) => d.rows("open").find((o) => o.coin === c)); assert.ok(Math.abs(a.maxRisk - 15) < 0.05); assert.ok(Math.abs(b.maxRisk - 7.5) < 0.05); assert.equal(a.half, undefined); assert.equal(b.fee1, 0.0009); assert.equal(a.fee1, 0.00045);
    }),
    t.test("a wide spread [7] holds the plan and its followed copy, a normal one lets both in", async (t) => {
      const d = await desk(t, { plans: [buy], spread: 0.01 }); await d.until("a plan", () => d.rows("plan").length); await sleep(11e3);
      assert.equal(d.rows("open").length, 0); assert.equal(d.state().shadows[0].state, "waiting");
      d.set({ spread: 0.0002 }); await d.until("both open", () => d.rows("open").length === 1 && d.state().shadows[0].state === "open"); assert.equal(d.state().shadows[0].id, d.rows("open")[0].id);
    }),
    t.test("no fresh price [8]: nothing opens, and it opens when the price is back", async (t) => {
      const d = await desk(t, { plans: [buy], spread: 0.01 }); await d.until("a plan", () => d.rows("plan").length); d.set({ gone: ["ETH"], spread: 0.0002 }); await sleep(11e3);
      assert.equal(d.rows("open").length, 0); assert.match((await d.view()).status, /no fresh price for ETH/); d.set({ gone: [] }); await d.until("an open trade", () => d.rows("open").length);
    }),
    t.test("an agent that hangs or sends broken JSON [17, 18]: the meeting fails, nothing opens, prices keep coming", async (t) => {
      const a = await desk(t, { plans: [buy], hang: "head" }), b = await desk(t, { plans: [buy], broken: "head" });
      await a.until("a timeout", () => a.rows("meeting failed").length); await b.until("a failed meeting", () => b.rows("meeting failed").length); const was = a.state().lastTick; await sleep(6e3);
      assert.match(a.rows("meeting failed")[0].what, /timed out/); for (const d of [a, b]) { assert.equal(d.rows("open").length + d.rows("plan").length, 0); assert.equal(d.state().desk.costs, 0); } assert.ok(a.state().lastTick > was);
    }),
    t.test("the same plan twice in one answer [24] opens once", async (t) => {
      const d = await desk(t, { plans: [buy, buy] }); await d.until("an open trade", () => d.rows("open").length); await sleep(6e3);
      assert.equal(d.rows("open").length, 1); assert.equal(d.state().shadows.filter((s) => s.state === "open").length, 1);
    }),
    t.test("a record from before v5 [20, 23]: the trade keeps its cost and closes at its stop as v4", async (t) => {
      const d = await desk(t, { plans: [buy] }); await d.until("an open trade", () => d.state().desk.pos["day|BTC"]); await d.stop();
      const s = d.state(), p = s.desk.pos["day|BTC"]; for (const k of ["id", "rules", "fee1", "wide"]) delete p[k]; delete s.planNo; for (const x of s.shadows) { delete x.id; delete x.rules; } writeFileSync(`${d.dir}/state.json`, JSON.stringify(s)); d.set({ px: { BTC: 94.9 } }); d.start();
      await d.until("the stop", () => d.rows("close").length); const [c] = d.rows("close"); assert.deepEqual([c.rules, c.why, c.fees], ["v4", "stop", undefined]); assert.ok(Math.abs(c.costs - (p.fee + p.qty * 94.9 * 0.00065)) < 1e-9); await d.until("the followed copy", () => d.rows("followed plan").length);
    }),
    t.test("a revised plan keeps its history, and a restart [19, 24] repeats nothing", async (t) => {
      const zone = (lo, hi) => ({ ...buy, entry: { type: "zone", lo, hi } }), d = await desk(t, { plans: [zone(99.5, 99.7)] });
      await d.until("a plan", () => d.rows("plan").length && Object.keys(d.state().desk.plans).length); await d.stop();
      const s = d.state(); s.slot = 0; s.lastRun = 0; writeFileSync(`${d.dir}/state.json`, JSON.stringify(s)); d.set({ plans: [zone(99.4, 99.6)] }); d.start();
      await d.until("the second plan", () => d.rows("plan").length === 2); const [, b] = d.rows("plan"); assert.deepEqual([b.id, b.replaces, b.was.entry.lo], ["P2", "P1", 99.5]);
      d.set({ px: { BTC: 99.5 } }); await d.until("an open trade", () => d.rows("open").length && d.state().desk.pos["day|BTC"]); await d.stop(); const before = d.state().desk; d.start(); await d.until("the restart", () => d.rows("start").length === 3); await sleep(12e3);
      const after = d.state().desk; assert.equal(d.rows("open").length, 1); assert.deepEqual(after.cash, before.cash); assert.equal(after.pos["day|BTC"].qty, before.pos["day|BTC"].qty); assert.deepEqual(d.state().shadows.map((x) => x.state), ["no entry", "open"]);
    }),
  ]);
});
