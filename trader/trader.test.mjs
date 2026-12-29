// node --test trader/trader.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as A from "./agents.mjs";
import * as C from "./calendar.mjs";
import * as D from "./desk.mjs";
import * as F from "./feeds.mjs";
import * as K from "./chart.mjs";
import * as X from "./sectors.mjs";
import * as O from "./odds.mjs";
import * as L from "../research/lab.mjs";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { TR, translator } from "./tr.mjs";
import { accept, batch, texts } from "./translate.mjs";
import { createHash } from "node:crypto";
import { isEvm, isSol, pool, qr, reading, sign, words } from "./gifts.mjs";
import { box, copies, counter, limit, open, site } from "./public.mjs";

const T = Date.parse("2026-12-22T10:00:00Z"), H = D.HOUR, DAY = 24 * H;
const px = Object.fromEntries(Object.keys(D.COINS).map((c) => [c, 100]));
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const raw = (o = {}) => ({ coin: "BTC", pot: "long", side: "long", entry: { type: "now", lo: null, hi: null }, stop: 95, target: 115, strength: "normal", leverage: null, expiresHours: 24, setup: "news", thesis: "t", wrongIf: "w", ...o });
const plan = (o) => { const r = D.checkPlan(raw(o), px, T); assert.ok(r.plan, r.error); return r.plan; };
const refused = (o) => { const r = D.checkPlan(raw(o), px, T); assert.ok(r.error, "plan was accepted"); return r.error; };
const turbo = { pot: "turbo", leverage: 40, stop: 99, target: 104 };

test("pots add up to the account", () => { near(D.equity(D.newDesk(), px), 1000); });
test("a stop-out loses the planned share of its pot, never more than 1.5% of the account, costs included", () => {
  for (const [pot, strength, loss, more = 0] of [["long", "normal", 15], ["long", "strong", 15], ["day", "normal", 15], ["day", "strong", 15], ["long", "normal", 30, 2000], ["day", "strong", 30, 2000]]) {
    const d = D.newDesk(); d.cash.turbo += more; const base = 1000 + more, e = D.open(d, plan({ pot, strength }), px, T); assert.equal(e.type, "open");
    const [c] = D.watch(d, { ...px, BTC: 95 }, T); assert.equal(c.why, "stop"); near(c.net, -loss, 0.05); near(c.r, -1, 0.01);
    near(D.equity(d, px), base + c.net);
  }
});
test("a target pays at least twice the loss and fills at the target price", () => {
  const d = D.newDesk(); D.open(d, plan(), px, T);
  const [c] = D.watch(d, { ...px, BTC: 120 }, T); assert.equal(c.price, 115); assert.ok(c.r > 2, String(c.r)); near(D.equity(d, px), 1000 + c.net);
});
test("a long-term stop needs room: 10%, or three normal days in a calm market", () => {
  const check = (o, days = { BTC: 0.04 }) => D.checkPlan(raw({ stop: 90, target: 120, ...o }), px, T, {}, days);
  assert.equal(check().plan.room, 0.1); assert.match(check({ stop: 91 }).error, /at least 10\.0%/); assert.ok(check({ stop: 95.5, target: 110 }, { BTC: 0.015 }).plan);
  assert.match(check({ stop: 95 }, {}).error, /10\.0%/); // no daily history
  assert.match(check({ entry: { type: "zone", lo: 98, hi: 101 }, stop: 90 }).error, /too close for a long/); assert.ok(check({ side: "short", stop: 110, target: 80 }).plan); assert.ok(check({ pot: "day", stop: 95 }).plan);
  const d = D.newDesk(); D.open(d, check().plan, px, T); const p = d.pos["long|BTC"]; near(D.exposure(d, px, "long"), 15 / 0.1013, 0.1);
  assert.equal(D.tighten(p, 95, 100), false); assert.equal(D.tighten(p, 107, 120), true); assert.equal(D.tighten(p, 100, 120), false);
});
test("a stock stop gets 1% more room while the real market is closed, high leverage and crypto do not", () => {
  const C1 = "xyz:TSLA", at = (coin, o, price, shut) => { const d = D.newDesk(); D.open(d, plan({ coin, ...o }), px, T); return D.watch(d, { ...px, [coin]: price }, T, shut)[0]?.why; };
  assert.equal(at(C1, {}, 94.5, true), undefined); assert.equal(at(C1, {}, 94.5, false), "stop"); assert.equal(at(C1, {}, 93.9, true), "stop"); assert.equal(at("BTC", {}, 94.5, true), "stop");
  assert.equal(at(C1, { side: "short", stop: 105, target: 85 }, 105.5, true), undefined); assert.equal(at(C1, { pot: "turbo", leverage: 20, stop: 98, target: 107 }, 97.9, true), "stop");
  const d = D.newDesk(); D.open(d, plan({ coin: C1 }), px, T);
  assert.equal(D.missed(d, "long|" + C1, [[T, 98, 99, 94.5, 95]], 99, T, () => true), null);
  near(D.missed(d, "long|" + C1, [[T, 94.5, 99, 94.2, 98]], 99, T, () => false).price, 94.5); // the bell rings with the price under the stop
});
test("bad plans are refused with a reason", () => {
  assert.match(refused({ target: 107 }), /reward/); assert.match(refused({ stop: 105 }), /wrong side/); assert.match(refused({ stop: 99.6 }), /costs/);
  assert.match(refused({ coin: "DOGE" }), /market/); assert.match(refused({ coin: "toString" }), /market/); assert.match(refused({ pot: "toString" }), /pot/); assert.match(refused({ target: 90 }), /target/);
  assert.match(refused({ entry: { type: "zone", lo: null, hi: null } }), /prices/); assert.match(refused({ entry: { type: "zone", lo: 98, hi: 97 } }), /prices/); assert.match(refused({ setup: "gut" }), /setup/);
  assert.match(D.checkPlan(null, px, T).error, /market/);
});
test("the reward is measured from the worst edge of the entry", () => {
  assert.match(refused({ entry: { type: "zone", lo: 96, hi: 100 }, stop: 95, target: 107 }), /reward/);
  assert.ok(plan({ entry: { type: "zone", lo: 96, hi: 97 }, stop: 94, target: 105 }));
});
test("entries: zone, breakout and breakdown, without chasing a jump", () => {
  const above = plan({ entry: { type: "above", lo: 102, hi: 103 }, stop: 98, target: 120 });
  assert.equal(D.triggered(above, 101.9), false); assert.equal(D.triggered(above, 102.5), true); assert.equal(D.triggered(above, 104), false);
  const below = plan({ side: "short", entry: { type: "below", lo: 97, hi: 98 }, stop: 101, target: 80 });
  assert.equal(D.triggered(below, 98.1), false); assert.equal(D.triggered(below, 97.5), true); assert.equal(D.triggered(below, 96), false);
});
test("an entry that waits too far from the price is refused, by the normal daily move of the market", () => {
  const at = (pot, lo, hi, days = { BTC: 0.04 }, o = {}) => D.checkPlan(raw({ pot, entry: { type: "zone", lo, hi }, stop: 88, target: 130, ...o }), px, T, {}, days);
  assert.ok(at("day", 98, 99).plan); assert.ok(at("day", 98, 99.01).plan); assert.match(at("day", 97, 98.5).error, /1\.5% away.*at most 1\.0%/); assert.ok(at("day", 97, 98.5, {}).plan); // no daily history
  assert.match(at("long", 97, 97.9, undefined, { stop: 85 }).error, /never fill/); assert.ok(at("long", 97, 98, undefined, { stop: 85 }).plan);
  assert.match(at("day", 102, 103, undefined, { side: "short", stop: 110, target: 80 }).error, /2\.0% away/); assert.ok(at("day", 99, 101).plan);
});
test("a fill too far from the plan is refused", () => { const p = plan(), d = D.newDesk(); assert.match(D.open(d, p, { ...px, BTC: 108 }, T).why, /reward/); });
test("turbo: isolated stake, liquidation, and never a loss above the stake", () => {
  const d = D.newDesk(), e = D.open(d, plan(turbo), px, T);
  near(e.stake, 20); near(e.notional, 800); near(d.pos["turbo|BTC"].liq, 100 - 1.25 / 0.9875);
  const [c] = D.watch(d, { ...px, BTC: 60 }, T); assert.equal(c.why, "liquidated"); assert.ok(c.net >= -20 - e.fee - 1e-9 && c.net < -10, String(c.net)); near(D.equity(d, px), 1000 + c.net);
});
test("turbo: leverage follows the exchange, and the stop must sit before liquidation", () => {
  assert.equal(plan({ ...turbo, leverage: 100 }).leverage, 40); assert.equal(plan({ ...turbo, leverage: 5 }).leverage, 20);
  assert.equal(plan({ ...turbo, coin: "ETH", stop: 98.5, target: 105 }).leverage, 25); assert.equal(plan({ ...turbo, coin: "xyz:ANT", stop: 97, target: 110 }).leverage, 10);
  assert.match(refused({ ...turbo, stop: 98.9, target: 106 }), /liquidation/);
});
test("leverage caps: long pot 2x, day pot 4x, turbo stakes at most half the pot", () => {
  const cap = (pot, o) => { const d = D.newDesk(); for (const coin of Object.keys(D.COINS)) D.open(d, plan({ coin, pot, strength: "strong", ...o }), px, T); return d; };
  const l = cap("long", { stop: 98.8, target: 104 }), s = cap("day", { stop: 98.8, target: 104 });
  assert.ok(D.exposure(l, px, "long") <= 1000 + 1e-6 && D.exposure(l, px, "long") > 950); assert.ok(D.exposure(s, px, "day") <= 1200 + 1e-6 && D.exposure(s, px, "day") > 1150);
  const t = D.newDesk(); for (const [coin, stop] of [["BTC", 99], ["ETH", 98.5], ["xyz:TSLA", 98.5], ["xyz:SPCX", 98.5], ["xyz:ANT", 97]]) D.open(t, plan({ ...turbo, coin, stop, target: 112, strength: "strong" }), px, T);
  assert.ok(Object.values(t.pos).reduce((a, p) => a + p.stake, 0) <= 100 + 1e-6);
});
test("size shrinks in a drawdown", () => {
  assert.deepEqual([0, 0.099, 0.1, 0.15, 0.19].map(D.brake), [1, 1, 0.5, 0.25, 0.25]);
  const d = D.newDesk(); d.peak = 1130; near(D.open(d, plan(), px, T).risk, 7.5);
});
test("one position per pot and market, other pots stay free", () => {
  const d = D.newDesk(); D.open(d, plan(), px, T); assert.equal(D.open(d, plan(), px, T).type, "refused"); assert.equal(D.open(d, plan({ pot: "day" }), px, T).type, "open");
});
test("a big fall is measured from the high of six hours and reported once", () => {
  const H = 36e5, now = 100 * H, bars = [[90 * H, 0, 200], [94 * H, 0, 100], [97 * H, 0, 99]]; // the 200 is too old to count
  assert.equal(C.bigDrop(bars, 97.5, now, 0.03), null);
  const d = C.bigDrop(bars, 96.9, now, 0.03); assert.equal(d.from, 100); assert.equal(d.since, 94 * H); near(d.fall, 0.031);
  assert.equal(C.bigDrop(bars, 96, now, 0.03, { t: now - H, px: 96.9 }), null);
  assert.ok(C.bigDrop(bars, 93.9, now, 0.03, { t: now - H, px: 96.9 })); assert.ok(C.bigDrop(bars, 96, now, 0.03, { t: now - 13 * H, px: 96.9 }));
  assert.equal(C.bigDrop([], 96, now, 0.03), null);
});
test("money set aside: size over the limit of the pot, or the stake", () => {
  const at = (pot, stake = null) => D.setAside({ pot, stake, qty: 2, entry: 400 });
  assert.deepEqual([at("long"), at("day"), at("turbo", 25)], [400, 200, 25]);
});
test("time limit closes day trades after 24 h, long trades stay", () => {
  const d = D.newDesk(); D.open(d, plan(), px, T); D.open(d, plan({ pot: "day" }), px, T);
  assert.deepEqual(D.watch(d, px, T + DAY - 1), []); assert.match(D.watch(d, px, T + DAY)[0].why, /time limit/); assert.ok(d.pos["long|BTC"]);
});
test("a planned exit time closes the trade, and a bad one refuses the plan", () => {
  const d = D.newDesk(), p = plan({ exitBy: "2026-12-22T13:00:00Z" }); assert.equal(p.expires, T + 3 * H); D.open(d, p, px, T);
  assert.deepEqual(D.watch(d, px, T + 3 * H - 1), []); assert.equal(D.watch(d, px, T + 3 * H)[0].why, "planned exit time");
  assert.match(refused({ exitBy: "2026-12-22T09:00:00Z" }), /exitBy/); assert.match(refused({ exitBy: "noon" }), /exitBy/);
});
test("missed candles: stop before target, worse of stop and price now", () => {
  const go = (bar, mid, o = {}) => { const d = D.newDesk(), p = plan(o); D.open(d, p, px, T); return D.missed(d, D.key(p.pot, "BTC"), [bar], mid, T); };
  assert.equal(go([0, 100, 116, 94, 100], 100).price, 95); assert.equal(go([0, 100, 101, 94, 95], 90).price, 90); assert.equal(go([0, 100, 116, 99, 110], 110).price, 115); assert.equal(go([0, 100, 101, 99, 100], 100), null);
  assert.match(go([0, 100, 100, 90, 95], 95, turbo).why, /stop/); assert.match(go([0, 92, 93, 90, 91], 91, turbo).why, /liquidated/);
});
test("stops only move in the position's favour", () => {
  const d = D.newDesk(); D.open(d, plan(), px, T); const p = d.pos["long|BTC"];
  assert.equal(D.tighten(p, 94, 100), false); assert.equal(D.tighten(p, 101, 100), false); assert.equal(D.tighten(p, null, 100), false); assert.equal(D.tighten(p, 97, 100), true); assert.equal(p.stop, 97);
});
test("funding: longs pay, shorts receive, and no hour counts twice", () => {
  for (const side of ["long", "short"]) {
    const d = D.newDesk(); D.open(d, plan(side === "long" ? {} : { side, stop: 105, target: 85 }), px, T);
    const c = d.cash.long, n = d.pos["long|BTC"].qty * 100, r = [{ time: T, rate: 0.01 }, { time: T + 1, rate: 0.01 }];
    D.fund(d, "BTC", r, 100); D.fund(d, "BTC", r, 100); near(d.cash.long - c, (side === "long" ? -1 : 1) * n * 0.01);
  }
});
test("5% day limit survives a restart and lifts the next day", () => {
  let d = D.newDesk(); D.limits(d, px, T); d.cash.long -= 51; D.limits(d, px, T); d = JSON.parse(JSON.stringify(d)); D.limits(d, px, T + 1);
  assert.equal(D.canOpen(d, "day"), false); D.limits(d, px, T + DAY); assert.equal(D.canOpen(d, "day"), true);
});
test("20% from the peak closes everything for good; a pot that loses half stops alone", () => {
  let d = D.newDesk(); D.open(d, plan(), px, T); d.cash.day -= 100; d.cash.long -= 110; D.limits(d, px, T); d = JSON.parse(JSON.stringify(d)); D.limits(d, px, T + DAY); assert.equal(d.halted, true); assert.deepEqual(d.pos, {});
  const e = D.newDesk(); D.open(e, plan(), px, T); D.open(e, plan(turbo), px, T); e.cash.turbo -= 101; D.limits(e, px, T);
  assert.equal(e.halted, false); assert.equal(D.canOpen(e, "turbo"), false); assert.deepEqual(Object.keys(e.pos), ["long|BTC"]);
});
test("results are kept per setup", () => { const d = D.newDesk(); D.open(d, plan(), px, T); D.watch(d, { ...px, BTC: 120 }, T); assert.equal(d.setups.news.n, 1); assert.equal(d.setups.news.wins, 1); });
test("the unfinished candle is ignored and an old last candle is not current", () => {
  const now = 10 * H + 5, rows = [8, 9, 10].map((h) => ({ t: h * H, T: (h + 1) * H - 1, o: "1", h: "1", l: "1", c: "1" })), r = D.closedBars(rows, now);
  assert.equal(r.at(-1)[0], 9 * H); assert.equal(D.isCurrent(r, now), true); assert.equal(D.isCurrent(r, now + H), false);
});
// A price that swings between 95 and 105 every 16 bars.
const wave = Array.from({ length: 200 }, (_, i) => { const m = (x) => 100 + 5 * Math.sin((x * Math.PI) / 8); return [i * H, m(i - 1), Math.max(m(i), m(i - 1)) + 0.2, Math.min(m(i), m(i - 1)) - 0.2, m(i)]; });
test("chart: finds the support and resistance of a range", () => {
  const r = K.read(wave); assert.ok(r.supports.some((z) => Math.abs(z.lo - 94.8) < 0.3 && z.touches >= 5)); assert.ok(r.resistances.some((z) => Math.abs(z.hi - 105.2) < 0.3 && z.touches >= 5));
  assert.ok(r.patterns.some((p) => p.startsWith("range")), r.patterns.join());
});
test("chart: a swing needs later bars, so the newest bars hold none", () => { assert.ok(K.swings(wave).every((s) => s.i < wave.length - K.SWING)); assert.deepEqual(K.swings(wave.slice(0, 5)), []); });
test("chart: bounce, rejection, breakout and breakdown at a zone", () => {
  const z = [{ lo: 99, hi: 100, touches: 3 }], at = (prev, r) => K.setupAt(prev, [0, ...r], z, 2)?.setup;
  assert.equal(at(102, [101, 103, 99.5, 102]), "bounce"); assert.equal(at(97, [98, 99.5, 96, 97]), "reject"); assert.equal(at(99.5, [99.5, 102, 99, 101]), "breakout"); assert.equal(at(99.5, [99.5, 100, 97, 98]), "breakdown");
  assert.equal(at(102, [102, 103, 101, 102.5]), undefined); assert.equal(K.setupAt(102, [0, 101, 103, 99.5, 102], [{ ...z[0], touches: 2 }], 2), null);
});
test("calendar: New York times, also in summer", () => {
  const at = (name, day) => new Date(C.EVENTS.find((e) => e.name.startsWith(name) && new Date(e.t).toISOString().startsWith(day)).t).toISOString().slice(11, 16);
  assert.equal(at("US PCE", "2026-12-23"), "13:30"); assert.equal(at("Fed", "2027-01-27"), "19:00"); assert.equal(at("Fed", "2027-03-17"), "18:00"); assert.equal(at("ANT", "2027-01-05"), "11:00");
  assert.ok(C.EVENTS.every((e) => e.t > 0 && e.coins.length)); assert.ok(C.EVENTS[0].coins.includes("xyz:TSLA"));
});
test("calendar: 24 h without new turbo, closed in the last hour, one meeting after", () => {
  const e = [{ name: "x", t: T, coins: ["BTC"] }];
  assert.ok(C.blocksMargin(e, "BTC", T - DAY)); assert.ok(!C.blocksMargin(e, "BTC", T - DAY - H)); assert.ok(!C.blocksMargin(e, "ETH", T - H)); assert.ok(!C.blocksMargin(e, "BTC", T));
  assert.ok(C.forcesClose(e, "BTC", T - H)); assert.ok(!C.forcesClose(e, "BTC", T - 2 * H));
  assert.ok(!C.needsDecision(e, T + H / 5, 0)); assert.ok(C.needsDecision(e, T + H / 4, T - H)); assert.ok(!C.needsDecision(e, T + H / 2, T + H / 4)); assert.ok(!C.needsDecision(e, T + 3 * H, 0));
});
test("events from the web: only dated, near, known markets, no repeats", () => {
  const ok = { name: "SPCX results", utc: "2027-01-20T21:00:00Z", coins: ["xyz:SPCX"], source: "s" };
  const bad = [null, {}, { ...ok, utc: "soon" }, { ...ok, utc: "2027-01-20" }, { ...ok, utc: "2026-01-20T21:00:00Z" }, { ...ok, utc: "2028-01-20T21:00:00Z" }, { ...ok, coins: ["DOGE"] }, { ...ok, coins: null }];
  const r = C.addFound(C.EVENTS, [], [...bad, ok, { ...ok, name: "again" }, { ...ok, utc: "2026-12-23T13:30:00Z" }], T);
  assert.deepEqual(r.added.map((e) => e.name), ["SPCX results"]); assert.equal(C.addFound(C.EVENTS, r.found, [ok], T).added.length, 0); assert.equal(C.addFound([], r.found, "x", T + 40 * DAY).found.length, 0);
});
// Research lab: rules are data, no peeking, costs counted.
const flat = (n, f = () => 100) => Array.from({ length: n }, (_, i) => { const p = f(i); return [i * H, p, p, p, p]; });
test("lab: only plain rules over known features are accepted", () => {
  const ok = { name: "x", side: "short", markets: ["BTC"], when: [{ feature: "ret24", op: ">", value: 1 }], holdHours: 24 };
  assert.deepEqual(L.checkRule(ok), ok);
  for (const bad of [null, { ...ok, side: "up" }, { ...ok, markets: ["DOGE"] }, { ...ok, markets: [] }, { ...ok, when: [] }, { ...ok, when: [{ feature: "constructor", op: ">", value: 1 }] }, { ...ok, when: [{ feature: "ret24", op: "=", value: 1 }] }, { ...ok, when: [{ feature: "ret24", op: ">", value: "1" }] }, { ...ok, holdHours: 1 }, { ...ok, holdHours: 24.5 }]) assert.throws(() => L.checkRule(bad));
});
test("lab: features never change when later bars change", () => {
  let x = 7; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647, a = flat(3200, () => 100 + rnd()), rates = new Map(a.map((r) => [r[0], (rnd() - 0.5) / 1000])), cut = 2500;
  const b = a.map((r, i) => (i > cut ? [r[0], 900, 990, 1, 500] : r)), later = new Map([...rates].map(([t, r], i) => [t, i > cut ? 1 : r])), fa = L.features(a, rates), fb = L.features(b, later);
  for (const k of Object.keys(L.FEATURES)) assert.deepEqual(fa[k].slice(0, cut + 1), fb[k].slice(0, cut + 1), k);
  assert.ok(fa.fundingRank[cut] >= 0 && fa.fundingRank[cut] <= 100);
});
test("lab: a trade enters after the signal, pays costs and funding, and does not overlap", () => {
  const b = flat(800, (i) => (i <= 730 ? 100 : 110)), none = new Map(), rule = { side: "long", markets: ["BTC"], when: [{ feature: "ret4", op: ">", value: 5 }], holdHours: 10 };
  const t = L.replay(rule, "BTC", b, L.features(b, none), none); assert.equal(t.length, 1); assert.equal(t[0].t, 732 * H); near(t[0].net, -0.13);
  const pays = new Map(b.map((r) => [r[0], 0.0001])); near(L.replay(rule, "BTC", b, L.features(b, pays), pays)[0].net, -0.13 - 0.1); near(L.replay({ ...rule, side: "short" }, "BTC", b, L.features(b, pays), pays)[0].net, -0.13 + 0.1);
});
test("lab: random prices are rejected, a planted effect passes, and more tries raise the bar", () => {
  let x = 11; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647, none = new Map(), rule = { side: "long", markets: ["BTC"], when: [{ feature: "hourUtc", op: "<", value: 1 }], holdHours: 6 };
  const make = (drift) => { let p = 100; const b = []; for (let i = 0; i < 8000; i++) { const o = p; p *= 1 + (rnd() - 0.5) / 100 + (i % 24 < 6 ? drift : 0); b.push([i * H, o, Math.max(o, p), Math.min(o, p), p]); } return { BTC: { bars: b, funding: none, features: L.features(b, none) } }; };
  assert.equal(L.judge(rule, make(0), 30).pass, false); const good = L.judge(rule, make(0.002), 30); assert.equal(good.pass, true, good.why.join());
  assert.equal(L.bar(10), 3); assert.ok(L.bar(10000) > 3.8 && L.bar(10000) < 3.9);
});
test("lab: a rule that only rides a rising market is rejected", () => {
  let x = 5; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647, none = new Map(), b = []; let p = 100;
  for (let i = 0; i < 8000; i++) { const o = p; p *= 1 + (rnd() - 0.5) / 100 + 0.0005; b.push([i * H, o, Math.max(o, p), Math.min(o, p), p]); }
  const j = L.judge({ side: "long", markets: ["BTC"], when: [{ feature: "hourUtc", op: "<", value: 1 }], holdHours: 24 }, { BTC: { bars: b, funding: none, features: L.features(b, none) } }, 30);
  assert.ok(j.total.t > 3 && j.halves.every((h) => h.mean > 0), "the old test alone would pass it"); assert.equal(j.pass, false); assert.ok(Math.abs(j.excess.mean) < 0.3);
});
const step = (s, price, h, ...a) => D.stepShadow(s, { ...px, BTC: price }, T + h * H, ...a);
test("shadow: a rejected plan is followed to its stop or target with costs, and the real desk stays untouched", () => {
  const real = D.newDesk(), before = JSON.stringify(real), win = D.newShadow(plan(), false, "no", T), lose = D.newShadow(plan(), true, "yes", T);
  for (const s of [win, lose]) { step(s, 100, 0); assert.equal(s.state, "open"); }
  step(win, 116, 1); step(lose, 94.9, 1);
  assert.equal(win.state, "closed"); assert.equal(win.exit, "target"); assert.ok(win.r > 2 && win.r < 3); assert.ok(lose.r < -0.95 && lose.r > -1.1); assert.equal(win.desk, undefined); assert.equal(JSON.stringify(real), before);
  const score = D.shadowScore([win, lose, D.newShadow(plan(), false, "no", T)]); assert.deepEqual([score.rejected.reviewed, score.rejected.closed, score.rejected.won, score.accepted.won], [2, 1, 1, 0]); near(score.rejected.meanR, win.r);
});
test("shadow: waits for its entry, can expire, survives a save, and is not counted twice", () => {
  const p = plan({ entry: { type: "zone", lo: 97, hi: 98 }, target: 120, stop: 92 });
  const s = JSON.parse(JSON.stringify(D.newShadow(p, false, "no", T))); assert.ok(D.sameShadow(s, p, false)); assert.ok(!D.sameShadow(s, p, true));
  step(s, 100, 1); assert.equal(s.state, "waiting"); step(s, 97.5, 2, true); assert.equal(s.state, "waiting"); step(s, 97.5, 3); assert.equal(s.state, "open");
  step(s, 99, 4, false, true); assert.equal(s.exit, "closed before an event"); assert.ok(!D.sameShadow(s, p, false));
  const late = D.newShadow(p, false, "no", T); step(late, 100, 25); assert.equal(late.state, "no entry"); assert.equal(D.shadowScore([late]).rejected.meanR, null);
});
test("link: finds the usual move per 1% of the index, and says nothing on short history", () => {
  let x = 3; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647 - 0.5, a = [], b = []; let p = 100, q = 100;
  for (let i = 0; i < 900; i++) { const m = rnd() / 100; q *= Math.exp(m); p *= Math.exp(2 * m + rnd() / 100); a.push([i * H, p, p, p, p]); b.push([i * H, q, q, q, q]); }
  const l = K.link(a, b); near(l.beta, 2, 0.3); assert.ok(l.correlation > 0.8 && l.correlation < 0.97); near(K.link(b, b).beta, 1); assert.equal(K.link(a.slice(-100), b), null); assert.equal(K.link([], b), null);
});
test("every market has a cost and a leverage limit, and SP500 stays at 40x or less", () => {
  for (const c of Object.keys(D.COINS)) { assert.ok(D.cost(c) > 0 && D.EXCHANGE_LEV[c] >= 10, c); assert.ok(D.liqDistance(c, D.leverageOf(c, 40)) > 0.01, c); }
  assert.equal(D.leverageOf("xyz:SP500", 50), 40); assert.equal(D.leverageOf("HYPE", 40), 10); near(D.liqDistance("xyz:SP500", 40), 0.015 / 0.99);
});

test("fixed meetings follow the New York clock, also in summer, on short days and at weekends", () => {
  const on = (day) => C.fixedMeetings(Date.parse(`${day}T12:00:00Z`)).filter((m) => new Date(m.t).toISOString().startsWith(day)).map((m) => new Date(m.t).toISOString().slice(11, 16));
  assert.deepEqual(on("2026-12-23"), ["14:10", "17:45", "21:10"]); assert.deepEqual(on("2027-06-15"), ["13:10", "16:45", "20:10"]); assert.deepEqual(on("2026-12-24"), ["14:10", "16:15", "18:10"]);
  assert.equal(on("2026-12-26").length, 3); assert.match(C.fixedMeetings(Date.parse("2026-12-25T12:00:00Z")).find((m) => m.t > Date.parse("2026-12-25T12:00:00Z")).name, /closed/);
});
test("extra meetings: at most three, in the next day, away from the others", () => {
  const now = Date.parse("2026-12-23T21:15:00Z"), x = (utc) => ({ utc, why: "w" });
  assert.deepEqual(C.extraMeetings([x("2026-12-24T02:00:00Z"), x("2026-12-24T14:20:00Z"), x("2026-12-23T21:30:00Z"), x("2026-12-26T02:00:00Z"), x("tonight"), null], now).map((m) => m.t), [Date.parse("2026-12-24T02:00:00Z")]);
  assert.equal(C.extraMeetings([1, 3, 5, 7].map((h) => x(`2026-12-24T0${h}:00:00Z`)), now).length, 3); assert.deepEqual(C.extraMeetings(undefined, now), []);
});
test("feeds: titles from RSS and Telegram pages come out as plain text, repeats count once", () => {
  const rss = '<item><title><![CDATA[Fed cuts &amp; markets jump]]></title><pubDate>Wed, 23 Dec 2026 06:00:00 GMT</pubDate></item><item><title>No date</title></item>';
  assert.deepEqual(F.headlines("https://x.test/rss", rss), [{ t: Date.parse("2026-12-23T06:00:00Z"), title: "Fed cuts & markets jump" }]);
  const tg = '<div class="tgme_widget_message_wrap x"><div class="tgme_widget_message_text js-message_text" dir="auto">OIL <b>JUMPS</b> 5&#37;</div><time datetime="2026-12-23T06:01:00+00:00" class="time"></time></div>';
  assert.deepEqual(F.headlines("https://t.me/s/x", tg), [{ t: Date.parse("2026-12-23T06:01:00Z"), title: "OIL JUMPS 5%" }]);
  assert.equal(F.sameKey("FinancialJuice: Fed cuts rates by 50 bps"), F.sameKey("Fed cuts rates by 50 bps - Reuters"));
});

test("the news report must cover US data, Fed speakers, and winners as well as losers", () => {
  const { required, properties: p } = A.TEAM.news.schema;
  for (const k of ["releases", "fed", "ripples", "precedents", "candidates"]) assert.ok(required.includes(k), k);
  assert.deepEqual(p.releases.items.required, ["name", "utc", "actual", "forecast", "previous", "surprise", "effect"]);
  assert.ok(["hurt", "helped", "status"].every((k) => p.ripples.items.required.includes(k)));
  assert.equal(C.EVENTS.filter((e) => e.name === "US PPI inflation").length, 6);
});
test("stocks outside the 11: only with data, high leverage up to the limit of the exchange, and they survive without the list", () => {
  const raw = { coin: "xyz:USAR", pot: "day", side: "long", entry: { type: "now", lo: null, hi: null }, stop: 95, target: 115, strength: "normal", leverage: null, expiresHours: 5, exitBy: null, setup: "news", thesis: "a", wrongIf: "b" }, p = { ...px, "xyz:USAR": 100 };
  assert.ok(D.checkPlan(raw, p, T).error); assert.ok(D.checkPlan(raw, px, T, { "xyz:USAR": 10 }).error);
  const turbo = { ...raw, pot: "turbo", leverage: 20, stop: 97 };
  assert.match(D.checkPlan(turbo, p, T, { "xyz:USAR": undefined }).error, /leverage limit/);
  assert.match(D.checkPlan({ ...turbo, stop: 95 }, p, T, { "xyz:USAR": 10 }).error, /liquidation/);
  const t = D.checkPlan(turbo, p, T, { "xyz:USAR": 10 }).plan, td = D.newDesk(); assert.equal(t.leverage, 10); assert.equal(D.open(td, t, p, T).type, "open");
  near(td.pos["turbo|xyz:USAR"].liq, 100 - 5 / 0.95); assert.equal(D.watch(td, { ...p, "xyz:USAR": 90 }, T + H)[0].why, "liquidated"); assert.ok(D.potEquity(td, "turbo", p) > 170);
  const { plan } = D.checkPlan(raw, p, T, { "xyz:USAR": 10 }), d = D.newDesk(); assert.equal(D.open(d, plan, p, T).type, "open");
  assert.ok(Number.isFinite(D.equity(d, p)));
  const [e] = D.watch(d, { ...p, "xyz:USAR": 94 }, T + H); assert.equal(e.why, "stop"); assert.ok(e.net < 0 && Number.isFinite(D.equity(d, px)));
});
test("results dates of other stocks and general events guard their high leverage, holidays do not", () => {
  const uni = { "xyz:MU": { name: "Micron" } }, iso = (h) => new Date(T + h * H).toISOString(), r = C.addResults({}, [{ coin: "MU", nextResults: iso(20) }, { coin: "NOPE", nextResults: iso(20) }, null], uni, T);
  assert.deepEqual(Object.keys(r), ["xyz:MU"]); assert.deepEqual(C.addResults(r, [{ coin: "xyz:MU", nextResults: null }], uni, T), r);
  assert.deepEqual(C.addResults(r, [], uni, T + 50 * H), {});
  const ev = Object.values(r); assert.ok(C.blocksMargin(ev, "xyz:MU", T)); assert.ok(!C.blocksMargin(ev, "xyz:AMD", T)); assert.ok(C.forcesClose(ev, "xyz:MU", T + 19.5 * H));
  assert.ok(C.blocksMargin([{ t: T + H, coins: ["xyz:SP500"] }], "xyz:MU", T)); assert.ok(!C.blocksMargin([{ t: T + H, coins: ["xyz:SP500"] }], "BTC", T));
  assert.equal(C.addFound([], [], [{ name: "NYSE closed for Christmas (time shown is the usual open)", utc: iso(30), coins: ["xyz:SP500"], source: "nyse.com" }], T).added.length, 0);
});
test("the list of other markets holds stocks, commodities, currencies and busy coins, never the 11 or delisted names", () => {
  const row = { midPx: "10", prevDayPx: "8", dayNtlVlm: "5", impactPxs: ["9.99", "10.01"] }, names = ["xyz:USAR", "xyz:NVDA", "xyz:JPY", "xyz:OLD", "xyz:NOPX", "xyz:STX"], about = names.map((n) => [n, { category: n === "xyz:JPY" ? "fx" : "stocks", displayName: n }]);
  const u = D.otherStocks({ universe: names.map((name) => ({ name, ...(name === "xyz:OLD" && { isDelisted: true }) })) }, names.map((n) => (n === "xyz:NOPX" ? { midPx: null } : row)), about);
  assert.deepEqual(Object.keys(u), ["xyz:USAR", "xyz:JPY", "xyz:STX"]); assert.equal(u["xyz:USAR"].change24hPct, 25); assert.equal(u["xyz:USAR"].spreadPct, 0.2); assert.equal(u["xyz:JPY"].kind, "currency");
  const coins = D.otherStocks({ universe: ["BTC", "SOL", "STX", "TINY"].map((name) => ({ name })) }, ["9e9", "9e9", "9e9", "9e5"].map((dayNtlVlm) => ({ ...row, dayNtlVlm })), about);
  assert.deepEqual(Object.keys(coins), ["SOL"]); assert.equal(coins.SOL.kind, "crypto"); // BTC is one of the 11, STX is also a stock, TINY has no volume
  assert.deepEqual(D.nominated([{ coin: "USAR" }, { coin: "xyz:USAR" }, { coin: "MP" }, { coin: "__proto__" }, null, { coin: "SOL" }], { ...u, ...coins }), ["xyz:USAR", "SOL"]);
  assert.equal(D.fullName("BTC"), "BTC"); assert.equal(D.fullName("NVDA"), "xyz:NVDA"); assert.equal(D.fullName("SOL", coins), "SOL");
});
test("sectors: two markets of one sector in one direction are enough", () => {
  const p = (coin, side) => ({ coin, side }), chips = [p("xyz:NVDA", 1), p("xyz:AMD", 1)];
  assert.equal(X.crowded(p("xyz:MU", 1), chips), "chips"); assert.equal(X.crowded(p("xyz:MU", -1), chips), null);
  assert.equal(X.crowded(p("xyz:AMD", 1), chips), null); // another pot or a new plan in the same market
  assert.equal(X.crowded(p("xyz:SOXS", -1), chips), "chips"); assert.equal(X.crowded(p("xyz:SOXS", 1), chips), null); // this fund rises when chips fall
  assert.equal(X.crowded(p("SOL", 1), [p("BTC", 1), p("BTC", 1)]), null); assert.equal(X.crowded(p("SOL", 1), [p("BTC", 1), p("HYPE", 1)]), "crypto");
  for (const c of Object.keys(D.COINS)) assert.ok(X.sectorsOf(c).length, c);
});
test("sectors: news brings the busiest liquid markets of each sector in turns", () => {
  const m = (volume24hUsd, spreadPct = 0.05) => ({ volume24hUsd, spreadPct }), u = { "xyz:CL": m(9e6), "xyz:BRENTOIL": m(8e6), "xyz:XLE": m(7e6, 0.4), "xyz:SILVER": m(6e6), "xyz:HO": m(1e5), SOL: m(9e9) };
  assert.deepEqual(X.fromSectors(["oil and gas", "precious metals", "nonsense"], u, [], 6), ["xyz:CL", "xyz:SILVER", "xyz:BRENTOIL"]);
  assert.deepEqual(X.fromSectors(["oil and gas"], u, ["xyz:CL"], 1), ["xyz:BRENTOIL"]); assert.deepEqual(X.fromSectors(undefined, u, [], 6), []);
});
test("chart scan: best setups first, old ones out, one sector not three times", () => {
  const now = 9e12, s = (coin, score, t = now, side = 1) => [coin, { coin, t, found: score === null ? null : { side, score } }], scans = Object.fromEntries([s("xyz:MU", 9), s("xyz:AMD", 8), s("xyz:INTC", 7), s("SOL", 5), s("xyz:EUR", 20, now - 2 * 36e5), s("xyz:CL", null)]);
  assert.deepEqual(X.best(scans, now, 8).map((x) => x.coin), ["xyz:MU", "xyz:AMD", "SOL"]); assert.equal(X.best(scans, now, 1).length, 1);
});
test("chart scan: a fresh bounce with room is found, one under a near resistance is not", () => {
  const wave = (top) => { const b = []; for (let i = 0; i < 300; i++) { const x = 100 + (top - 100) * (0.5 - 0.5 * Math.cos((i / 24) * 2 * Math.PI)); b.push([i * 36e5, x, x + 0.3, x - 0.3, x]); } b.length = 288; return [...b, [288 * 36e5, 100.4, 100.6, 99.6, 100.5], [289 * 36e5, 100.5, 101.4, 99.65, 101.2]]; };
  const far = K.chance(wave(110), []); assert.equal(far?.setup, "bounce"); assert.equal(far.side, 1); assert.ok(far.roomInRisks >= 2); assert.equal(K.chance(wave(102.5), []), null); assert.equal(K.chance([], []), null);
});
const NOW = Date.parse("2026-12-25T12:00:00Z"), bet = (id, p, more = {}) => ({ id, question: `Q${id}?`, groupItemTitle: `A${id}`, outcomes: '["Yes", "No"]', outcomePrices: JSON.stringify([String(p), String(1 - p)]), active: true, closed: false, endDate: "2027-01-28T00:00:00Z", spread: 0.01, volume24hr: 60000, liquidityNum: 50000, oneDayPriceChange: 0.05, ...more });
test("odds: open questions with money in them, no price bets, no broken rows", () => {
  const rows = O.polymarket([{ id: 1, title: "Fed <b>Decision</b>\nin January?", markets: [bet(1, 0.88), bet(2, 0.1), bet(3, 0.5, { closed: true }), bet(4, 0.5, { spread: 0.4 }), bet(5, 0.5, { outcomePrices: "x" }), bet(6, 0.5, { endDate: "2026-12-01T00:00:00Z" })] }, { id: 1, title: "same again", markets: [bet(1, 0.88)] }, { id: 2, title: "What price will Bitcoin hit in December?", markets: [bet(7, 0.5)] }, { id: 3, title: "Tiny", markets: [bet(8, 0.5, { volume24hr: 10 })] }, null], NOW);
  assert.equal(rows.length, 1); assert.equal(rows[0].question, "Fed Decision in January?"); assert.deepEqual(rows[0].answers.map((a) => a.answer), ["A1", "A2"]);
  assert.deepEqual(O.polymarket({ error: 1 }, NOW), []);
  const v = O.oddsView({ poly: { t: NOW, rows } }, NOW); assert.equal(v.polymarket[0].answers[0].chancePct, 88); assert.equal(v.polymarket[0].answers[0].points24h, 5);
  assert.equal(O.oddsView({ poly: { t: NOW - 3 * 36e5, rows } }, NOW), "not known now"); assert.equal(O.oddsView({}, NOW), "not known now");
});
test("odds: Kalshi gives the next event and the answers nearest to 50%", () => {
  const m = (event_ticker, close_time, yes_sub_title, b, a) => ({ event_ticker, close_time, title: "CPI?", yes_sub_title, yes_bid_dollars: b, yes_ask_dollars: a });
  const k = O.kalshi("CPI", [m("LATER", "2027-12-10T00:00:00Z", "x", "0.5", "0.52"), m("NEXT", "2027-01-13T00:00:00Z", "Above 3.2%", "0.80", "0.84"), m("NEXT", "2027-01-13T00:00:00Z", "Above 3.3%", "0.34", "0.36"), m("NEXT", "2027-01-13T00:00:00Z", "Above 9%", "0.00", "0.09"), m("NEXT", "2027-01-13T00:00:00Z", "wide", "0.10", "0.90")], NOW);
  assert.deepEqual(k.answers, [{ answer: "Above 3.3%", chancePct: 35 }, { answer: "Above 3.2%", chancePct: 82 }]); assert.equal(O.kalshi("CPI", undefined, NOW), null);
});
test("odds: a jump within an hour is said once, a slow drift or a small question never", () => {
  const rows = (p, more) => O.polymarket([{ id: 1, title: "Truce?", markets: [bet(1, p, more)] }], NOW), past = {}, m = 6e4;
  assert.deepEqual(O.jumps(rows(0.2), past, NOW), []); assert.deepEqual(O.jumps(rows(0.3), past, NOW + 10 * m), []);
  assert.deepEqual(O.jumps(rows(0.6), past, NOW + 20 * m), ["Odds moved from 20% to 60% in 20 minutes: Truce?"]); assert.deepEqual(O.jumps(rows(0.6), past, NOW + 25 * m), []);
  const slow = {}; O.jumps(rows(0.2), slow, NOW); assert.deepEqual(O.jumps(rows(0.6), slow, NOW + 61 * m), []);
  const small = {}; O.jumps(rows(0.2, { volume24hr: 2e4 }), small, NOW); assert.deepEqual(O.jumps(rows(0.6, { volume24hr: 2e4 }), small, NOW + m), []);
  const dying = {}, end = { endDate: "2026-12-26T00:00:00Z" }; O.jumps(rows(0.6, end), dying, NOW); assert.deepEqual(O.jumps(rows(0.1, end), dying, NOW + m), []);
});
test("past losses: the worst first, and like for like with the full record", () => {
  const t = (coin, side, setup, r) => ({ coin, side, setup, r, net: r * 10 }), all = [t("BTC", -1, "reject", -1), t("BTC", 1, "trend", 2), t("ETH", -1, "reject", -1.4), t("SOL", 1, "reject", -3), t("BTC", -1, "news", 1)];
  assert.deepEqual(D.worstLosses(all, 2).map((x) => x.coin), ["SOL", "ETH"]);
  const a = D.alike(all, { coin: "BTC", side: -1, setup: "reject" }); assert.equal(a.trades, 3); assert.equal(a.wins, 1); assert.ok(Math.abs(a.averageR + 1.4 / 3) < 1e-9); assert.deepEqual(a.losses.map((x) => x.coin), ["ETH", "BTC"]);
  assert.deepEqual(D.alike([], { coin: "BTC", side: 1, setup: "x" }), { trades: 0, wins: 0, averageR: null, losses: [] });
});
test("a trade past its stop in a closed market is noticed, and an empty answer is no decision", () => {
  const p = { coin: "xyz:META", side: 1, entry: 737, stop: 726.2 };
  assert.equal(D.onBorrowedRoom(p, 724, true), true);
  assert.equal(D.onBorrowedRoom(p, 727, true), false);
  assert.equal(D.onBorrowedRoom(p, 724, false), false); // the normal stop closes it
  assert.equal(D.onBorrowedRoom(p, undefined, true), false);
  assert.equal(D.onBorrowedRoom({ ...p, stake: 20 }, 724, true), false);
  assert.equal(A.isEmpty({ message: "placeholder", plans: [] }), true);
  assert.equal(A.isEmpty({ message: "Nothing new. META stays open.", plans: [] }), false);
  assert.equal(A.isEmpty({ lesson: null }), false);
});
test("the live stream: a headline is cleaned, junk and old news are dropped", () => {
  const now = Date.parse("2026-12-28T07:08:10Z"), m = (o) => F.streamed(JSON.stringify(o), now);
  assert.deepEqual(m({ title: "TRUMP: U.S. <b>STRIKE</b>", time: now - 5e3 }), { t: now - 5e3, title: "TRUMP: U.S. STRIKE", source: "Tree News" });
  assert.equal(m({ title: "later", time: now + 1e9 }).t, now);
  assert.equal(m({ title: "old", time: now - 2 * 36e5 }), null);
  assert.equal(m({ user: "x" }), null); assert.equal(F.streamed("ping", now), null); assert.equal(F.streamed("null", now), null);
  assert.ok(F.HOT.test("US military has launched precision strike against Cuba") && !F.HOT.test("Bitcoin ETF inflows grow"));
});
test("two meetings are never less than an hour apart", () => {
  const at = (s) => Date.parse(`2026-12-23T${s}:00Z`), night = at("06:00"); // fixed meetings at 14:10, 17:45 and 21:10 UTC
  assert.ok(C.tooClose(at("13:45"), night)); // PCE is out at 13:30: it joins the 14:10 meeting
  assert.ok(!C.tooClose(at("13:10"), night)); assert.ok(C.tooClose(at("13:11"), night));
  assert.ok(C.tooClose(at("15:09"), at("14:10"))); assert.ok(!C.tooClose(at("15:10"), at("14:10")));
});
test("a failed news scan is tried again, and an answer without a web search is seen", async () => {
  let n = 0;
  assert.equal(await A.retry(async () => { if (++n < 3) throw new Error("down"); return "ok"; }, [1, 1]), "ok");
  assert.equal(n, 3); n = 0;
  await assert.rejects(A.retry(async () => { n++; throw new Error("down"); }, [1, 1]), /down/);
  assert.equal(n, 3);
  assert.equal(A.searches({ modelUsage: { a: { webSearchRequests: 0 }, b: { webSearchRequests: 2 } } }), 2);
  assert.equal(A.searches({ modelUsage: { a: { webSearchRequests: 0 } } }), 0);
  assert.equal(A.searches({}), null);
});

test("alarm: a second headline joins the first, and a price move never hides the news", () => {
  const price = C.joinAlarm(null, "BTC moved", false, 1), bank = C.joinAlarm(price, "banks", true, 2), both = C.joinAlarm(bank, "truce", true, 3);
  assert.deepEqual(bank, { why: "banks", news: true, t: 2 });
  assert.deepEqual(both, { why: "banks. Also: truce", news: true, t: 3 });
  assert.equal(C.joinAlarm(both, "ETH moved", false, 4), both);
});

test("urgent news: only critical and sourced news goes straight to Fable, noise frees the plans", () => {
  const way = (value, status) => C.newsRoute({ value, status });
  assert.deepEqual([way("critical", "confirmed"), way("critical", "reported"), way("critical", "rumour"), way("medium", "confirmed"), way("critical", "false"), way("none", "confirmed")], ["fast", "fast", "team", "team", "drop", "drop"]);
  const both = C.joinAlarm(C.joinAlarm(null, "banks", true, 2), "truce", true, 3);
  assert.deepEqual(C.leaveAlarm(both, "banks"), { why: "truce", news: true, t: 3 });
  assert.equal(C.leaveAlarm(C.leaveAlarm(both, "banks"), "truce"), null);
  const price = { why: "BTC moved", news: false, t: 1 };
  assert.equal(C.leaveAlarm(price, "banks"), price);
  assert.equal(C.leaveAlarm(null, "banks"), null);
});

test("every closed trade waits for its own review, oldest first, also two that close together", () => {
  const d = D.newDesk(); for (const coin of ["BTC", "ETH"]) { D.open(d, plan({ coin }), px, T); D.close(d, D.key("long", coin), 101, T + H, "target"); }
  assert.equal(D.unreviewed(d).coin, "BTC"); d.trades[0].review = ""; // an empty review still counts
  assert.equal(D.unreviewed(d).coin, "ETH"); d.trades[1].review = "ok"; assert.equal(D.unreviewed(d), undefined);
});

test("the stock market's next long closure is known, holidays and short days included", () => {
  const at = (t) => C.stockHours(Date.parse(t));
  assert.deepEqual(at("2026-12-24T15:00:00Z"), { usStocksOpenNow: true, longClosure: { runsNow: false, fromUtc: "2026-12-24T18:00:00.000Z", toUtc: "2026-12-28T14:30:00.000Z", hours: 93 } });
  const sunday = at("2026-12-27T12:00:00Z"); assert.equal(sunday.usStocksOpenNow, false); assert.equal(sunday.longClosure.runsNow, true);
  assert.equal(at("2026-12-28T14:30:00Z").longClosure.fromUtc, "2026-12-31T21:00:00.000Z"); // New Year's Day is a Friday
  assert.equal(at("2027-01-06T03:00:00Z").longClosure.fromUtc, "2027-01-08T21:00:00.000Z"); // a normal night is not a long closure
});

test("the page shows how far each plan got", () => {
  const d = D.newDesk(), s = (coin, accepted, made) => ({ coin, pot: "long", side: 1, accepted, made, reason: "r" }), ends = (l) => D.planPaths(d, l, 9).map((x) => x.end);
  D.open(d, plan(), px, T + 5); D.close(d, D.key("long", "BTC"), 110, T + 9, "target"); D.open(d, plan({ coin: "ETH" }), px, T + 5); d.plans[D.key("long", "HYPE")] = plan({ coin: "HYPE" });
  assert.deepEqual(ends([s("BTC", true, T), s("ETH", true, T), s("HYPE", true, T), s("BTC", false, T), s("xyz:NVDA", true, T)]), ["not filled", "rejected", "waiting", "open", "closed"]);
  assert.deepEqual(ends([s("BTC", true, T), s("BTC", true, T + 20)]), ["not filled", "closed"]); // an old trade does not count for a newer plan
});
test("every sentence with values on the page has its Turkish, with the same values", () => {
  const html = readFileSync(new URL("./room.html", import.meta.url), "utf8"), known = new Set(Object.keys(TR));
  for (const [en, tr] of Object.entries(TR)) assert.deepEqual([...new Set(tr.match(/\{\d\}/g) ?? [])].filter((v) => +v[1] >= (en.match(/\{\}/g) ?? []).length), [], en);
  const start = [...html.matchAll(/tt`([^`$]*[A-Za-z]{3,}[^`$]*)\$\{/g)].map((m) => m[1].replaceAll("\\n", "\n")); assert.ok(start.length > 40);
  for (const s of start) assert.ok([...known].some((k) => k.startsWith(`${s}{}`)), s);
  const { T, tt } = translator({ "News is real.": "Haber gerçek." });
  assert.equal(tt`Skeptic said no: ${"News is real."}`, "Şüpheci hayır dedi: Haber gerçek."); assert.equal(tt`said no to ${11} of ${19}`, "19 planın 11 tanesine hayır"); assert.equal(T("constructor"), "constructor");
});
test("agents' words are sent for Turkish once, newest first, and an answer with another number is refused", () => {
  const list = texts({ status: "running", chat: [{ text: "Old message here." }, { text: "New message here.", data: { items: [{ headline: "Deep item here", source: "Some news site" }] } }], trades: [{ why: "planned exit time" }] });
  assert.deepEqual(list, ["New message here.", "Old message here.", "Deep item here"]);
  assert.equal(batch(["a".repeat(9000), "b"]).length, 1);
  assert.deepEqual(accept(["Stop at 48,154.", "Up 3%."], [{ n: 0, tr: "Stop 48,145."}, { n: 1, tr: "%3 yukarıda." }, { n: 7, tr: "x" }]), { "Up 3%.": "%3 yukarıda." });
});
test("the visitor counter counts each open page once and only while it is open", () => {
  const c = counter(5), a = "a".repeat(12), b = "b".repeat(12);
  c.see(a, 0); c.see(a, 5e3); c.see(b, 5e3); c.see("x", 5e3); c.see(null, 5e3); assert.deepEqual(c.read(6e3), { watching: 2, visits: 7 });
  c.see(a, 40e3); assert.deepEqual(c.read(41e3), { watching: 1, visits: 7 }); c.read(60 * 6e4); c.see(a, 61 * 6e4); assert.equal(c.read(61 * 6e4).visits, 8);
  for (let i = 0; i < 50; i++) c.see(String(i).padStart(12, "0"), 200 * 6e4, "one address"); assert.equal(c.read(200 * 6e4).visits, 28);
  const ok = limit(2, 100); assert.deepEqual([ok("a", 0), ok("a", 1), ok("a", 2), ok("b", 2), ok("a", 100)], [true, true, false, true, true]);
});
test("the page's script passes its own security rule, also from a Windows copy", async () => {
  const rule = async (html) => { let h; await site(html)({ method: "GET", url: "/", headers: {} }, { writeHead: (_, x) => ((h = x), { end() {} }) }); return h["content-security-policy"]; };
  assert.equal(await rule("<script>\r\na\r\n</script>"), await rule("<script>\na\n</script>"));
});
test("the public site hides error texts and costs, and sends the slow parts once", () => {
  const s = { now: 1, status: "error: C:/secret", usage: { day: "d", runs: 2, usd: 9 }, secret: 1, chart: null, news: null, heat: [], chat: [{ from: "code", text: "News did not answer: exit 1: /var/lib/x" }], events: [{ type: "error", what: "x" }, { type: "open" }] };
  const o = open(s); assert.equal(/secret|var\/lib|usd/.test(JSON.stringify(o)), false); assert.equal(o.chat[0].text, "News did not answer."); assert.deepEqual(o.events, [{ type: "open" }]);
  const c = copies(o), later = copies({ ...o, now: 2 }); assert.equal(c.v, later.v); assert.equal("chat" in c.small, false); assert.equal(c.full.chat.length, 1); assert.notEqual(copies({ ...o, chat: [] }).v, c.v);
});

test("week: the money made is counted from the start of the week, and a finished week is kept with its result", () => {
  const g = D.goalStep(null, 950, T); assert.deepEqual([g.need, g.start, g.until - g.from, g.weeks], [150, 950, 7 * DAY, []]);
  assert.equal(D.goalStep(g, 2000, T + 7 * DAY - 1), g);
  const miss = D.goalStep(g, 1099, T + 7 * DAY); assert.deepEqual([miss.start, miss.from, miss.weeks[0].made, miss.weeks[0].met], [1099, T + 7 * DAY, 149, false]);
  assert.equal(D.goalStep(miss, 1249, T + 14 * DAY).weeks[1].met, true);
});

test("doubt: a plan the skeptic rejects goes live at half size and counts as live on the page", () => {
  const full = D.newDesk(), half = D.newDesk(); D.open(full, plan(), px, T); D.open(half, { ...plan(), doubt: "thin reason" }, px, T);
  const k = D.key("long", "BTC"); near(half.pos[k].risk, full.pos[k].risk / 2);
  const s = D.newShadow({ ...plan(), doubt: "thin reason" }, false, "no", T); assert.deepEqual([s.accepted, s.live], [false, true]);
  half.pos[k].opened = T + 5; assert.equal(D.planPaths(half, [s], 5)[0].end, "open");
});

test("both pages hand out the picture of the robots", async () => {
  let head, sent; const r = { writeHead: (c, h) => ((head = [c, h["content-type"]]), { end: (x) => (sent = x) }) };
  await site("<script></script>")({ method: "GET", url: "/crew.webp", headers: {} }, r);
  assert.deepEqual(head, [200, "image/webp"]); assert.equal(sent.subarray(8, 12).toString(), "WEBP");
  assert.match(readFileSync(new URL("./bot.mjs", import.meta.url), "utf8"), /"\/crew\.webp"/);
});
test("a donation counts once, even when a chain reader answers with an old balance", () => {
  let s, sum = 0; for (const a of [5, 5, 8, 5, 8, 8, 8, 5, 8, 8]) { const r = reading(s, a); s = r.next; sum += r.came; } assert.equal(sum, 3); // money from before is not a donation
  for (let i = 0; i < 10; i++) s = reading(s, 1).next; assert.deepEqual(s, { at: 1 }); // the owner took money out
  s = reading(s, 4).next; assert.equal(reading(s, 4).came, 3);
});
test("donations fill a missed week only when they are enough, and the rest moves on", () => {
  const goal = { need: 150, from: 20, weeks: [{ from: 0, until: 10, made: 100 }, { from: 10, until: 20, made: -10 }] }, g = (t, usd) => ({ t, usd });
  assert.deepEqual(pool([g(3, 70), g(15, 30), g(25, 5)], goal), { week: 55, saved: [10] });
  assert.deepEqual(pool([], { ...goal, weeks: [] }), { week: 0, saved: [] });
  assert.equal(box(null, goal), null); assert.equal(box({ to: { sol: {} }, gifts: [{ ...g(25, 5), from: "sender" }] }, goal).last[0].from, undefined); assert.deepEqual(box({ to: {}, gifts: [g(25, 0.02)] }, goal).last, []);
});
test("only real public addresses are taken, and each gets a code", () => {
  assert.ok(isEvm("0x000000000000000000000000000000000000dEaD") && isSol("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")); assert.ok(!isEvm("0x12") && !isSol("0OIl") && !isSol(undefined));
  assert.equal(createHash("sha1").update(qr("0x000000000000000000000000000000000000dEaD")).digest("hex").slice(0, 12), "5abe88cc4edd"); // this one was read back with a QR reader
});
test("a donor's name and note are plain words, and signing never changes the sum", () => {
  for (const bad of ["see www.x.com", "buy at pump.fun", "https://a", "@handle", "0x00000000dead", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4w", "a".repeat(91)]) assert.equal(words(bad, 90), null, bad);
  assert.equal(words(" Hold\n the\u202e line. Go! ", 90), "Hold the line. Go!"); assert.equal(words("Çağrı <b>", 24), "Çağrı <b>"); assert.equal(words(undefined, 24), "");
  const l = [{ t: 1, usd: 100, amount: 2, coin: "SOL", chain: "Solana" }], tx = { chain: "Solana", coin: "SOL", amount: 0.5 };
  assert.equal(sign(l, { ...tx, coin: "USDC" }, "A", ""), false); assert.equal(sign(l, tx, "A", "go"), true); assert.deepEqual(l.map((g) => [g.usd, g.name]), [[75, undefined], [25, "A"]]);
  assert.equal(sign(l, { ...tx, amount: 1.5 }, "B", ""), true); assert.equal(sign(l, tx, "C", ""), false); assert.deepEqual(l.map((g) => g.name), ["B", "A"]); assert.equal(sign([{ t: 1, usd: 0.5, amount: 0.01, coin: "SOL", chain: "Solana" }], { ...tx, amount: 0.01 }, "D", ""), null);
});
test("a visitor can write nothing but a signature, and only as JSON", async () => {
  const go = async (method, url, headers) => { let c; await site("<script></script>")({ method, url, headers }, { writeHead: (x) => ((c = x), { end() {} }) }); return c; };
  assert.equal(await go("POST", "/api/sign", { "content-type": "text/plain" }), 400); assert.equal(await go("POST", "/api/state", {}), 405); assert.equal(await go("POST", "/hide", { "content-type": "application/json" }), 405);
});
test("the page script parses", () => { for (const [, js] of readFileSync(new URL("./room.html", import.meta.url), "utf8").matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(js); }); // two names that clash leave an empty page

// Rules v5. The numbers in brackets are the scenarios of the owner's review, section 18.
const STOCK = "xyz:TSLA", FRI = Date.parse("2026-12-18T20:00:00Z"), small = { pot: "day", stop: 99.3, target: 102 }; // a near stop, where the leverage limit of the pot decides the size
test("size [1]: a no from the skeptic and a drawdown cut the size that would really open, also with a near stop", () => {
  const size = (o = {}, peak = 1000) => { const d = D.newDesk(); d.peak = peak; return D.open(d, { ...plan(small), ...o }, px, T).notional; };
  const normal = size(); near(normal, 1200);
  near(size({ doubt: "x" }), normal / 2); near(size({}, 1130), normal / 2); near(size({}, 1190), normal / 4); near(size({ doubt: "x" }, 1130), normal / 4);
  const t = D.newDesk(), h = D.newDesk(), a = D.open(t, plan(turbo), px, T), b = D.open(h, { ...plan(turbo), doubt: "x" }, px, T); near(b.stake, a.stake / 2);
  const poor = D.newDesk(); poor.cash.day = 5; assert.match(D.open(poor, { ...plan(small), doubt: "x" }, px, T).why, /no size left/);
});
test("size [3]: a stock held through a closure is sized for its wider stop, and one that ends before it is not", () => {
  const go = (closes, o = {}) => { const d = D.newDesk(), e = D.open(d, plan({ coin: STOCK, ...o }), px, T, closes); return { d, e }; };
  const { d, e } = go(true); near(e.maxRisk, 15, 0.01); assert.ok(e.risk < 13);
  assert.deepEqual(D.watch(d, { ...px, [STOCK]: 94.01 }, T, true), []); const [c] = D.watch(d, { ...px, [STOCK]: 94 }, T, true); near(c.net, -15, 0.05);
  near(go(false).e.risk, 15, 0.01); near(go(true, { coin: "BTC" }).e.risk, 15, 0.01);
});
test("size [10, 11]: all stops together never cost more than 6% of the account", () => {
  const d = D.newDesk(), coins = Object.keys(D.COINS); const no = [];
  for (const pot of ["long", "day"]) for (const coin of coins) { const e = D.open(d, plan({ coin, pot }), px, T, true); if (e.type === "refused") no.push(e.why); assert.ok(D.heat(d) <= 0.06 * D.equity(d, px) + 0.1, String(D.heat(d))); }
  assert.ok(no.some((w) => /all stops together/.test(w)), no.join()); const before = D.equity(d, px), n = Object.keys(d.pos).length; assert.ok(n >= 3);
  D.watch(d, Object.fromEntries(coins.map((c) => [c, D.COINS[c] === "crypto" ? 95 : 94])), T, true); assert.deepEqual(d.pos, {}); assert.ok(before - D.equity(d, px) <= 60, String(before - D.equity(d, px)));
  const safe = D.newDesk(); D.open(safe, plan(), px, T); const was = D.heat(safe); safe.pos["long|BTC"].stop = 101; assert.ok(was > 14 && D.heat(safe) === 0); // a stop in profit frees the room
});
test("positions from before v5 keep their fee, and count with the wider stop", () => {
  const d = D.newDesk(); D.open(d, plan({ coin: STOCK }), px, T); const p = d.pos[`long|${STOCK}`]; delete p.wide; delete p.rules; near(D.atRisk(p), p.qty * (6 + 0.22)); // stop 5 away, one more for the closure
  const [c] = D.watch(d, { ...px, [STOCK]: 90 }, T); assert.equal(c.rules, "v4"); near(c.costs, p.qty * 0.0011 * 190); assert.equal(c.fees, undefined);
});
test("fees come from the exchange: growth mode, normal stock markets and crypto", () => {
  near(D.feeRate({ name: "BTC" }), 0.00045); near(D.feeRate({ name: "xyz:NVDA", growthMode: "enabled", deployerFeeScale: "1.0" }), 0.00009); near(D.feeRate({ name: "xyz:GOLD", deployerFeeScale: "1.0" }), 0.0009);
  near(D.feeRate({ name: "xyz:X", deployerFeeScale: "0.5" }), 0.000675); assert.equal(D.feeRate({ name: "xyz:X", deployerFeeScale: "x" }), null);
  const at = (o) => D.checkPlan(raw({ coin: STOCK, ...o }), px, T, {}, null, { [STOCK]: 0.00009 }); const { plan: p } = at(); assert.equal(p.fee1, 0.00009);
  assert.match(at({ pot: "day", stop: 99, target: 105 }).error, /at least 1\.10%/); // cheap fees do not bring the stops closer
  const d = D.newDesk(); D.open(d, p, px, T); const [c] = D.watch(d, { ...px, [STOCK]: 95 }, T); near(c.fees + c.slippage, c.costs); near(c.slippage / c.fees, 0.0003 / 0.00009); near(c.net, (c.price - 100) * (c.risk / (5 + 0.078)) - c.costs, 1e-3);
});
test("funding uses the price of its own hour, and a second run of the same hours adds nothing [12]", () => {
  const rates = [{ time: T + 40, rate: 0.01 }, { time: T + H + 3, rate: 0.01 }, { time: T + 9 * H, rate: 0.01 }], bars = [[T - H, 1, 1, 1, 90], [T, 1, 1, 1, 110]], r = D.atHour(rates, bars);
  assert.deepEqual(r.map((x) => x.px), [90, 110, undefined]); const d = D.newDesk(); D.open(d, plan(), px, T); const q = d.pos["long|BTC"].qty, c = d.cash.long;
  D.fund(d, "BTC", r, 100); near(c - d.cash.long, q * 0.01 * (90 + 110 + 100)); D.fund(d, "BTC", r, 100); near(c - d.cash.long, q * 3);
});
test("thesis and order: a zone that reaches a worse price than the thesis names is refused", () => {
  const live = { ...px, BTC: 49300 }, go = (o) => D.checkPlan(raw({ pot: "day", stop: 48700, target: 51000, entry: { type: "zone", lo: 49230, hi: 49370 }, ...o }), live, T);
  assert.match(go({ basis: { lo: 49246, hi: 49265 } }).error, /reaches 49370, but the thesis names 49246 to 49265/); // the real case of 2026-12-27
  assert.ok(go({ basis: { lo: 49230, hi: 49365 } }).plan); assert.ok(go({ basis: { lo: null, hi: null } }).plan); assert.ok(go({}).plan);
  assert.match(go({ side: "short", stop: 49900, target: 47000, basis: { lo: 49340, hi: 49370 } }).error, /reaches 49230/);
});
test("closures [25]: futures markets close later and open earlier than stocks, crypto has no name here", () => {
  const at = (t, stock) => { const g = C.longClosure(Date.parse(t), stock); return [new Date(g.from).toISOString(), new Date(g.to).toISOString()]; };
  assert.deepEqual(at("2027-01-06T12:00Z", true), ["2027-01-08T21:00:00.000Z", "2027-01-11T14:30:00.000Z"]); assert.deepEqual(at("2027-01-06T12:00Z", false), ["2027-01-08T22:00:00.000Z", "2027-01-10T23:00:00.000Z"]);
  assert.deepEqual(at("2026-12-30T12:00Z", false), ["2026-12-31T22:00:00.000Z", "2027-01-03T23:00:00.000Z"]); // New Year's Day is a Friday
  const d = D.newDesk(); for (const coin of [STOCK, "xyz:GOLD"]) D.open(d, plan({ coin }), px, T); // one stop per market, each with its own hours
  assert.deepEqual(D.watch(d, { ...px, [STOCK]: 94.5, "xyz:GOLD": 94.5 }, T, (c) => c === STOCK).map((e) => e.coin), ["xyz:GOLD"]);
});
test("plan id and rules go from the plan to the trade and its followed copy [23]", () => {
  const p = { ...plan(), id: "P7" }, d = D.newDesk(), e = D.open(d, p, px, T + H); assert.deepEqual([e.id, e.rules, e.priceAtPlan, e.waitedMinutes], ["P7", D.RULES, 100, 60]);
  const [c] = D.watch(d, { ...px, BTC: 95 }, T); assert.deepEqual([c.id, c.rules, c.firstStop], ["P7", D.RULES, 95]); assert.equal(D.newShadow(p, true, "", T).id, "P7");
});
test("a followed plan waits like a real one while the spread is wide or news blocks it", () => {
  const s = D.newShadow(plan({ entry: { type: "zone", lo: 99, hi: 101 } }), true, "", T); D.stepShadow(s, px, T, true); assert.equal(s.state, "waiting"); D.stepShadow(s, px, T); assert.equal(s.state, "open");
});
test("mean and its range: nothing from nothing, the same answer twice, wide for few trades", () => {
  assert.equal(D.meanRange([]), null); const l = [-1, -1, 2, -1, 1], m = D.meanRange(l); near(m.mean, 0); assert.ok(m.lo < -0.7 && m.hi > 0.7); assert.deepEqual(D.meanRange(l), m);
});
test("books [21, 22]: the account equals the start plus every trade's result, and a followed copy earns the same R", () => {
  const d = D.newDesk(), p = plan({ pot: "day" }), s = D.newShadow(p, true, "", T); D.open(d, p, px, T); D.stepShadow(s, px, T);
  D.open(d, plan({ coin: "ETH", side: "short", stop: 105, target: 85 }), px, T); D.open(d, plan({ ...turbo }), px, T);
  const books = (at) => near(D.equity(d, at), 1000 + d.trades.reduce((a, x) => a + x.net, 0) + Object.values(d.pos).reduce((a, x) => a + D.openPnl(x, at[x.coin]) - x.fee + x.funding, 0), 1e-9);
  books(px); for (const x of [d, s.desk]) D.fund(x, "BTC", [{ time: T + H, rate: 0.0002 }], 100); D.fund(d, "ETH", [{ time: T + H, rate: 0.0002 }], 100); books({ ...px, BTC: 100.5, ETH: 97 });
  const end = { ...px, BTC: 94, ETH: 97 }; D.watch(d, end, T + 2 * H); D.stepShadow(s, end, T + 2 * H); books(end); assert.equal(d.trades.length, 2);
  near(s.r, d.trades.find((x) => x.pot === "day").r, 1e-9); near(d.trades[0].net, d.trades[0].side * (d.trades[0].price - 100) * d.trades[0].risk / (d.trades[0].firstStop === 95 ? 5.13 : 1.13) - d.trades[0].costs + d.trades[0].funding, 1e-9);
});
