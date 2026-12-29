// Live paper desk: prices every 5 s, candles every hour, headlines every minute, the agent team at least three times a day. Never sends an order anywhere.
// Run: node trader/bot.mjs   (BOT_DATA and BOT_PORT override the defaults for a test run)
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import * as C from "./calendar.mjs";
import * as D from "./desk.mjs";
import { atrs, chance, link, read } from "./chart.mjs";
import { oddsView, readOdds } from "./odds.mjs";
import { best, crowded, fromSectors, liquid, sectorsOf } from "./sectors.mjs";
import { call, retry, TEAM } from "./agents.mjs";
import { FEEDS, HOT, openStream, readFeeds } from "./feeds.mjs";
import { accept, batch, texts } from "./translate.mjs";

const HOUR = D.HOUR, COINS = Object.keys(D.COINS), MAX_JOLTS = 2 /* meetings a day for a price move alone */, JOLT = 0.01 /* and it must be at least this big */, DROPS = { BTC: 0.03, "xyz:SP500": 0.015 } /* a fall this big within six hours makes Fable look for the reason; 4% in a market we hold a long in */, MAX_DROPS = 4 /* per UTC day */, MAX_FAST = 6 /* critical news per UTC day that goes straight to Fable */, MAX_SPREAD = 0.0015, NEWS_WAITS = [2e4, 6e4]; // a failed news scan is tried again after 20 and 60 seconds
/** The big picture. SP500 and GOLD are also traded, the others are only watched. */
const WIDE = { "xyz:SP500": "S&P 500", "xyz:XYZ100": "Nasdaq 100", "xyz:TLT": "Long US bonds", "xyz:JP225": "Japan 225", "xyz:KR200": "Korea 200", "xyz:GOLD": "Gold", "xyz:CL": "Oil" };
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const DIR = process.env.BOT_DATA ?? at("../data/bot/v4"), PORT = Number(process.env.BOT_PORT ?? 4477);
mkdirSync(DIR, { recursive: true });
const FILE = `${DIR}/state.json`;

// A damaged state file stops the start on purpose: never overwrite the record.
const S = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {
  version: "v4", started: Date.now(), lastTick: 0, lastHour: 0, px: {}, desk: D.newDesk(), hold: null, found: [], chat: [], news: null, chart: null, slot: 0, lastRun: 0, lastAsked: 0, tries: 0, alarm: null,
  usage: { day: "", runs: 0, calls: 0, usd: 0 }, lessons: [], refusals: [], curve: [], events: [],
};
for (const [k, p] of Object.entries(S.desk?.plans ?? {})) if (p.pot === "long" && !p.room) delete S.desk.plans[k]; // made before long-term stops had to be wide
S.extra ??= []; S.alerts ??= []; S.urgent ??= []; S.looked ??= {}; // urgent: headlines that wait for the scout's check, or for Fable after it
 if (typeof S.alarm === "string") S.alarm = null;
S.found = S.found.filter((e) => !C.isHoliday(e));
if (S.lastCoach) { for (const x of S.desk.trades) if (x.closed <= S.lastCoach) x.review ??= S.chat.find((c) => c.from === "coach" && c.t > x.closed)?.text ?? ""; delete S.lastCoach; } // older records: reviewed in a meeting
S.results ??= {}; // results dates of stocks outside the 11
S.universe ??= {}; S.guests ??= []; // markets outside the 11: all of them, and those picked for the last decision
S.shadows ??= []; // every plan the skeptic judged, followed on paper to its end
const desks = () => [S.desk, ...S.shadows.filter((s) => s.desk).map((s) => s.desk)];
const inUse = (list) => [...new Set(list.flatMap((d) => [...Object.values(d.pos), ...Object.values(d.plans)]).map((p) => p.coin))].filter((c) => !D.COINS[c]);
const extras = () => [...new Set([...S.guests, ...inUse(desks())])]; // the stocks outside the 11 that need prices and candles now
const known = () => ({ ...S.universe, ...S.px }); // names an agent may use, also of a held coin that fell off the list
const SCAN = {}; // market outside the 11 -> its last chart scan
const lost = {}; // held stock outside the 11 -> since when it has no price
const FEES = {}; // market -> taker fee of the exchange, renewed every hour; without one the old flat cost counts
const WIDE_PX = {}, WIDE_BARS = {}; // filled when they load, trading never waits for them
const BARS = {}, suspect = {}, calendar = () => [...C.EVENTS, ...S.found, ...Object.values(S.results)].sort((a, b) => a.t - b.t);
let status = "starting", running = false, nextTry = 0, nextHourTry = 0, lastError = "";
const FINDINGS = JSON.parse(readFileSync(at("../research/findings.json"), "utf8")), RESEARCH = `${DIR}/research.json`;
let lab = existsSync(RESEARCH) ? JSON.parse(readFileSync(RESEARCH, "utf8")) : null, nextResearch = 0;
const busy = {}; // role -> start time, for the page
const round = (x, n = 2) => Math.round(x * 10 ** n) / 10 ** n, pct = (x) => round(x * 100), short = (c) => c.replace("xyz:", "");

function save() {
  try { writeFileSync(`${FILE}.tmp`, JSON.stringify(S)); renameSync(`${FILE}.tmp`, FILE); } catch (e) { console.error("save failed, next tick retries:", e.message); }
}
function log(...events) {
  for (const e of events.filter(Boolean)) {
    const row = { t: Date.now(), ...e };
    appendFileSync(`${DIR}/journal.jsonl`, JSON.stringify(row) + "\n");
    if (!["hour", "agent", "followed plan"].includes(e.type)) S.events = [row, ...S.events].slice(0, 80);
    console.log(new Date(row.t).toISOString(), JSON.stringify(e).slice(0, 300));
  }
}
/** A line in the team room. Agent lines hold the agent's own words, code lines say what the code did. */
const say = (from, to, text, data = null) => { S.chat = [...S.chat, { t: Date.now(), from, to, text, data }].slice(-120); };

async function api(body) {
  const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Hyperliquid ${body.type} ${r.status}`);
  return r.json();
}
const candles = async (coin, interval, from, now) => D.closedBars(await api({ type: "candleSnapshot", req: { coin, interval, startTime: from, endTime: now } }), now);
const recent = {}; // coin|frame -> candles newer than the closed ones, for the page only: agents and rules never see an unfinished candle
async function newest(coin, tf, after) {
  const k = `${coin}|${tf}`, now = Date.now();
  if (!(now - recent[k]?.t < 8000)) recent[k] = { t: now, bars: await api({ type: "candleSnapshot", req: { coin, interval: tf, startTime: after + 1, endTime: now } }).then((l) => l.map((c) => [c.t, +c.o, +c.h, +c.l, +c.c]), () => recent[k]?.bars ?? []) };
  return recent[k].bars.filter((r) => r[0] > after);
}
const kept = {}; // coin|frame -> closed candles: each hour only the new ones are asked for, which keeps us far under the exchange's request limit
async function history(coin, tf, span, now) {
  const k = `${coin}|${tf}`, step = tf === "1d" ? 24 * HOUR : HOUR, had = kept[k] ?? [], last = had.at(-1)?.[0];
  if (last >= now - 2 * step) return had; // the newest closed candle is already here
  const got = await candles(coin, tf, last ?? now - span, now);
  return (kept[k] = [...had.filter((r) => r[0] >= now - span && !(r[0] >= got[0]?.[0])), ...got]);
}
/** Complete 4 h candles from hourly ones. */
function fourHours(b) {
  const by = new Map();
  for (const r of b) { const k = Math.floor(r[0] / (4 * HOUR)) * 4 * HOUR; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return [...by].filter(([, l]) => l.length === 4).map(([t, l]) => [t, l[0][1], Math.max(...l.map((r) => r[2])), Math.min(...l.map((r) => r[3])), l[3][4]]);
}

/** Fresh mids. A jump over 10% must show up in two polls before it counts. */
async function prices() {
  const got = await Promise.allSettled([api({ type: "allMids" }), api({ type: "allMids", dex: "xyz" })]);
  const all = Object.assign({}, ...got.map((g) => (g.status === "fulfilled" ? g.value : {}))), fresh = {};
  for (const c in WIDE) if (Number(all[c]) > 0) WIDE_PX[c] = Number(all[c]);
  for (const c of [...COINS, ...extras()]) {
    const v = Number(all[c]), old = S.px[c];
    if (!(v > 0)) continue;
    const far = (a, b) => Math.abs(a / b - 1) > 0.1;
    if (old && far(v, old) && !(suspect[c] && !far(v, suspect[c]))) { suspect[c] = v; continue; }
    delete suspect[c]; fresh[c] = v;
  }
  return fresh;
}
async function funding(coin) {
  const from = desks().flatMap((d) => Object.values(d.pos)).filter((p) => p.coin === coin).map((p) => p.fundedTo);
  if (!from.length) return [];
  return (await api({ type: "fundingHistory", coin, startTime: Math.min(...from) + 1 })).map((f) => ({ time: f.time, rate: Number(f.fundingRate) }));
}
/** All markets outside the 11: stocks, funds, indexes, commodities, currencies and busy crypto coins. On a failure the last list stays. */
async function loadUniverse() {
  try {
    const [x, coins, about] = await Promise.all([api({ type: "metaAndAssetCtxs", dex: "xyz" }), api({ type: "metaAndAssetCtxs" }), api({ type: "perpConciseAnnotations" })]), all = { ...D.otherStocks(...x, about), ...D.otherStocks(...coins, about) };
    if (Object.keys(all).length) S.universe = all;
    for (const u of [...x[0].universe, ...coins[0].universe]) FEES[u.name] = D.feeRate(u);
  } catch (e) { console.error("stock list:", e.message); }
}
/** Candles of one stock outside the 11. False when there is too little history or it is stale. */
async function loadExtra(c) {
  const now = Date.now(), [h, d] = await Promise.all([history(c, "1h", 1500 * HOUR, now), history(c, "1d", 400 * 24 * HOUR, now)]);
  if (h.length < 48 || now - h.at(-1)[0] > 4 * HOUR) { delete BARS[c]; return false; }
  BARS[c] = { "1h": h, "4h": fourHours(h), "1d": d }; return true;
}
let scanning = false, nextScan = Date.now() + 2 * 6e4;
/** Reads the hourly candles of one market outside the 11 every five seconds, so all of them once in about 15 minutes, and notes a fresh setup. One at a time keeps us under the exchange's request limit. */
async function scanNext(now) {
  if (scanning || running || now < nextScan || now % HOUR < 2 * 6e4) return;
  for (const c in SCAN) if (!S.universe[c]) delete SCAN[c];
  const hour = Math.floor(now / HOUR), c = Object.keys(S.universe).filter((x) => liquid(S.universe[x]) && SCAN[x]?.hour !== hour).sort((a, b) => (SCAN[a]?.t ?? 0) - (SCAN[b]?.t ?? 0))[0]; if (!c) return;
  scanning = true;
  try { const h = await history(c, "1h", 1500 * HOUR, now); SCAN[c] = { coin: c, t: now, hour, found: D.isCurrent(h, now) ? chance(h, fourHours(h)) : null }; }
  catch (e) { SCAN[c] = { coin: c, t: now, hour, found: null }; nextScan = now + 6e4; console.error("chart scan:", e.message); } finally { scanning = false; }
}
/** After downtime or sleep: find stops and targets that were passed while nobody watched. Waiting plans are never filled backwards. */
async function catchUp(now) {
  const from = S.lastTick, long = now - from > 3 * 24 * HOUR, held = [...COINS, ...extras()].filter((c) => desks().some((d) => Object.values(d.pos).some((p) => p.coin === c)));
  const seen = await Promise.all(held.map(async (c) => {
    const got = Promise.all([api({ type: "candleSnapshot", req: { coin: c, interval: long ? "1h" : "1m", startTime: from, endTime: now } }), funding(c)]);
    const [bars, rates] = await (D.COINS[c] ? got : got.catch(() => [[], []])); // a stock that left the exchange must not stop the desk
    return [c, bars.map((k) => [k.t, +k.o, +k.h, +k.l, +k.c]).filter((r) => r[0] >= from), rates];
  }));
  log({ type: "gap", minutes: Math.round((now - from) / 6e4) });
  for (const [c, bars, rates] of seen) {
    for (const d of desks()) D.fund(d, c, D.atHour(rates, bars), S.px[c]);
    const shut = (t) => marketShut(t, c);
    for (const s of S.shadows) if (s.state === "open" && s.coin === c) { const e = D.missed(s.desk, D.key(s.pot, c), bars, S.px[c], now, shut); if (e) { D.endShadow(s, e, now); followed(s); } }
    for (const [k, p] of Object.entries(S.desk.pos)) if (p.coin === c) closed(D.missed(S.desk, k, bars, S.px[c], now, shut));
  }
}
const followed = (s) => log({ type: "followed plan", id: s.id, rules: s.rules, coin: s.coin, pot: s.pot, side: s.side, accepted: s.accepted, state: s.state, r: s.r, why: s.exit });
function closed(e) {
  if (!e) return; log(e);
  if (e.type === "close") say("code", "all", `Closed ${short(e.coin)} ${e.side > 0 ? "long" : "short"} (${D.POTS[e.pot].label}) at ${e.price}: ${e.net < 0 ? "-" : "+"}$${Math.abs(e.net).toFixed(2)}, ${round(e.r, 1)} R. Reason: ${e.why}.`);
  else say("code", "all", e.what);
}

async function hourStep(now) {
  const late = now % HOUR > 10 * 6e4;
  const data = await Promise.all(COINS.map(async (c) => { const [h, d, rates] = await Promise.all([history(c, "1h", 1500 * HOUR, now), history(c, "1d", 400 * 24 * HOUR, now), funding(c)]); return { c, h, d, rates, ok: D.isCurrent(h, now) }; }));
  if (data.some((x) => !x.ok) && !late) return;
  for (const { c, h, d, rates, ok } of data) {
    for (const d of desks()) D.fund(d, c, D.atHour(rates, h), S.px[c]);
    if (!ok) { delete BARS[c]; log({ type: "no data", coin: c, what: "last hourly candle is missing: no new trades" }); continue; }
    BARS[c] = { "1h": h, "4h": fourHours(h), "1d": d };
    const move = h.at(-1)[4] / h.at(-2)[4] - 1, normal = normalHour(h.slice(0, -1));
    if (S.lastHour && Math.abs(move) > Math.max(JOLT, 2.5 * normal)) jolt(`${short(c)} moved ${pct(move)}% in one hour, ${round(Math.abs(move) / normal, 1)} times its normal range`, now);
  }
  await Promise.allSettled([loadUniverse(), ...extras().map(async (c) => { const rates = await funding(c); await loadExtra(c).catch(() => false); for (const d of desks()) D.fund(d, c, D.atHour(rates, BARS[c]?.["1h"]), S.px[c]); })]);
  await Promise.allSettled(Object.keys(WIDE).map(async (c) => {
    const h = BARS[c]?.["1h"] ?? await history(c, "1h", 1500 * HOUR, now); if (D.isCurrent(h, now)) WIDE_BARS[c] = h; else delete WIDE_BARS[c];
  }));
  S.lastHour = Math.floor(now / HOUR);
  log({ type: "hour", px: { ...S.px }, equity: D.equity(S.desk, S.px), hold: holdEquity(), pots: Object.fromEntries(Object.keys(D.POTS).map((k) => [k, D.potEquity(S.desk, k, S.px)])) });
}
/** The yardstick: $1,000 split over the markets of day one (the first five) and never touched. Funding is left out. */
const holdEquity = () => (S.hold ? Object.entries(S.hold).reduce((s, [c, n]) => s + n * S.px[c], 0) : D.START);

/** Market data for the head trader and the skeptic. */
async function snapshot(now) {
  const ctx = await contexts();
  return Promise.all(COINS.map((c) => { if (!BARS[c] || !D.isCurrent(BARS[c]["1h"], now)) throw new Error(`stale candles for ${c}`); return marketRow(c, ctx); }));
}
async function contexts() {
  const ctx = {};
  for (const [meta, rows] of await Promise.all([api({ type: "metaAndAssetCtxs" }), api({ type: "metaAndAssetCtxs", dex: "xyz" })])) meta.universe.forEach((u, i) => (ctx[u.name] = rows[i]));
  return ctx;
}
async function marketRow(c, ctx) {
  const bars = BARS[c]["1h"], book = await api({ type: "l2Book", coin: c });
  const px = S.px[c], ago = (h) => (bars.length > h ? pct(px / bars.at(-h)[4] - 1) : null), depth = (side) => book.levels[side].filter((l) => Math.abs(l.px / px - 1) < 0.002).reduce((s, l) => s + l.px * l.sz, 0), bid = depth(0), ask = depth(1);
  return { coin: c, price: px, changePct: { h1: ago(1), h4: ago(4), h24: ago(24), d3: ago(72), d7: ago(168), d28: ago(672) }, fundingPctPerDay: round(ctx[c].funding * 2400, 4), openInterestUsd: Math.round(ctx[c].openInterest * px), volume24hUsd: Math.round(ctx[c].dayNtlVlm), bookBidShareNearPrice: round(bid / (bid + ask || 1)), spreadPct: round((book.levels[1][0]?.px / book.levels[0][0]?.px - 1) * 100, 3), roundTripCostPct: round(200 * (FEES[c] ? FEES[c] + D.SLIP : D.cost(c)), 3), last24hCloses: bars.slice(-24).map((r) => r[4]) };
}
/** The markets outside the 11 that matter in this decision, with prices, levels and their link to the S&P 500. One that fails is left out. They come from the scout, from the sectors in the news, and in a team meeting from the chart scan. */
async function otherMarkets(raw, sectors, scans = []) {
  const before = S.guests, named = D.nominated(raw, S.universe), near = fromSectors(sectors, S.universe, named, 6); S.guests = [...new Set([...named, ...near, ...scans.map((s) => s.coin)])];
  const ctx = await contexts().catch((e) => { S.guests = before; throw e; });
  const rows = await Promise.allSettled(extras().map(async (c) => {
    if (!(S.px[c] > 0)) S.px[c] = Number(ctx[c]?.midPx);
    if (!(S.px[c] > 0) || !(await loadExtra(c))) throw new Error("no price or too little history");
    const scan = scans.find((s) => s.coin === c)?.found, from = [named.includes(c) && "news scout", near.includes(c) && "sector in the news", scan && "chart scan"].filter(Boolean);
    return { name: S.universe[c]?.name ?? short(c), kind: S.universe[c]?.kind ?? "not known", sectors: sectorsOf(c), pickedBy: from.length ? from : ["already held or followed"], ...(scan && { chartScan: scanView(scan) }), maxLeverage: S.universe[c]?.maxLev ?? null, nextResults: S.results[c] ? new Date(S.results[c].t).toISOString() : "not known", ...await marketRow(c, ctx) };
  }));
  const good = rows.filter((r) => r.status === "fulfilled").map((r) => r.value), names = good.map((r) => r.coin);
  const bad = extras().filter((c) => !names.includes(c)); if (bad.length) say("code", "head", `No usable data for ${bad.map(short).join(", ")}, so no trade there.`);
  S.guests = S.guests.filter((c) => names.includes(c));
  const levels = measured(3, names), link = wider().linkToSP500;
  return good.map((r, i) => ({ ...r, linkToSP500: link[r.coin] ?? null, measuredLevels: levels[i] }));
}
const scanView = ({ side, score, ...s }) => ({ side: side > 0 ? "long" : "short", ...s });
/** The big picture: index, bonds, gold and oil, and how much of each of our markets is only the S&P 500. */
function wider() {
  const change = (bars, px) => Object.fromEntries([["h1", 1], ["h4", 4], ["h24", 24], ["d7", 168], ["d28", 672]].map(([k, h]) => [k, bars?.length > h ? pct(px / bars.at(-h)[4] - 1) : null]));
  const markets = Object.entries(WIDE).filter(([c]) => WIDE_PX[c]).map(([c, name]) => ({ market: name, price: WIDE_PX[c], changePct: change(WIDE_BARS[c], WIDE_PX[c]) })), sp = WIDE_BARS["xyz:SP500"];
  if (!sp) return { markets, linkToSP500: "not known right now" };
  const day = markets.find((m) => m.market === "S&P 500").changePct.h24, links = Object.fromEntries([...COINS, ...extras()].filter((c) => BARS[c] && S.px[c]).map((c) => { const l = link(BARS[c]["1h"], sp), own = change(BARS[c]["1h"], S.px[c]).h24; return [c, l && { correlation: round(l.correlation), usualMovePer1Pct: round(l.beta), change24hPct: own, ofWhichSP500Pct: round(l.beta * day), ownMovePct: round(own - l.beta * day) }]; }));
  const open = Object.values(S.desk.pos).filter((p) => links[p.coin]);
  return { markets, linkToSP500: links, ourOpenTradesInSP500Dollars: round(open.reduce((s, p) => s + p.side * p.qty * S.px[p.coin] * links[p.coin].usualMovePer1Pct, 0)) };
}
const measured = (n, list = COINS) => list.map((c) => ({ coin: c, ...Object.fromEntries(["1h", "4h", "1d"].map((tf) => { const b = BARS[c][tf]; if (b.length < 30) return [tf, "history too short"]; const r = read(b); return [tf, n ? { atr: r.atr, supports: r.supports.slice(0, n), resistances: r.resistances.slice(0, n), patterns: r.patterns } : { ...r, last10Closes: b.slice(-10).map((x) => x[4]) }]; })) }));
function calendarView(now) {
  const show = (e) => ({ name: e.name, utc: new Date(e.t).toISOString(), hoursFromNow: round((e.t - now) / HOUR, 1), markets: e.coins });
  return { justOut: calendar().filter((e) => e.t <= now && now - e.t < 24 * HOUR).map(show), next28Days: C.upcoming(calendar(), now).map(show), noDateYet: C.UNDATED };
}
/** Stocks follow the stock market. Indexes, metals, energy and currencies follow their futures. Crypto never closes. */
const closure = (t, c) => (c.includes(":") ? C.longClosure(t, !["xyz:SP500", "xyz:GOLD"].includes(c) && !["index", "commodity", "currency"].includes(S.universe[c]?.kind)) : null);
const marketShut = (t, c) => closure(t, c)?.from <= t;
/** Can the real market of this plan close for long while the trade is open? */
const closesDuring = (p, t) => closure(t, p.coin)?.from < Math.min(p.exitBy ?? Infinity, t + (D.POTS[p.pot].maxHours ?? Infinity) * HOUR);
/** Is the gap between the best bid and ask too wide to trade now? */
const wideSpread = async (coin) => { const { levels } = await api({ type: "l2Book", coin }), bid = +levels[0][0]?.px, ask = +levels[1][0]?.px; return !(ask / bid - 1 <= MAX_SPREAD); };
/** The normal daily move per market as a share of its price, from closed daily candles. */
const dayAtrs = () => Object.fromEntries([...COINS, ...extras()].filter((c) => BARS[c]?.["1d"]?.length >= 15).map((c) => { const b = BARS[c]["1d"]; return [c, atrs(b).at(-1) / b.at(-1)[4]]; }));
const planView = (p) => ({ coin: p.coin, pot: p.pot, side: p.side > 0 ? "long" : "short", entry: p.entry, stop: p.stop, target: p.target, strength: p.strong ? "strong" : "normal", ...(p.doubt && { halfSizeBecause: p.doubt }), leverage: p.leverage, setup: p.setup, exitBy: p.exitBy ? new Date(p.exitBy).toISOString() : null, thesis: p.thesis, wrongIf: p.wrongIf, waitsUntil: new Date(p.expires).toISOString() });
function deskView(now) {
  const d = S.desk, px = S.px;
  const g = S.goal, eq = D.equity(d, px);
  return { ...(g && { weeklyGoal: { mustMakeUsd: g.need, madeSoFarUsd: round(eq - g.start), missingUsd: round(g.need - (eq - g.start)), daysLeft: round((g.until - now) / (24 * HOUR), 1), endsUtc: new Date(g.until).toISOString(), pastWeeks: g.weeks.slice(-4).map((w) => ({ madeUsd: round(w.made), met: w.met })) } }), equity: round(eq), start: D.START, holdInstead: round(holdEquity()), pots: Object.keys(D.POTS).map((k) => ({ pot: k, equity: round(D.potEquity(d, k, px)), start: D.POTS[k].start, newTradesAllowed: D.canOpen(d, k) })),
    positions: Object.values(d.pos).map((p) => ({ coin: p.coin, pot: p.pot, side: p.side > 0 ? "long" : "short", entry: p.entry, stop: p.stop, ...(D.stopNow(p, marketShut(now, p.coin)) !== p.stop && { stopUntilStocksOpen: round(D.stopNow(p, true), 4) }), target: p.target, liquidation: p.liq, leverage: p.leverage, sizeUsd: Math.round(p.qty * px[p.coin]), pnlUsd: round(D.openPnl(p, px[p.coin])), pnlR: round((p.side * p.qty * (px[p.coin] - p.entry)) / p.risk), hoursHeld: Math.round((now - p.opened) / HOUR), exitBy: p.exitBy ? new Date(p.exitBy).toISOString() : null, thesis: p.thesis, wrongIf: p.wrongIf })),
    waitingPlans: Object.values(d.plans).map(planView), recentRefusals: S.refusals,
    resultsPerSetup: Object.fromEntries(Object.entries(d.setups).map(([k, s]) => [k, { trades: s.n, wins: s.wins, averageR: round(s.r / s.n), netUsd: round(s.net) }])),
    closedTrades: d.trades.slice(-10).map(tradeView), worstLosses: D.worstLosses(d.trades, 6).map(tradeView), lessons: S.lessons.map((l) => l.text) };
}
const tradeView = (x) => ({ coin: x.coin, pot: x.pot, side: x.side > 0 ? "long" : "short", setup: x.setup, entry: x.entry, exit: x.price, netUsd: round(x.net), r: round(x.r), worstR: round(x.worstR), bestR: round(x.bestR), costsUsd: round(x.costs), fundingUsd: round(x.funding), leverage: x.leverage, hours: round((x.closed - x.opened) / HOUR, 1), exitReason: x.why, thesis: x.thesis, wrongIf: x.wrongIf, review: x.review ?? "not reviewed yet" });

async function agent(role, data) {
  const seat = TEAM[role].seat ?? role; busy[seat] = Date.now();
  try {
    const r = await call(role, data);
    S.usage.calls++; S.usage.usd += r.usd;
    log({ type: "agent", role, model: TEAM[role].model, seconds: Math.round(r.ms / 1000), listPriceUsd: round(r.usd, 3), input: data, output: r.out });
    return r.out;
  } catch (e) { log({ type: "agent failed", role, what: e.message }); say("code", "all", `${TEAM[role].name} did not answer: ${e.message.slice(0, 160)}`); throw e; } finally { delete busy[seat]; }
}
let reviewing = null, nextReview = 0;
/** The rule: every closed trade is reviewed on its own, at once. A meeting waits for this, so Fable always knows how the last trade ended and why. */
function reviewTrades() {
  return (reviewing ??= (async () => {
    for (let x; (x = D.unreviewed(S.desk)); ) {
      const now = Date.now(); newDay(now);
      const out = await agent("coach", { trade: tradeView(x), earlierTrades: S.desk.trades.filter((o) => o.review !== undefined).slice(-15).map(tradeView), lessons: S.lessons.map((l) => l.text), resultsPerSetup: deskView(now).resultsPerSetup }), lesson = out.lesson.trim();
      x.review = out.message; log({ type: "review", coin: x.coin, pot: x.pot, what: out.message });
      if (lesson) S.lessons = [...S.lessons, { t: now, text: lesson.slice(0, 400), trades: 1 }].slice(-20);
      say("coach", "all", out.message, lesson ? { lesson } : null);
    }
  })().catch(() => { nextReview = Date.now() + 10 * 6e4; }).finally(() => { reviewing = null; })); // a failed review is tried again after 10 minutes and in the next meeting
}
/** Something the team must look at before its next meeting. */
function raise(why, news = false) { S.alarm = C.joinAlarm(S.alarm, why, news, Date.now()); }
/** A normal hour: the last 14 hours or the last two weeks, whichever moved more. In dead holiday hours alone, a gold move of 0.09% looked sudden and used up the day's meetings. */
const normalHour = (b) => { const a = atrs(b).slice(-336).filter(Number.isFinite); return Math.max(a.at(-1), a.reduce((s, x) => s + x, 0) / a.length) / b.at(-1)[4]; };
/** A price move with no news behind it: worth a meeting only when it is big, and twice a day at most. */
function jolt(why, now) {
  newDay(now); if (S.alarm || now - S.lastRun < HOUR || (S.usage.jolts ?? 0) >= MAX_JOLTS) return;
  S.usage.jolts = (S.usage.jolts ?? 0) + 1; raise(why);
}
const lastPrices = []; // one row a minute, 15 minutes long
/** A sudden move inside the hour, seen within seconds instead of at the next hourly candle. */
function shocks(now) {
  if (now - (lastPrices.at(-1)?.t ?? 0) >= 6e4) { lastPrices.push({ t: now, px: { ...S.px } }); while (now - lastPrices[0].t > 15 * 6e4) lastPrices.shift(); }
  for (const c of [...COINS, ...inUse([S.desk])]) {
    const b = BARS[c]?.["1h"], rows = lastPrices.filter((r) => r.px[c]); if (!b || !rows.length) continue;
    const normal = normalHour(b), from = rows.reduce((m, r) => (Math.abs(S.px[c] / r.px[c] - 1) > Math.abs(S.px[c] / m.px[c] - 1) ? r : m), rows[0]), move = S.px[c] / from.px[c] - 1;
    if (Math.abs(move) > Math.max(JOLT, 2 * normal)) jolt(`${short(c)} moved ${pct(move)}% in ${Math.max(1, Math.round((now - from.t) / 6e4))} minutes, ${round(Math.abs(move) / normal, 1)} times a normal hour`, now);
  }
}
const ODDS = {}; // the last betting odds and their readings of the past hour
const seen = new Map(), feeds = {}; let unread = [], watching = false, lastJudged = 0, readToday = [];
const startStream = () => openStream(seen, feeds, (h) => unread.unshift(h));
/** Live headlines: code collects them, a small model says whether one must wake the team. Runs beside the price loop. */
async function newsWatch(now) {
  if (watching) return; watching = true;
  try {
    const [news, moved] = await Promise.all([readFeeds(seen, feeds, now, inUse([S.desk]).map(short)), readOdds(ODDS, now)]);
    unread = [...moved.map((title) => ({ t: now, title, source: "Polymarket" })), ...news, ...unread].slice(0, 150);
    if (!unread.length || now - lastJudged < (unread.some((h) => now - h.t < 10 * 6e4 && HOT.test(h.title)) ? 15e3 : 2 * 6e4)) return;
    const batch = unread; unread = []; lastJudged = now;
    readToday = [...readToday.filter((r) => now - r[0] < HOUR), [now, batch.length]];
    let r; try { r = await call("watch", { utc: new Date(now).toISOString(), ourOtherStocks: inUse([S.desk]).map((c) => S.universe[c]?.name ?? short(c)), alreadyKnown: [...S.alerts.slice(-6).map((a) => a.title), ...(S.news?.out.items.map((i) => i.headline) ?? [])], headlines: batch.map((h, n) => `${n + 1}. [${h.source}, ${Math.max(0, Math.round((now - h.t) / 6e4))} min ago] ${h.title}`) }); }
    catch (e) { unread = [...batch, ...unread].slice(0, 150); console.error("news watch:", e.message); return; }
    if (S.usage.day === new Date(now).toISOString().slice(0, 10)) { S.usage.watch = (S.usage.watch ?? 0) + 1; S.usage.usd += r.usd; }
    const h = r.out.urgent && batch[r.out.headline - 1]; if (!h) return;
    S.alerts = [...S.alerts, { t: Date.now(), title: h.title, source: h.source, why: r.out.why }].slice(-30);
    log({ type: "alert", what: `${h.title} (${h.source})`, why: r.out.why, published: h.t });
    say("code", "all", `Breaking news: ${h.title} (${h.source}). ${r.out.why} The news scout checks it now. No waiting plan opens before it is judged.`);
    const why = `breaking news: ${h.title} (${h.source})`; raise(why, true);
    S.urgent = [...S.urgent, { t: S.alarm.t, why, title: h.title, source: h.source, published: h.t, watchSaid: r.out.why }];
  } finally { watching = false; }
}
/** How far markets moved since a headline came out, from one-minute candles. A market without data is left out. */
async function sinceNews(list, published) {
  const rows = await Promise.allSettled(list.map(async (c) => {
    const b = (await api({ type: "candleSnapshot", req: { coin: c, interval: "1m", startTime: published - 10 * 6e4, endTime: Date.now() } })), at = +(b.filter((x) => x.t <= published).at(-1) ?? b[0]).o, px = +b.at(-1).c;
    return [c, { priceAtNews: at, priceNow: px, movedPct: pct(px / at - 1) }];
  }));
  return Object.fromEntries(rows.filter((r) => r.status === "fulfilled").map((r) => r.value));
}
let checking = false;
/** The scout judges one urgent headline: critical goes straight to Fable, medium to the next meeting, noise nowhere. */
async function checkNews() {
  const u = S.urgent.find((x) => !x.check); if (checking || !u) return; checking = true;
  const leave = () => { S.urgent = S.urgent.filter((x) => x !== u); };
  try {
    const moved = await sinceNews(COINS, u.published);
    const out = await retry(() => agent("flash", { utc: new Date().toISOString(), headline: u.title, source: u.source, publishedUtc: new Date(u.published).toISOString(), watchSaid: u.watchSaid, bettingOdds: oddsView(ODDS, Date.now()), earlierAlerts: S.alerts.slice(-6, -1).map((a) => a.title), markets: COINS.map((c) => ({ coin: c, price: S.px[c], movedSinceNewsPct: moved[c]?.movedPct ?? "not known" })), otherStocks: Object.entries(S.universe).map(([c, x]) => `${short(c)} (${x.name}; ${x.kind}; ${x.about}) ${x.change24hPct}% in 24h`) }), [3000]);
    if (!S.urgent.includes(u)) return; // a team meeting took it meanwhile
    const way = C.newsRoute(out);
    say("news", "head", out.message, { flash: { value: out.value, status: out.status, source: out.source, hits: out.hits } });
    if (way === "fast" && S.news && S.chart && !S.desk.halted && fastUsed() < MAX_FAST) { u.check = out; return; }
    leave();
    if (way === "drop") { S.alarm = C.leaveAlarm(S.alarm, u.why); say("code", "all", "The scout found no value in that headline. No meeting for it."); }
    else say("code", "all", way === "fast" ? "Critical, but no fast call is possible now. The team takes it at its next meeting." : "Not critical. The team takes it at its next meeting.");
  } catch { leave(); say("code", "all", "The quick check failed. The team takes the headline at its next meeting."); } finally { checking = false; }
}
let looking = false;
/** The owner's rule: after a big fall Fable looks for the reason itself, at once and without a meeting. A real cause wakes the team, and a critical one leads to a trade decision at once. */
async function whyDown(now) {
  if (looking || running || S.desk.halted || (S.usage.day === new Date(now).toISOString().slice(0, 10) && (S.usage.drops ?? 0) >= MAX_DROPS)) return;
  const held = Object.values(S.desk.pos).filter((p) => p.side > 0).map((p) => p.coin);
  const c = [...new Set([...Object.keys(DROPS), ...held])].find((x) => BARS[x] && S.px[x] && C.bigDrop(BARS[x]["1h"], S.px[x], now, DROPS[x] ?? 0.04, S.looked[x])); if (!c) return;
  looking = true; const d = C.bigDrop(BARS[c]["1h"], S.px[c], now, DROPS[c] ?? 0.04, S.looked[c]), what = `${short(c)} fell ${round(d.fall * 100, 1)}% in ${Math.max(1, Math.round((now - d.since) / HOUR))} h`;
  newDay(now); S.usage.drops = (S.usage.drops ?? 0) + 1; S.looked[c] = { t: now, px: S.px[c] };
  say("code", "head", `${what}. Fable looks for the reason now, without a meeting.`);
  try {
    const [moved, raw] = await Promise.all([sinceNews([...new Set([...COINS, ...inUse([S.desk])])], d.since), api({ type: "candleSnapshot", req: { coin: c, interval: "1h", startTime: now - 14 * HOUR, endTime: now } })]), desk = deskView(now);
    const out = await agent("why", { utc: new Date(now).toISOString(), market: c, fall: what, fallBeganUtc: new Date(d.since).toISOString(), highest: d.from, priceNow: S.px[c], hours: raw.map((b) => ({ utc: new Date(b.t).toISOString().slice(0, 16), open: +b.o, high: +b.h, low: +b.l, close: +b.c, volume: +b.v })), moved, widerMarket: wider(), alarmsLast24h: S.alerts.filter((a) => now - a.t < 24 * HOUR), lastNewsReport: S.news && { hoursOld: round((now - S.news.t) / HOUR, 1), ...S.news.out }, calendar: calendarView(now), openTrades: desk.positions, waitingPlans: Object.values(S.desk.plans).map(planView) });
    const t = Date.now(), title = `${what}: ${out.cause}`;
    say("head", "all", out.message, { drop: { coin: c, status: out.status, value: out.value, source: out.source, hits: out.hits } });
    S.alerts = [...S.alerts, { t, title, source: `Fable's own research, ${out.status === "false" ? "no cause found" : `${out.status}. ${out.source}`}`, why: out.message }].slice(-30); // the next meeting and the skeptic read it here
    log({ type: "alert", drop: true, what: title, why: out.message });
    if (C.newsRoute(out) === "drop" || out.status === "rumour") return; // nothing real behind the fall
    raise(title, true); // wakes the team as soon as the hour rule allows, unless Fable decides first in a fast call
    if (C.newsRoute(out) === "fast" && S.news && S.chart && fastUsed() < MAX_FAST) S.urgent = [...S.urgent, { t: S.alarm.t, why: title, title, source: out.source, published: d.since, watchSaid: out.cause, check: out }];
  } catch { S.looked[c].t = now - 11.5 * HOUR; say("code", "all", "Fable's search for the reason failed. It is tried again in half an hour if the price is still that low."); } finally { looking = false; }
}
const fastUsed = () => (S.usage.day === new Date().toISOString().slice(0, 10) ? S.usage.fast ?? 0 : 0);
function newDay(now) { const day = new Date(now).toISOString().slice(0, 10); if (S.usage.day !== day) S.usage = { day, runs: 0, calls: 0, usd: 0 }; }
/** Critical news: Fable decides at once, without a team meeting. It is not a meeting, so the hour rule does not count here. */
async function fastCall(u) {
  running = true;
  const now = Date.now(); newDay(now); S.usage.fast = (S.usage.fast ?? 0) + 1; say("code", "head", `Critical news goes straight to Fable: ${u.title}.`);
  try {
    const markets = await snapshot(now), others = await otherMarkets(u.check.hits, u.check.sectors), hits = u.check.hits.map((h) => D.fullName(h.coin, known())).filter((c) => S.px[c]);
    const fast = { headline: u.title, source: u.source, publishedUtc: new Date(u.published).toISOString(), scoutCheck: u.check, movedSinceNews: await sinceNews([...new Set(["xyz:SP500", ...hits, ...others.map((o) => o.coin), ...inUse([S.desk]), ...COINS])], u.published) };
    await decide(now, { fastCall: fast, ...factsFor(S.alarm?.why ?? u.why, now, markets, others) });
    if (S.alarm?.t <= now) S.alarm = null;
    lastPrices.length = 0; log({ type: "fast call", what: u.title, seconds: Math.round((Date.now() - now) / 1000), secondsFromNews: Math.round((Date.now() - u.published) / 1000) });
  } catch (e) { log({ type: "fast call failed", what: e.message }); say("code", "all", "The fast call failed. The team takes the news at its next meeting."); }
  S.urgent = S.urgent.filter((x) => x !== u); running = false;
}
/** Why the team should meet now, or null. */
function due(now) {
  if (S.alarm && now - S.alarm.t > 2 * HOUR) { dropUnchecked(); S.alarm = null; }
  if (running || now < nextTry || S.lastHour !== Math.floor(now / HOUR) /* the new hour's candles come first: meetings at midnight failed without them */ || S.desk.halted || COINS.some((c) => !BARS[c])) return null;
  const e = C.needsDecision(calendar().filter((e) => !e.other || inUse([S.desk]).includes(e.coins[0])), now, S.lastAsked), news = [e && `${e.name} just came out`, S.alarm?.why].filter(Boolean), judging = S.urgent.length > 0 && !e;
  const fixed = slotOf(now); if (fixed.t > S.slot && fixed.t - S.lastRun > 10 * 6e4) return S.lastRun ? [fixed.name, ...news].join(". Also: ") : "first meeting";
  if (C.tooClose(now, S.lastRun)) return null; // what came up waits and joins the next meeting
  if (news.length) return judging ? null : news.join(". Also: "); // the scout or Fable has it right now
  const x = S.extra.find((m) => m.t <= now && now - m.t < HOUR); if (x) return `Fable asked for it: ${x.name}`;
  return null;
}
/** The latest fixed meeting at or before `now`. */
const slotOf = (now) => C.fixedMeetings(now).filter((m) => m.t <= now).at(-1);
/** A meeting is over: note what it covered. An alarm raised after its news scan began stays for the next one. */
function met(now) { S.slot = slotOf(now).t; S.lastRun = now; S.lastAsked = now; S.tries = 0; S.extra = S.extra.filter((m) => m.t > now); S.urgent = S.urgent.filter((u) => u.t > now); if (S.alarm?.t <= now) S.alarm = null; lastPrices.length = 0; } // the next sudden move is measured from here
/** Breaking news that no meeting could judge: the waiting plans were made without it, so they go. */
function dropUnchecked() {
  if (!S.alarm?.news || !Object.keys(S.desk.plans).length) return;
  S.desk.plans = {}; log({ type: "plan dropped", what: "all waiting plans: no meeting could judge the breaking news" }); say("code", "all", "Dropped all waiting plans: no meeting could judge the breaking news.");
}
/** Everything Fable and the skeptic see. */
const factsFor = (why, now, markets, others) => ({ utc: new Date().toISOString(), calledBecause: why, stockHours: C.stockHours(now), futuresClosure: Object.fromEntries(Object.entries(C.longClosure(now, false) ?? {}).map(([k, t]) => [`${k}Utc`, new Date(t).toISOString()])), stockMarketMeetings: C.fixedMeetings(now).filter((m) => m.t > now).slice(0, 3).map((m) => ({ utc: new Date(m.t).toISOString(), what: m.name })), yourExtraMeetings: S.extra.map((m) => ({ utc: new Date(m.t).toISOString(), why: m.name })), breakingNewsLast24h: S.alerts.filter((a) => now - a.t < 24 * HOUR), calendar: calendarView(now), bettingOdds: oddsView(ODDS, now), newsReport: { hoursOld: round((now - S.news.t) / HOUR, 1), ...S.news.out }, chartReport: S.chart.out, measuredLevels: measured(3), longStopMinPct: Object.fromEntries([...new Set([...COINS, ...(others ?? []).map((o) => o.coin)])].map((c) => [c, Math.ceil(D.longRoom(dayAtrs()[c]) * 1000) / 10])), entryReachPct: Object.fromEntries([...new Set([...COINS, ...(others ?? []).map((o) => o.coin)])].filter((c) => dayAtrs()[c]).map((c) => [c, { dayAndTurbo: round(D.reach("day", dayAtrs()[c]) * 100, 2), long: round(D.reach("long", dayAtrs()[c]) * 100, 2) }])), markets, otherMarkets: others, widerMarket: wider(), yourLastBigPicture: S.big && { hoursOld: round((now - S.big.t) / HOUR, 1), ...S.big.out }, research: researchView(), desk: deskView(now) });
/** Fable decides, code checks the limits, the skeptic judges. His no halves the size and stops nothing: after 23 finished plans his no was worth as much as his yes. */
async function decide(now, facts) {
  const d = S.desk;
  const role = facts.fastCall ? "fast" : "head", head = await agent(role, facts).catch((e) => { if (!/empty answer/.test(e.message)) throw e; return agent(role, facts); }), done = Date.now();
  for (const l of [head.plans, head.cancel, head.manage]) for (const x of l) x.coin = D.fullName(x.coin, known());
  S.big = { t: done, out: head.bigPicture }; S.refusals = [];
  const good = [], refuse = (p, by, reason) => S.refusals.push({ coin: p.coin, pot: p.pot, side: p.side, by, reason });
  for (const raw of head.plans.slice(0, 6)) {
    const r = D.checkPlan(raw, S.px, done, Object.fromEntries(extras().filter((c) => BARS[c]).map((c) => [c, S.universe[c]?.maxLev])), dayAtrs(), FEES), taken = d.pos[D.key(raw.pot, raw.coin)];
    if (taken || r.error) { refuse(raw, "code", taken ? "this pot already holds this market" : r.error); continue; }
    const gone = (p, l) => l.some((x) => x.coin === p.coin && x.pot === p.pot), full = crowded(r.plan, [...Object.values(d.pos).filter((p) => !gone(p, head.manage.filter((m) => m.action === "close"))), ...Object.values(d.plans).filter((p) => !gone(p, head.cancel)), ...good]);
    if (full) { refuse(raw, "code", `two other markets in "${full}" already go this way, a third is the same bet`); continue; }
    r.plan.id = `P${(S.planNo = (S.planNo ?? 0) + 1)}`; good.push(r.plan);
  }
  say("head", "all", head.message, { plans: good.map(planView), cancel: head.cancel, manage: head.manage });
  if (!facts.fastCall) S.extra = C.extraMeetings(head.extraMeetings, done);
  if (S.extra.length && !facts.fastCall) say("code", "all", `Extra meetings asked for by Fable: ${S.extra.map((m) => `${new Date(m.t).toISOString().slice(11, 16)} UTC, ${m.name}`).join(". ")}`);
  for (const x of S.refusals) say("code", "head", `Refused ${short(x.coin)} ${x.side} (${D.POTS[x.pot]?.label ?? x.pot}): ${x.reason}.`);
  for (const x of head.cancel) if (d.plans[D.key(x.pot, x.coin)]) { const { id } = d.plans[D.key(x.pot, x.coin)]; delete d.plans[D.key(x.pot, x.coin)]; log({ type: "plan cancelled", id, pot: x.pot, coin: x.coin, what: x.why }); }
  for (const m of head.manage) {
    const k = D.key(m.pot, m.coin), p = d.pos[k]; if (!p) continue;
    if (m.action === "close") closed(D.close(d, k, S.px[m.coin], Date.now(), `Fable closed it: ${m.why.slice(0, 160)}`));
    else if (m.action === "tighten" && D.tighten(p, m.stop, S.px[m.coin])) { log({ type: "stop moved", id: p.id, pot: m.pot, coin: m.coin, what: `stop now ${m.stop}. ${m.why}` }); say("code", "all", `Stop on ${short(m.coin)} moved to ${m.stop}.`); }
  }
  if (good.length) {
    const g = D.shadowScore(S.shadows), v = await agent("skeptic", { plans: good.map((p, n) => { const a = D.alike(d.trades, p); return { n: n + 1, ...planView(p), pastTradesLikeThis: { ...a, averageR: a.averageR === null ? null : round(a.averageR), losses: a.losses.map(tradeView) } }; }), ...facts, bigPicture: head.bigPicture, yourScore: { yes: g.accepted, no: g.rejected }, desk: deskView(Date.now()) }).catch(() => null); // without him the plans go live at half size
    if (!v) say("code", "all", "The Skeptic did not answer. The plans go live at half size.");
    const verdict = good.map((_, i) => v?.verdicts.find((x) => x.n === i + 1));
    if (v) say("skeptic", "head", v.message, { verdicts: good.map((p, i) => ({ coin: p.coin, pot: p.pot, side: p.side > 0 ? "long" : "short", accept: verdict[i]?.accept !== false, half: verdict[i]?.accept !== true, why: verdict[i]?.why ?? "no verdict" })) });
    good.forEach((p, i) => {
      if (verdict[i]?.accept !== true) p.doubt = verdict[i]?.why.slice(0, 300) || "The Skeptic gave no verdict.";
      const same = verdict[i] && S.shadows.filter((s) => D.sameShadow(s, p, verdict[i].accept === true)), k = D.key(p.pot, p.coin), old = d.plans[k];
      for (const s of same || []) if (s.state === "waiting") D.endShadow(s, null, Date.now()); // the new plan takes its place, as on the real desk
      if (same && !same.some((s) => s.desk)) S.shadows = [...S.shadows, D.newShadow(p, verdict[i].accept === true, verdict[i].why, Date.now())].slice(-300);
      d.plans[k] = p; log({ type: "plan", id: p.id, rules: p.rules, ...(old && { replaces: old.id ?? "older plan", was: planView(old) }), priceAtPlan: p.priceAtPlan, basis: p.basis, skeptic: verdict[i] ? verdict[i].accept : "no verdict", ...planView(p) });
    });
  }
}
async function meet(why) {
  running = true;
  const now = Date.now(); newDay(now);
  S.usage.runs++; say("code", "all", `Team called: ${why}.`);
  try {
    await loadUniverse();
    const markets = await snapshot(now), scans = best(SCAN, now, 8);
    say("code", "all", `Chart scan: ${Object.values(SCAN).filter((s) => now - s.t < 1.5 * HOUR).length} other markets read. ${scans.length ? `Best setups: ${scans.map((s) => `${short(s.coin)} ${s.found.side > 0 ? "long" : "short"} (${s.found.setup}, ${s.found.tf})`).join(", ")}.` : "No fresh setup."}`);
    const jobs = [
      retry(() => agent("news", { utc: new Date().toISOString(), calledBecause: why, fablesLastMessage: S.chat.findLast((c) => c.from === "head")?.text ?? null, calendar: calendarView(now), bettingOdds: oddsView(ODDS, now), prices: markets.map(({ coin, price, changePct }) => ({ coin, price, changePct })), widerMarket: wider(), otherStocks: Object.entries(S.universe).map(([c, u]) => `${short(c)} (${u.name}; ${u.kind}; ${u.about}) ${u.price}, ${u.change24hPct}% in 24h, volume $${round(u.volume24hUsd / 1e6, 1)}M, spread ${u.spreadPct ?? "not known"}%`), chartScan: scans.map((s) => ({ coin: s.coin, ...scanView(s.found) })), yourLastReport: S.news?.out.items.map((i) => i.headline) ?? [], yourLastPrecedents: S.news?.out.precedents ?? [] }), NEWS_WAITS).then((out) => {
        S.news = { t: Date.now(), out }; say("news", "head", out.message, { items: out.items, releases: out.releases, fed: out.fed, ripples: out.ripples, precedents: out.precedents, candidates: out.candidates });
        const { found, added } = C.addFound(C.EVENTS, S.found, out.events, now); S.found = found; S.results = C.addResults(S.results, out.candidates, S.universe, now);
        for (const e of added) { log({ type: "event added", what: `${e.name}, ${new Date(e.t).toISOString()}, ${e.coins.join(" ")}, ${e.source}` }); say("code", "all", `Calendar: added ${e.name}.`); }
      }),
      agent("chart", { utc: new Date(now).toISOString(), widerMarket: wider(), measurements: measured() }).then((out) => { S.chart = { t: now, out }; say("chart", "head", out.message, { markets: out.markets }); }),
      reviewTrades(),
    ];
    const [n, c] = await Promise.allSettled(jobs);
    if (c.status === "rejected") throw new Error("no chart report, so no new plans");
    if (n.status === "rejected") throw new Error("the news scan failed three times, so no new plans");
    const others = await otherMarkets(S.news.out.candidates, S.news.out.sectors, scans);
    await decide(now, factsFor(why, now, markets, others));
    met(now);
  } catch (e) {
    if (S.usage.runs > 0) S.usage.runs--; // a failed meeting decided nothing: it is not counted
    S.tries++; nextTry = Date.now() + 10 * 6e4; log({ type: "meeting failed", attempt: S.tries, what: `${e.message}. Positions and stops stay as they are.` });
    if (S.tries >= 2) { dropUnchecked(); met(now); say("code", "all", "Meeting failed twice. Next try at the next scheduled time."); }
  }
  running = false;
}

/** Once a week, after Sunday 18:00 UTC, in its own process so that the price loop never waits for a backtest. */
function weeklyResearch(now) {
  const week = 7 * 24 * HOUR, sunday = 3 * 24 * HOUR + 18 * HOUR, due = Math.floor((now - sunday) / week) * week + sunday; // 1970-01-04 was a Sunday
  if (busy.research || running || now < nextResearch || (S.lastResearch ?? S.started) >= due) return; // a new desk waits for its first Sunday
  busy.research = now; say("code", "all", "Weekly research started.");
  const c = spawn(process.execPath, [at("./research.mjs")], { env: { ...process.env, BOT_DATA: DIR }, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; c.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => c.kill(), 30 * 6e4);
  c.on("error", (e) => (err += e.message));
  c.on("close", (code) => {
    clearTimeout(timer); delete busy.research;
    if (code !== 0) { nextResearch = Date.now() + 6 * HOUR; log({ type: "research failed", what: err.slice(-300) || `exit ${code}` }); return say("code", "all", "Weekly research failed. Next try in 6 hours."); }
    S.lastResearch = now; lab = JSON.parse(readFileSync(RESEARCH, "utf8"));
    for (const m of lab.messages) say(m.from, m.to, m.text, m.data);
    log({ type: "research", trials: lab.trials, listPriceUsd: round(lab.usd, 3), messages: lab.messages });
  });
}
/** What our own tests found, for the head trader and the skeptic. */
const researchView = () => ({ rulesTried: lab?.trials ?? FINDINGS.trials, findings: FINDINGS.results, weekly: (lab?.ideas ?? []).slice(-12).map((i) => ({ name: i.name, status: i.status, result: i.result?.total, onNewPrices: i.forward })) });

/** Fills, expires or drops waiting plans at the live price. */
async function runPlans(now, fresh) {
  const d = S.desk;
  if (S.alarm?.news) return; // breaking news: the plans were made without it
  for (const [k, p] of Object.entries(d.plans)) {
    const px = S.px[p.coin], drop = (what) => { delete d.plans[k]; log({ type: "plan dropped", id: p.id, pot: p.pot, coin: p.coin, what }); say("code", "head", `Dropped the ${short(p.coin)} plan (${D.POTS[p.pot].label}): ${what}.`); };
    if (now > p.expires) { drop("the entry price did not come in time"); continue; }
    if (!fresh[p.coin]) continue;
    if (p.side * (px - p.stop) <= 0) { drop("price reached the stop before the entry"); continue; }
    if (!D.triggered(p, px) || (p.pot === "turbo" && C.blocksMargin(calendar(), p.coin, now))) continue;
    if (await wideSpread(p.coin) || d.plans[k] !== p) continue; // wide spread: try again on the next tick
    const e = D.open(d, p, S.px, now, closesDuring(p, now));
    if (e.type === "refused") drop(e.why);
    else { log(e); say("code", "all", `Opened ${short(p.coin)} ${p.side > 0 ? "long" : "short"} (${D.POTS[p.pot].label}) at ${e.price}, $${e.notional.toFixed(0)}${e.leverage ? ` at ${e.leverage}x with a $${e.stake.toFixed(0)} stake` : ""}. Stop ${e.stop}, target ${e.target}.`); }
  }
}

async function tick() {
  const now = Date.now(), fresh = await prices(), d = S.desk;
  const wanted = extras(); for (const c of Object.keys(S.px)) if (!D.COINS[c] && !wanted.includes(c)) delete S.px[c]; // no old price may come back later
  Object.assign(S.px, fresh);
  const full = COINS.every((c) => fresh[c]);
  if (full && S.lastTick && now - S.lastTick > 6e4) await catchUp(now);
  for (const e of D.watch(d, fresh, now, (c) => marketShut(now, c))) closed(e);
  if (!full) { status = `no fresh price for ${COINS.filter((c) => !fresh[c]).map(short).join(", ")}: no new trades`; return; }
  S.hold ??= Object.fromEntries(COINS.map((c) => [c, (D.START / COINS.length) * (1 - D.cost(c)) / S.px[c]]));
  for (const [k, p] of Object.entries(d.pos)) if (!D.COINS[p.coin]) { // a stock that left the exchange must not stay open for ever
    S.px[p.coin] ??= p.entry; // without any price the account value would be lost
    if (fresh[p.coin]) delete lost[p.coin]; else if (now - (lost[p.coin] ??= now) > HOUR) closed(D.close(d, k, S.px[p.coin], now, "no price for an hour, closed at the last one"));
  }
  for (const e of D.limits(d, S.px, now)) closed(e);
  for (const [k, p] of Object.entries(d.pos)) { const e = p.pot === "turbo" && C.forcesClose(calendar(), p.coin, now); if (e) closed(D.close(d, k, S.px[p.coin], now, `closed before ${e.name}`)); }
  for (const p of Object.values(d.pos)) if (D.onBorrowedRoom(p, fresh[p.coin], marketShut(now, p.coin)) && !(now - p.asked < 3 * HOUR)) { p.asked = now; raise(`${short(p.coin)} is past its stop ${p.stop} and only the closed market keeps it open: close it or say why not`); }
  const before = S.goal; S.goal = D.goalStep(S.goal, D.equity(d, S.px), now);
  if (before && S.goal !== before) { const w = S.goal.weeks.at(-1); log({ type: "week", what: `$${w.made.toFixed(2)} made of the $${S.goal.need} the desk must earn: ${w.met ? "goal met" : "goal missed"}` }); }
  S.lastTick = now; status = "running";
  if ((S.lastHour !== Math.floor(now / HOUR) || COINS.some((c) => !BARS[c])) && now % HOUR > 1e4 && now > nextHourTry) { nextHourTry = now + 3e4; await hourStep(now); }
  if (!S.curve.length || now - S.curve.at(-1)[0] >= 15 * 6e4) S.curve = [...S.curve, [now, round(D.equity(d, S.px)), round(holdEquity())]].slice(-6000);
  scanNext(now); shocks(now); whyDown(now); newsWatch(now).catch((e) => console.error("news watch:", e.message)); translate(now);
  await runPlans(now, fresh);
  for (const s of S.shadows) if (s.desk && fresh[s.coin]) {
    const plan = s.desk.plans[D.key(s.pot, s.coin)];
    let blocked = !!S.alarm?.news || (s.pot === "turbo" && !!C.blocksMargin(calendar(), s.coin, now));
    if (plan && !blocked && D.triggered(plan, S.px[s.coin])) { blocked = await wideSpread(s.coin).catch(() => true); if (!s.desk) continue; }
    D.stepShadow(s, S.px, now, blocked, s.pot === "turbo" && !!C.forcesClose(calendar(), s.coin, now), marketShut(now, s.coin), !!plan && closesDuring(plan, now));
    if (!s.desk) followed(s);
  }
  if (now > nextReview && D.unreviewed(d)) reviewTrades();
  weeklyResearch(now);
  S.urgent = S.urgent.filter((u) => now - u.t < 20 * 6e4); // too old for a fast call: the alarm still brings it to the team
  const reason = due(now), ready = S.urgent.find((u) => u.check); if (reason) meet(reason); else if (ready && !running && S.lastHour === Math.floor(now / HOUR)) fastCall(ready);
  checkNews();
}

/** Price changes per market for the heat map, from closed hourly candles to the live price. */
const shown = () => [...new Set([...inUse(desks()), ...S.guests.slice(0, 6)])]; // the page stays readable: not every scanned market gets a button
const heat = () => [...COINS, ...shown()].filter((c) => BARS[c] && S.px[c]).map((c) => ({ coin: c, change: [1, 4, 24, 168].map((h) => { const b = BARS[c]["1h"]; return b.length > h ? pct(S.px[c] / b.at(-h)[4] - 1) : null; }) }));
const view = () => {
  const now = Date.now(), d = S.desk;
  return { now, status, lastTick: S.lastTick, started: S.started, version: S.version, start: D.START, px: S.px, extras: shown().filter((c) => BARS[c]), names: Object.fromEntries([...new Set([...extras(), ...d.trades.map((x) => x.coin), ...S.events.map((x) => x.coin).filter(Boolean)])].filter((c) => !D.COINS[c]).map((c) => [short(c), S.universe[c]?.name ?? short(c)])), running, busy, team: Object.fromEntries(Object.entries(TEAM).map(([k, a]) => [k, { name: a.name, model: a.model }])),
    equity: D.equity(d, S.px), hold: holdEquity(), goal: S.goal && { ...S.goal, made: D.equity(d, S.px) - S.goal.start }, dayStart: d.dayStart, maxDrawdown: d.maxDrawdown, costs: d.costs, funding: d.funding, dayLocked: d.dayLocked, halted: d.halted,
    pots: Object.entries(D.POTS).map(([k, p]) => ({ pot: k, label: p.label, start: p.start, equity: D.potEquity(d, k, S.px), halted: !!d.potHalted[k] })),
    positions: Object.values(d.pos).map((p) => ({ ...p, own: D.setAside(p), stop: D.stopNow(p, marketShut(now, p.coin)), price: S.px[p.coin], pnl: D.openPnl(p, S.px[p.coin]), net: D.openPnl(p, S.px[p.coin]) - p.fee + p.funding, closesBy: Math.min(p.exitBy ?? Infinity, D.POTS[p.pot].maxHours ? p.opened + D.POTS[p.pot].maxHours * HOUR : Infinity), r: (p.side * p.qty * (S.px[p.coin] - p.entry)) / p.risk })),
    plans: Object.values(d.plans), trades: [...d.trades].reverse(), setups: d.setups, lessons: S.lessons, chat: S.chat, chart: S.chart, news: S.news, usage: S.usage, meetings: [...C.fixedMeetings(now).filter((m) => m.t > now).slice(0, 3), ...S.extra.filter((m) => m.t > now).map((m) => ({ ...m, extra: true }))].sort((a, b) => a.t - b.t), alarm: S.alarm, alerts: S.alerts.slice(-10), watch: { now: watching, feeds: Object.keys(FEEDS).length + 1, answering: Object.values(feeds).filter((f) => now - f.ok < 10 * 6e4).length, lastRead: Math.max(0, ...Object.values(feeds).map((f) => f.ok)), lastJudged, lastHour: readToday.filter((r) => now - r[0] < HOUR).reduce((s, r) => s + r[1], 0) },
    calendar: C.upcoming(calendar(), now), undated: C.UNDATED, research: { trials: lab?.trials ?? FINDINGS.trials, findings: FINDINGS.results, ideas: lab?.ideas ?? [] }, skeptic: D.shadowScore(S.shadows), followed: S.shadows.slice(-60).map(({ coin, pot, side, accepted, state, r, made }) => ({ coin, pot, side, accepted, state, r, made })), paths: D.planPaths(d, S.shadows, 7), refused: S.refusals.filter((x) => x.by === "code"), heat: heat(), odds: { polymarket: ODDS.poly?.rows.length ?? 0, kalshi: ODDS.kalshi?.rows.length ?? 0, t: ODDS.poly?.t ?? null }, scan: { read: Object.values(SCAN).filter((x) => now - x.t < 1.5 * HOUR).length, of: Object.values(S.universe).filter(liquid).length, best: best(SCAN, now, 8).map((x) => ({ coin: x.coin, ...scanView(x.found) })) }, wider: wider(), curve: S.curve, events: S.events };
};
// Turkish for the page, kept beside the record and never inside it. Only while someone read the page in Turkish in the last two days.
const TR_FILE = `${DIR}/tr.json`, turkish = existsSync(TR_FILE) ? JSON.parse(readFileSync(TR_FILE, "utf8")) : { seen: 0, map: {} }, failed = {};
let translating = false, nextTranslate = 0;
async function translate(now) {
  if (translating || now < nextTranslate || now - turkish.seen > 48 * HOUR) return;
  const all = texts(view()), send = batch(all.filter((s) => !Object.hasOwn(turkish.map, s))); if (!send.length) return;
  translating = true;
  try {
    const r = await call("translate", { texts: send.map((s, n) => ({ n, en: s })) }), got = accept(send, r.out.texts);
    for (const s of send) if (!got[s] && (failed[s] = (failed[s] ?? 0) + 1) > 1) got[s] = s; // twice wrong: it stays English
    const wanted = new Set(all); turkish.map = Object.fromEntries(Object.entries({ ...turkish.map, ...got }).filter(([s]) => wanted.has(s))); turkish.stamp = Date.now();
    writeFileSync(`${TR_FILE}.tmp`, JSON.stringify(turkish)); renameSync(`${TR_FILE}.tmp`, TR_FILE);
  } catch (e) { nextTranslate = now + 5 * 6e4; console.error("translation:", e.message); } finally { translating = false; }
}
const server = createServer(async (q, r) => {
  if (!URL.canParse(q.url, "http://localhost")) return r.writeHead(400).end();
  const url = new URL(q.url, "http://localhost"), json = (x) => r.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(x));
  if (url.pathname === "/api/state") {
    if (url.searchParams.get("lang") === "tr") turkish.seen = Date.now();
    return json({ ...view(), translated: turkish.stamp ?? 0 });
  }
  if (url.pathname === "/api/tr") return json(turkish.map);
  if (url.pathname === "/icon.svg") return r.writeHead(200, { "content-type": "image/svg+xml" }).end(readFileSync(at("./icon.svg")));
  if (url.pathname === "/crew.webp") return r.writeHead(200, { "content-type": "image/webp" }).end(readFileSync(at("./crew.webp")));
  if (url.pathname === "/tr.mjs") return r.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" }).end(readFileSync(at("./tr.mjs")));
  if (url.pathname === "/api/chart") {
    const b = Object.hasOwn(BARS, url.searchParams.get("coin")) ? BARS[url.searchParams.get("coin")] : null, tf = url.searchParams.get("tf");
    if (!b || !["1h", "4h", "1d"].includes(tf)) return r.writeHead(404).end();
    return json({ bars: b[tf].slice(-300), live: await newest(url.searchParams.get("coin"), tf, b[tf].at(-1)?.[0] ?? 0), read: b[tf].length >= 30 ? read(b[tf]) : null });
  }
  if (url.pathname === "/") return r.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(at("./room.html")));
  r.writeHead(404).end();
});
// The port is also the lock against a second copy writing the same record.
server.on("error", (e) => { console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is taken: the bot is probably already running.` : e); process.exit(1); });
server.listen(PORT, "127.0.0.1", async () => {
  writeFileSync(`${DIR}/pid`, String(process.pid));
  log({ type: "start", rules: D.RULES, what: `bot ${S.version} started, page on http://localhost:${PORT}` });
  startStream();
  for (;;) {
    try { await tick(); lastError = ""; }
    catch (e) { status = `error: ${e.message}`; if (e.message !== lastError) log({ type: "error", what: (lastError = e.message) }); }
    save();
    await new Promise((ok) => setTimeout(ok, 5000));
  }
});
