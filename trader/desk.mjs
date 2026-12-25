// Paper accounting, plans and risk limits for the team desk. Pure: no clock, network or files.
import { COST } from "../research/engine.mjs";

export const START = 1000, HOUR = 36e5;
/** Each market with its cost class. The index and gold trade on the same venue as the stocks, so they are charged like stocks. */
export const COINS = { BTC: "crypto", ETH: "crypto", HYPE: "crypto", "xyz:SP500": "stock", "xyz:NVDA": "stock", "xyz:TSLA": "stock", "xyz:META": "stock", "xyz:AAPL": "stock", "xyz:SPCX": "stock", "xyz:ANT": "stock", "xyz:GOLD": "stock" };
/** Highest leverage Hyperliquid allows per market (checked 2026-12-22). */
export const EXCHANGE_LEV = { BTC: 40, ETH: 25, HYPE: 10, "xyz:SP500": 50, "xyz:NVDA": 10, "xyz:META": 20, "xyz:AAPL": 20, "xyz:GOLD": 25, "xyz:TSLA": 20, "xyz:SPCX": 20, "xyz:ANT": 10 };
/** long and day: `risk` is the share of the pot lost at the stop. turbo: `risk` is the isolated stake, all of which can be lost. */
export const POTS = {
  long: { label: "Long term", start: 500, risk: 0.04, strong: 0.06, maxLev: 2, maxHours: null },
  day: { label: "Day", start: 300, risk: 0.035, strong: 0.05, maxLev: 4, maxHours: 24 },
  turbo: { label: "High leverage", start: 200, risk: 0.1, strong: 0.15, maxLev: null, maxHours: 48 },
};
export const SETUPS = ["bounce", "reject", "breakout", "breakdown", "pattern", "news", "unlock", "trend", "value"];
const DAY_LIMIT = 0.05, KILL = 0.2, POT_KILL = 0.5, MIN_RR = 2, FILL_RR = 1.7, COST_SHARE = 0.2, MIN_NOTIONAL = 10, TURBO_STAKES = 0.5;

/** Every market outside COINS is a stock on the same venue. */
export const cost = (coin) => COST[COINS[coin] ?? "stock"];
export const key = (pot, coin) => `${pot}|${coin}`;
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const each = (d, pot) => Object.values(d.pos).filter((p) => !pot || p.pot === pot);

export const newDesk = () => ({ cash: Object.fromEntries(Object.entries(POTS).map(([k, p]) => [k, p.start])), peak: START, maxDrawdown: 0, day: "", dayStart: START, dayLocked: false, halted: false, potHalted: {}, pos: {}, plans: {}, costs: 0, funding: 0, trades: [], setups: {} });
/** A turbo position can never lose more than its stake. */
export const openPnl = (p, px) => { const x = p.side * p.qty * (px - p.entry); return p.stake ? Math.max(x, -p.stake) : x; };
export const potEquity = (d, pot, px) => d.cash[pot] + each(d, pot).reduce((s, p) => s + openPnl(p, px[p.coin]), 0);
export const equity = (d, px) => Object.keys(POTS).reduce((s, k) => s + potEquity(d, k, px), 0);
export const exposure = (d, px, pot) => each(d, pot).reduce((s, p) => s + p.qty * px[p.coin], 0);
/** Positions shrink while the account is below its peak. */
export const brake = (drawdown) => (drawdown < 0.05 ? 1 : drawdown < 0.1 ? 0.5 : 0.25);
export const canOpen = (d, pot) => !d.halted && !d.dayLocked && !d.potHalted[pot];

/** `max` is the highest leverage of the exchange, passed in for stocks outside COINS. */
export const leverageOf = (coin, asked, max = EXCHANGE_LEV[coin]) => Math.min(max, Math.max(20, Math.min(40, asked || 20)));
/** Price move that liquidates an isolated position: initial margin minus maintenance margin (half of the margin at the highest leverage). */
export const liqDistance = (coin, lev, max = EXCHANGE_LEV[coin]) => 1 / lev - 1 / (2 * max);

/** Reward divided by risk after costs, for an entry at `price`. */
export function rr(coin, side, price, stop, target) {
  const c = 2 * cost(coin) * price;
  return (side * (target - price) - c) / (side * (price - stop) + c);
}
/** Why an entry at `price` breaks a rule, or null. Used on the plan and again at the fill. */
function problem(p, price, minRr) {
  const dist = (p.side * (price - p.stop)) / price;
  if (!(dist > 0)) return "stop is on the wrong side";
  if (dist > 0.25) return "stop is more than 25% away";
  if (2 * cost(p.coin) > COST_SHARE * dist) return `stop too close: costs would eat over ${COST_SHARE * 100}% of the risk`;
  if (!(p.side * (p.target - price) > 0)) return "target is on the wrong side";
  if (rr(p.coin, p.side, price, p.stop, p.target) < minRr) return `reward is under ${minRr} times the risk after costs`;
  if (p.pot === "turbo" && dist > 0.8 * liqDistance(p.coin, p.leverage, p.maxLev)) return `stop is too close to liquidation at ${p.leverage}x`;
  return null;
}
/** Turns one raw plan from the head trader into a plan the code can execute, or says why not. */
/** `others` holds the stocks outside COINS that have prices and candles right now, each with the highest leverage of the exchange. */
export function checkPlan(raw, px, now, others = {}) {
  const no = (why) => ({ error: why });
  const other = Object.hasOwn(others, raw?.coin ?? "");
  if (!other && !Object.hasOwn(COINS, raw?.coin ?? "")) return no("unknown market, or no data for it in this meeting");
  if (other && raw.pot === "turbo" && !(others[raw.coin] > 0)) return no("the leverage limit of the exchange is not known");
  if (!(px[raw.coin] > 0)) return no("no live price");
  if (!Object.hasOwn(POTS, raw.pot ?? "")) return no("unknown pot");
  if (!["long", "short"].includes(raw.side)) return no("bad side");
  if (!SETUPS.includes(raw.setup)) return no("unknown setup");
  const e = raw.entry ?? {}, mid = px[raw.coin], price = { now: mid }[e.type];
  if (!["now", "zone", "above", "below"].includes(e.type)) return no("bad entry type");
  const lo = price ?? Number(e.lo), hi = price ?? Number(e.hi), stop = Number(raw.stop), target = Number(raw.target);
  if (![lo, hi, stop, target].every((x) => Number.isFinite(x) && x > 0) || lo > hi) return no("missing or bad prices");
  if (Math.abs(lo / mid - 1) > 0.3 || Math.abs(hi / mid - 1) > 0.3) return no("entry is more than 30% away");
  const side = raw.side === "long" ? 1 : -1, p = { coin: raw.coin, pot: raw.pot, side, entry: { type: e.type, lo, hi }, stop, target, strong: raw.strength === "strong", setup: raw.setup, leverage: raw.pot === "turbo" ? leverageOf(raw.coin, raw.leverage, others[raw.coin]) : null, ...(other && { maxLev: others[raw.coin] }),
    thesis: String(raw.thesis ?? "").slice(0, 700), wrongIf: String(raw.wrongIf ?? "").slice(0, 400), made: now, expires: now + Math.max(1, Math.min(raw.pot === "long" ? 336 : 48, Number(raw.expiresHours) || 24)) * HOUR };
  if (raw.exitBy) { p.exitBy = Date.parse(raw.exitBy); if (!/Z$/.test(raw.exitBy) || !(p.exitBy > now)) return no("exitBy is not a future UTC time"); p.expires = Math.min(p.expires, p.exitBy); }
  // The worst price at which the plan may fill: the far edge for its side.
  const worst = e.type === "above" ? hi : e.type === "below" ? lo : side > 0 ? hi : lo;
  const why = problem(p, worst, MIN_RR);
  return why ? no(why) : { plan: p };
}
/** zone: price is inside. above/below: price is past the level, but not past the other edge, so a jump is not chased. */
export function triggered(plan, price) {
  const { type, lo, hi } = plan.entry;
  if (type === "now") return true;
  return price >= lo && price <= hi;
}

/** Opens a plan at the live price. Returns the event, or a refusal with the reason. */
export function open(d, plan, px, t) {
  const { coin, pot, side } = plan, price = px[coin], P = POTS[pot], k = key(pot, coin);
  const no = (why) => ({ type: "refused", pot, coin, side, why });
  if (d.pos[k]) return no("this pot already has a position in this market");
  if (!canOpen(d, pot)) return no("loss limit");
  const bad = problem(plan, price, FILL_RR); if (bad) return no(bad);
  const eq = potEquity(d, pot, px), dist = (side * (price - plan.stop)) / price, c = cost(coin), size = (plan.strong ? P.strong : P.risk) * brake(1 - equity(d, px) / d.peak) * eq;
  let stake = null, notional;
  if (pot === "turbo") {
    stake = Math.min(size, TURBO_STAKES * eq - each(d, pot).reduce((s, p) => s + p.stake, 0));
    notional = stake * plan.leverage;
  } else notional = Math.min(size / (dist + 2 * c), P.maxLev * eq - exposure(d, px, pot));
  if (!(notional >= MIN_NOTIONAL)) return no("no size left in this pot");
  const fee = notional * c, risk = notional * (dist + 2 * c);
  d.cash[pot] -= fee; d.costs += fee;
  d.pos[k] = { coin, pot, side, qty: notional / price, entry: price, stop: plan.stop, firstStop: plan.stop, target: plan.target, liq: stake ? price * (1 - side * liqDistance(coin, plan.leverage, plan.maxLev)) : null, stake, leverage: plan.leverage, risk, fee, funding: 0, opened: t, fundedTo: t, exitBy: plan.exitBy ?? null, worst: 0, best: 0, setup: plan.setup, thesis: plan.thesis, wrongIf: plan.wrongIf };
  delete d.plans[k];
  return { type: "open", pot, coin, side, price, notional, stake, leverage: plan.leverage, stop: plan.stop, target: plan.target, risk, fee, setup: plan.setup };
}

export function close(d, k, price, t, why) {
  const p = d.pos[k], fee = p.qty * price * cost(p.coin);
  const gross = p.stake ? Math.max(openPnl(p, price) - fee, -p.stake) : openPnl(p, price) - fee;
  d.cash[p.pot] += gross; d.costs += fee; delete d.pos[k];
  const net = gross - p.fee + p.funding, s = (d.setups[p.setup] ??= { n: 0, wins: 0, r: 0, net: 0 });
  s.n++; if (net > 0) s.wins++; s.r += net / p.risk; s.net += net;
  const trade = { type: "close", pot: p.pot, coin: p.coin, side: p.side, entry: p.entry, price, net, r: net / p.risk, worstR: p.worst, bestR: p.best, costs: fee + p.fee, funding: p.funding, leverage: p.leverage, setup: p.setup, thesis: p.thesis, wrongIf: p.wrongIf, why, opened: p.opened, closed: t };
  d.trades = [...d.trades, trade].slice(-60);
  return trade;
}
/** The oldest closed trade that the coach has not reviewed yet. */
export const unreviewed = (d) => d.trades.find((x) => x.review === undefined);
/** Liquidation, stop, target and time limit at the live price. A target fills at its own price, a stop at the worse live price. */
export function watch(d, px, t) {
  const out = [];
  for (const [k, p] of Object.entries(d.pos)) {
    const price = px[p.coin]; if (!(price > 0)) continue;
    const r = (p.side * p.qty * (price - p.entry)) / p.risk; p.worst = Math.min(p.worst, r); p.best = Math.max(p.best, r);
    const hours = POTS[p.pot].maxHours;
    if (p.liq && p.side * (price - p.liq) <= 0) out.push(close(d, k, p.liq, t, "liquidated"));
    else if (p.side * (price - p.stop) <= 0) out.push(close(d, k, price, t, "stop"));
    else if (p.side * (price - p.target) >= 0) out.push(close(d, k, p.target, t, "target"));
    else if (p.exitBy && t >= p.exitBy) out.push(close(d, k, price, t, "planned exit time"));
    else if (hours && t - p.opened >= hours * HOUR) out.push(close(d, k, price, t, `time limit, ${hours} h`));
  }
  return out;
}
/** Candles nobody watched, [t, o, h, l, c]. Stop before target when one candle holds both. */
export function missed(d, k, bars, mid, t) {
  const p = d.pos[k];
  for (const b of bars) {
    const bad = p.side > 0 ? b[3] : b[2], good = p.side > 0 ? b[2] : b[3];
    if (p.liq && p.side * (bad - p.liq) <= 0 && p.side * (b[1] - p.stop) <= 0) return close(d, k, p.liq, t, "liquidated while bot was off");
    if (p.side * (bad - p.stop) <= 0) return close(d, k, p.side > 0 ? Math.min(p.stop, mid) : Math.max(p.stop, mid), t, "stop while bot was off");
    if (p.side * (good - p.target) >= 0) return close(d, k, p.target, t, "target while bot was off");
  }
  return null;
}
export function tighten(p, stop, mid) {
  if (!Number.isFinite(stop) || p.side * (stop - p.stop) <= 0 || p.side * (mid - stop) <= 0) return false;
  p.stop = stop; return true;
}
/** Longs pay a positive rate, shorts receive it. Each hourly rate counts once per position. */
export function fund(d, coin, rates, mid) {
  for (const p of each(d)) if (p.coin === coin) for (const { time, rate } of rates) if (time > p.fundedTo) {
    const x = -p.side * p.qty * mid * rate;
    d.cash[p.pot] += x; d.funding += x; p.funding += x; p.fundedTo = time;
  }
}
/** Daily, total and per-pot loss limits. Needs a fresh price for every open position. */
export function limits(d, px, t) {
  const eq = equity(d, px), out = [], shut = (list, why) => { for (const p of list) out.push(close(d, key(p.pot, p.coin), px[p.coin], t, why)); };
  if (d.day !== dayOf(t)) { d.day = dayOf(t); d.dayStart = eq; d.dayLocked = false; }
  d.peak = Math.max(d.peak, eq); d.maxDrawdown = Math.max(d.maxDrawdown, 1 - eq / d.peak);
  if (!d.dayLocked && eq <= d.dayStart * (1 - DAY_LIMIT)) { d.dayLocked = true; out.push({ type: "limit", what: "account down 5% today: no new trades until the next UTC day" }); }
  for (const pot of Object.keys(POTS)) if (!d.potHalted[pot] && potEquity(d, pot, px) <= POTS[pot].start * (1 - POT_KILL)) {
    d.potHalted[pot] = true; out.push({ type: "limit", what: `${POTS[pot].label} pot lost half: closed and stopped until review` }); shut(each(d, pot), "pot shutdown");
  }
  if (!d.halted && eq <= d.peak * (1 - KILL)) { d.halted = true; out.push({ type: "limit", what: "account down 20% from its peak: everything closed, stopped until review" }); shut(each(d), "20% shutdown"); }
  return out;
}

/** A reviewed plan followed on its own paper desk to its end, accepted or not, so the skeptic's yes and no can be compared fairly. Nobody manages it. */
export const newShadow = (plan, accepted, reason, t) => ({ coin: plan.coin, pot: plan.pot, side: plan.side, setup: plan.setup, accepted, reason: String(reason).slice(0, 300), made: t, state: "waiting", desk: { ...newDesk(), plans: { [key(plan.pot, plan.coin)]: plan } } });
export const sameShadow = (s, plan, accepted) => !!s.desk && s.accepted === accepted && s.coin === plan.coin && s.pot === plan.pot && s.side === plan.side;
export function endShadow(s, trade, t) { Object.assign(s, trade ? { state: "closed", r: trade.r, exit: trade.why } : { state: "no entry" }, { ended: t }); delete s.desk; }
/** shortcut: fills at the mid without the spread check of real plans, add the order book if results depend on it. */
export function stepShadow(s, px, t, blocked = false, forced = false) {
  const k = key(s.pot, s.coin), p = s.desk.plans[k];
  if (p) {
    if (t > p.expires || p.side * (px[s.coin] - p.stop) <= 0) return endShadow(s, null, t);
    if (blocked || !triggered(p, px[s.coin])) return;
    if (open(s.desk, p, px, t).type === "refused") return endShadow(s, null, t);
    s.state = "open"; return;
  }
  const trade = watch(s.desk, px, t)[0] ?? (forced ? close(s.desk, k, px[s.coin], t, "closed before an event") : null);
  if (trade) endShadow(s, trade, t);
}
/** Mean result in R of the plans the skeptic accepted and rejected. */
export const shadowScore = (list) => Object.fromEntries([["accepted", true], ["rejected", false]].map(([name, a]) => { const l = list.filter((s) => s.accepted === a), done = l.filter((s) => s.state === "closed"); return [name, { reviewed: l.length, closed: done.length, noEntry: l.filter((s) => s.state === "no entry").length, meanR: done.length ? done.reduce((x, s) => x + s.r, 0) / done.length : null, won: done.filter((s) => s.r > 0).length }]; }));

/** How far each of the last plans got, newest first: the skeptic said no, or it waits, was never filled, is open or closed. For the page. */
export function planPaths(d, shadows, n) {
  return shadows.map((s, i) => {
    const row = { coin: s.coin, pot: s.pot, side: s.side, made: s.made, reason: s.reason };
    if (!s.accepted) return { ...row, end: "rejected" };
    const until = shadows.slice(i + 1).find((x) => x.accepted && x.coin === s.coin && x.pot === s.pot)?.made ?? Infinity, ours = (p) => p?.coin === s.coin && p.pot === s.pot && p.side === s.side, k = key(s.pot, s.coin);
    const during = (p) => ours(p) && p.opened >= s.made && p.opened < until, done = d.trades.find(during);
    if (done) return { ...row, end: "closed", net: done.net, why: done.why };
    if (during(d.pos[k])) return { ...row, end: "open" };
    return { ...row, end: until === Infinity && ours(d.plans[k]) ? "waiting" : "not filled" };
  }).slice(-n).reverse();
}

/** Every listed stock outside COINS, by its full name on the exchange. `about` holds the exchange's own names and categories. */
export function otherStocks(meta, rows, about) {
  const names = new Map(about), out = {};
  meta.universe.forEach((u, i) => {
    const a = names.get(u.name), r = rows[i], price = Number(r?.midPx), [bid, ask] = (r?.impactPxs ?? []).map(Number);
    if (u.isDelisted || Object.hasOwn(COINS, u.name) || !["stocks", "preipo"].includes(a?.category) || !(price > 0)) return;
    out[u.name] = { name: String(a.displayName ?? u.name).slice(0, 30), maxLev: u.maxLeverage, about: (a.keywords ?? []).join(", ").slice(0, 60), price, change24hPct: Math.round((price / r.prevDayPx - 1) * 1e4) / 100, volume24hUsd: Math.round(r.dayNtlVlm), spreadPct: bid > 0 && ask > 0 ? Math.round((ask / bid - 1) * 1e4) / 100 : null };
  });
  return out;
}
/** Agents may leave out the exchange prefix. */
export const fullName = (c) => (Object.hasOwn(COINS, c ?? "") || String(c).startsWith("xyz:") ? c : `xyz:${c}`);
/** The stocks the news scout named that really exist here, at most 6. */
export const nominated = (raw, universe) => [...new Set((Array.isArray(raw) ? raw : []).map((r) => fullName(r?.coin)).filter((c) => Object.hasOwn(universe, c)))].slice(0, 6);

/** Closed bars only, as numbers. */
export const closedBars = (raw, now) => raw.filter((k) => k.T < now).map((k) => [k.t, +k.o, +k.h, +k.l, +k.c]);
export const isCurrent = (bars, now) => bars.length > 0 && bars.at(-1)[0] === Math.floor(now / HOUR) * HOUR - HOUR;
