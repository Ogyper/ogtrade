// Paper accounting, plans and risk limits for the team desk. Pure: no clock, network or files.
import { COST } from "../research/engine.mjs";

export const START = 1000, HOUR = 36e5;
/** The version of these rules, written on every plan and trade. Raise it with every change of a rule. Records without one were made before 2026-12-29 (v4). */
export const RULES = "v5";
/** Each market with its cost class. The index and gold trade on the same venue as the stocks, so they are charged like stocks. */
export const COINS = { BTC: "crypto", ETH: "crypto", HYPE: "crypto", "xyz:SP500": "stock", "xyz:NVDA": "stock", "xyz:TSLA": "stock", "xyz:META": "stock", "xyz:AAPL": "stock", "xyz:SPCX": "stock", "xyz:ANT": "stock", "xyz:GOLD": "stock" };
/** Highest leverage Hyperliquid allows per market (checked 2026-12-22). */
export const EXCHANGE_LEV = { BTC: 40, ETH: 25, HYPE: 10, "xyz:SP500": 50, "xyz:NVDA": 10, "xyz:META": 20, "xyz:AAPL": 20, "xyz:GOLD": 25, "xyz:TSLA": 20, "xyz:SPCX": 20, "xyz:ANT": 10 };
/** long and day: `risk` is the share of the pot lost at the stop. turbo: `risk` is the isolated stake, all of which can be lost. */
export const POTS = {
  long: { label: "Long term", start: 500, risk: 0.06, strong: 0.07, maxLev: 2, maxHours: null },
  day: { label: "Day", start: 300, risk: 0.08, strong: 0.1, maxLev: 4, maxHours: 24 },
  turbo: { label: "High leverage", start: 200, risk: 0.1, strong: 0.15, maxLev: null, maxHours: 48 },
};
export const SETUPS = ["bounce", "reject", "breakout", "breakdown", "pattern", "news", "unlock", "trend", "value"];
/** A long-term stop stays this far away: 10%, or three normal days in a market that moves less. A tight stop sold one long in four that was right in the end. */
export const longRoom = (dayAtr) => (dayAtr > 0 ? Math.min(0.1, 3 * dayAtr) : 0.1);
/** How far from the price an entry may wait, as a share of the price. Prices come back by a quarter of a normal day within 24 hours in about 60% of cases, by half a day in 37%. */
export const reach = (pot, dayAtr) => (dayAtr > 0 ? (pot === "long" ? 0.5 : 0.25) * dayAtr : null);
/** Stop distance added while the real market is closed for a weekend or a holiday, as a share of the entry price. */
export const CLOSED_SLACK = 0.01;
/** Most a trade may lose at its furthest stop, and most all open trades may lose together, as shares of the account. */
export const TRADE_RISK = 0.015, HEAT = 0.06;
/** Expected gap between the mid and the fill, per side, spread included. shortcut: an estimate, measure it when real fills exist. */
export const SLIP = 0.0003;
const DAY_LIMIT = 0.05, KILL = 0.2, POT_KILL = 0.5, MIN_RR = 1.5, FILL_RR = 1.25, COST_SHARE = 0.2, MIN_NOTIONAL = 10, TURBO_STAKES = 0.5;

/** shortcut: every market outside COINS is charged like a stock, which is more than the exchange takes for a crypto coin. */
export const cost = (coin) => COST[COINS[coin] ?? "stock"];
/** Taker fee per side from the exchange's own market list. The venue of the stocks doubles the fee, and most of its markets are in growth mode, which cuts it by 90%. shortcut: base tier, no volume discount. */
export function feeRate(u) {
  if (!u?.name?.startsWith("xyz:")) return 0.00045;
  const s = Number(u.deployerFeeScale ?? 1), fee = 0.00045 * (s < 1 ? s + 1 : s * 2) * (u.growthMode === "enabled" ? 0.1 : 1);
  return fee > 0 && fee < 0.01 ? fee : null;
}
/** Cost per side of a plan or position. Those made before v5 keep the flat rate they were opened with. */
const rate = (p) => (p.fee1 === undefined ? cost(p.coin) : p.fee1 + SLIP);
export const key = (pot, coin) => `${pot}|${coin}`;
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const each = (d, pot) => Object.values(d.pos).filter((p) => !pot || p.pot === pot);

export const newDesk = () => ({ cash: Object.fromEntries(Object.entries(POTS).map(([k, p]) => [k, p.start])), peak: START, maxDrawdown: 0, day: "", dayStart: START, dayLocked: false, halted: false, potHalted: {}, pos: {}, plans: {}, costs: 0, funding: 0, trades: [], setups: {} });
/** Money of the pot that a position ties up: the stake, or its size divided by the most this pot may multiply its money. */
export const setAside = (p) => p.stake ?? (p.qty * p.entry) / POTS[p.pot].maxLev;
/** A turbo position can never lose more than its stake. */
export const openPnl = (p, px) => { const x = p.side * p.qty * (px - p.entry); return p.stake ? Math.max(x, -p.stake) : x; };
export const potEquity = (d, pot, px) => d.cash[pot] + each(d, pot).reduce((s, p) => s + openPnl(p, px[p.coin]), 0);
export const equity = (d, px) => Object.keys(POTS).reduce((s, k) => s + potEquity(d, k, px), 0);
export const exposure = (d, px, pot) => each(d, pot).reduce((s, p) => s + p.qty * px[p.coin], 0);
/** Positions shrink while the account is below its peak. */
export const brake = (drawdown) => (drawdown < 0.1 ? 1 : drawdown < 0.15 ? 0.5 : 0.25);
/** The owner's rule: the desk earns what it costs each week, or he shuts it down. He does that himself, code only counts. */
export const WEEK_COST = 150, WEEK = 7 * 24 * HOUR;
/** The running week. A finished one moves to `weeks`, and the next starts at the money of that moment. */
export function goalStep(goal, eq, t) {
  if (!goal) return { need: WEEK_COST, from: t, until: t + WEEK, start: eq, weeks: [] };
  if (t < goal.until) return goal;
  const made = eq - goal.start;
  return { ...goal, from: t, until: t + WEEK, start: eq, weeks: [...goal.weeks, { from: goal.from, until: goal.until, made, met: made >= goal.need }].slice(-26) };
}
export const canOpen = (d, pot) => !d.halted && !d.dayLocked && !d.potHalted[pot];

/** `max` is the highest leverage of the exchange, passed in for stocks outside COINS. */
export const leverageOf = (coin, asked, max = EXCHANGE_LEV[coin]) => Math.min(max, Math.max(20, Math.min(40, asked || 20)));
/** Price move that liquidates an isolated position: initial margin minus maintenance margin (half of the margin at the highest leverage). */
export const liqDistance = (coin, lev, max = EXCHANGE_LEV[coin], side = 1) => (1 / lev - 1 / (2 * max)) / (1 - side / (2 * max));

/** Reward divided by risk after costs, for an entry at `price`. */
export function rr(coin, side, price, stop, target, per = cost(coin)) {
  const c = 2 * per * price;
  return (side * (target - price) - c) / (side * (price - stop) + c);
}
/** Why an entry at `price` breaks a rule, or null. Used on the plan and again at the fill. */
function problem(p, price, minRr) {
  const dist = (p.side * (price - p.stop)) / price;
  if (!(dist > 0)) return "stop is on the wrong side";
  if (dist > 0.25) return "stop is more than 25% away";
  if (2 * cost(p.coin) > COST_SHARE * dist) return `stop too close: it must be at least ${((200 * cost(p.coin)) / COST_SHARE).toFixed(2)}% away, or costs and noise decide the trade`;
  if (!(p.side * (p.target - price) > 0)) return "target is on the wrong side";
  if (rr(p.coin, p.side, price, p.stop, p.target, rate(p)) < minRr) return `reward is under ${minRr} times the risk after costs`;
  if (p.pot === "turbo" && dist > 0.8 * liqDistance(p.coin, p.leverage, p.maxLev, p.side)) return `stop is too close to liquidation at ${p.leverage}x`;
  return null;
}
/** Turns one raw plan from the head trader into a plan the code can execute, or says why not. */
/** `others` holds the stocks outside COINS that have prices and candles right now, each with the highest leverage of the exchange. `dayAtrs` holds the normal daily move per market as a share of its price; without it the long-term stop distance is not checked. `fees` holds the taker fee per market. */
export function checkPlan(raw, px, now, others = {}, dayAtrs = null, fees = {}) {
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
  const side = raw.side === "long" ? 1 : -1, p = { coin: raw.coin, pot: raw.pot, side, entry: { type: e.type, lo, hi }, stop, target, strong: raw.strength === "strong", setup: raw.setup, leverage: raw.pot === "turbo" ? leverageOf(raw.coin, raw.leverage, others[raw.coin]) : null, ...(other && { maxLev: others[raw.coin] }), ...(fees[raw.coin] > 0 && { fee1: fees[raw.coin] }), rules: RULES, priceAtPlan: mid,
    thesis: String(raw.thesis ?? "").slice(0, 700), wrongIf: String(raw.wrongIf ?? "").slice(0, 400), made: now, expires: now + Math.max(1, Math.min(raw.pot === "long" ? 336 : 48, Number(raw.expiresHours) || 24)) * HOUR };
  if (raw.exitBy) { p.exitBy = Date.parse(raw.exitBy); if (!/Z$/.test(raw.exitBy) || !(p.exitBy > now)) return no("exitBy is not a future UTC time"); p.expires = Math.min(p.expires, p.exitBy); }
  // The worst price at which the plan may fill: the far edge for its side.
  const worst = e.type === "above" ? hi : e.type === "below" ? lo : side > 0 ? hi : lo;
  const b = raw.basis; // the zone the thesis names: on 2026-12-27 a thesis said 49,246 to 49,265 and its order filled at 49,363
  if (Number.isFinite(b?.lo) && Number.isFinite(b?.hi)) {
    p.basis = { lo: b.lo, hi: b.hi };
    const past = side > 0 ? hi - b.hi : b.lo - lo;
    if (e.type === "zone" && past > 0.1 * Math.abs(worst - stop) + 1e-9) return no(`the entry reaches ${worst}, but the thesis names ${b.lo} to ${b.hi}`);
  }
  const why = problem(p, worst, MIN_RR), away = Math.max(lo - mid, mid - hi, 0) / mid, most = reach(p.pot, dayAtrs?.[p.coin]);
  if (most && away > most + 1e-9) return no(`the entry is ${(away * 100).toFixed(1)}% away and would probably never fill: at most ${(most * 100).toFixed(1)}% here`);
  if (!why && dayAtrs && p.pot === "long") {
    p.room = longRoom(dayAtrs[p.coin]);
    const best = side > 0 ? lo : hi; // the edge closest to the stop
    if ((side * (best - stop)) / best < p.room - 1e-9) return no(`stop too close for a long-term trade: it must be at least ${(p.room * 100).toFixed(1)}% away`);
  }
  return why ? no(why) : { plan: p };
}
/** zone: price is inside. above/below: price is past the level, but not past the other edge, so a jump is not chased. */
export function triggered(plan, price) {
  const { type, lo, hi } = plan.entry;
  if (type === "now") return true;
  return price >= lo && price <= hi;
}

/** The furthest a stop can go: with the room it gets while its real market is closed. Positions from before v5 did not note it. */
const furthest = (p) => (!p.stake && (p.wide ?? p.coin.includes(":")) ? p.stop - p.side * CLOSED_SLACK * p.entry : p.stop);
/** What a position costs the account, from its entry, when its furthest stop is hit at that price. A gap can cost more. */
export const atRisk = (p) => { const x = Math.max(0, p.side * (p.entry - furthest(p)) * p.qty + 2 * p.qty * p.entry * rate(p)); return p.stake ? Math.min(x, p.stake + p.fee) : x; };
/** All of it together: every open trade stopped out at once. Waiting plans are checked against this when they fill, one after another. */
export const heat = (d) => each(d).reduce((s, p) => s + atRisk(p), 0);

/** Opens a plan at the live price. Returns the event, or a refusal with the reason. `closes`: the real market closes for a weekend or a holiday while this trade can be open, so its stop can get more room and the size must fit that. */
export function open(d, plan, px, t, closes = false) {
  const { coin, pot, side } = plan, price = px[coin], P = POTS[pot], k = key(pot, coin);
  const no = (why) => ({ type: "refused", pot, coin, side, why });
  if (d.pos[k]) return no("this pot already has a position in this market");
  if (!canOpen(d, pot)) return no("loss limit");
  const bad = problem(plan, price, FILL_RR); if (bad) return no(bad);
  const eq = potEquity(d, pot, px), all = equity(d, px), dist = (side * (price - plan.stop)) / price, c = rate(plan), size = (plan.strong ? P.strong : P.risk) * eq;
  const wide = closes && pot !== "turbo" && coin.includes(":"), far = dist + (wide ? CLOSED_SLACK : 0) + 2 * c, most = (TRADE_RISK * all) / far;
  let stake = null, notional;
  if (pot === "turbo") {
    stake = Math.min(size, TURBO_STAKES * eq - each(d, pot).reduce((s, p) => s + p.stake, 0));
    notional = Math.min(stake * plan.leverage, most);
  } else notional = Math.min(size / far, P.maxLev * eq - exposure(d, px, pot), most);
  notional *= (plan.doubt ? 0.5 : 1) * brake(1 - all / d.peak); // last, so that no limit above can undo a cut
  const room = (HEAT * all - heat(d)) / far;
  if (room < notional / 2) return no(`all stops together would cost more than ${HEAT * 100}% of the account`);
  notional = Math.min(notional, room); if (stake !== null) stake = notional / plan.leverage;
  if (!(notional >= MIN_NOTIONAL)) return no("no size left in this pot");
  const fee = notional * c, risk = notional * (dist + 2 * c), marks = { ...(plan.id && { id: plan.id }), rules: RULES, ...(plan.fee1 !== undefined && { fee1: plan.fee1 }) }; // the rules that sized it, also for a plan that waited since before them
  d.cash[pot] -= fee; d.costs += fee;
  d.pos[k] = { coin, pot, side, qty: notional / price, entry: price, stop: plan.stop, firstStop: plan.stop, ...(plan.room && { room: plan.room }), target: plan.target, liq: stake ? price * (1 - side * liqDistance(coin, plan.leverage, plan.maxLev, side)) : null, stake, leverage: plan.leverage, risk, fee, funding: 0, opened: t, fundedTo: t, exitBy: plan.exitBy ?? null, ...marks, wide, worst: 0, best: 0, setup: plan.setup, thesis: plan.thesis, wrongIf: plan.wrongIf };
  delete d.plans[k];
  return { type: "open", pot, coin, side, price, notional, stake, leverage: plan.leverage, stop: plan.stop, target: plan.target, risk, maxRisk: notional * far, fee, setup: plan.setup, ...marks, priceAtPlan: plan.priceAtPlan, waitedMinutes: Math.round((t - plan.made) / 6e4), rr: rr(coin, side, price, plan.stop, plan.target, c), ...(plan.doubt && { half: true }) };
}

export function close(d, k, price, t, why) {
  const p = d.pos[k], fee = p.qty * price * rate(p);
  const gross = p.stake ? Math.max(openPnl(p, price) - fee, -p.stake) : openPnl(p, price) - fee;
  d.cash[p.pot] += gross; d.costs += fee; delete d.pos[k];
  const net = gross - p.fee + p.funding, s = (d.setups[p.setup] ??= { n: 0, wins: 0, r: 0, net: 0 });
  s.n++; if (net > 0) s.wins++; s.r += net / p.risk; s.net += net;
  const trade = { type: "close", pot: p.pot, coin: p.coin, side: p.side, entry: p.entry, price, net, r: net / p.risk, worstR: p.worst, bestR: p.best, costs: fee + p.fee, ...(p.fee1 !== undefined && { fees: p.fee1 * p.qty * (p.entry + price), slippage: SLIP * p.qty * (p.entry + price) }), ...(p.id && { id: p.id }), rules: p.rules ?? "v4", firstStop: p.firstStop, risk: p.risk, funding: p.funding, leverage: p.leverage, setup: p.setup, thesis: p.thesis, wrongIf: p.wrongIf, why, opened: p.opened, closed: t };
  d.trades = [...d.trades, trade].slice(-60);
  return trade;
}
/** The oldest closed trade that the coach has not reviewed yet. */
export const unreviewed = (d) => d.trades.find((x) => x.review === undefined);
/** Past its own stop, and only the room for a closed stock market keeps it open. */
export const onBorrowedRoom = (p, price, shut) => stopNow(p, shut) !== p.stop && p.side * (price - p.stop) <= 0;
/** The stop that counts now. `shut`: the real market of this coin is closed for a weekend or a holiday. Then thin trading can push the price through its stop and back, so it gets more room until the market opens. High leverage gets none, because liquidation does not move. Names with ":" trade on the venue of the stocks, crypto has no closing hours. */
export const stopNow = (p, shut) => (shut && !p.stake && p.coin.includes(":") ? p.stop - p.side * CLOSED_SLACK * p.entry : p.stop);
/** Liquidation, stop, target and time limit at the live price. `shut` is one answer for all, or a function of the coin. A target fills at its own price, a stop at the worse live price. */
export function watch(d, px, t, shut = false) {
  const out = [];
  for (const [k, p] of Object.entries(d.pos)) {
    const price = px[p.coin]; if (!(price > 0)) continue;
    const r = (p.side * p.qty * (price - p.entry)) / p.risk; p.worst = Math.min(p.worst, r); p.best = Math.max(p.best, r);
    const hours = POTS[p.pot].maxHours;
    if (p.liq && p.side * (price - p.liq) <= 0) out.push(close(d, k, p.liq, t, "liquidated"));
    else if (p.side * (price - stopNow(p, typeof shut === "function" ? shut(p.coin) : shut)) <= 0) out.push(close(d, k, price, t, "stop"));
    else if (p.side * (price - p.target) >= 0) out.push(close(d, k, p.target, t, "target"));
    else if (p.exitBy && t >= p.exitBy) out.push(close(d, k, price, t, "planned exit time"));
    else if (hours && t - p.opened >= hours * HOUR) out.push(close(d, k, price, t, `time limit, ${hours} h`));
  }
  return out;
}
/** Candles nobody watched, [t, o, h, l, c]. `shut` tells for a time if the real stock market was closed. Stop before target when one candle holds both. */
export function missed(d, k, bars, mid, t, shut = () => false) {
  const p = d.pos[k];
  for (const b of bars) {
    const bad = p.side > 0 ? b[3] : b[2], good = p.side > 0 ? b[2] : b[3], stop = stopNow(p, shut(b[0]));
    if (p.liq && p.side * (bad - p.liq) <= 0 && p.side * (b[1] - p.stop) <= 0) return close(d, k, p.liq, t, "liquidated while bot was off");
    if (p.side * (bad - stop) <= 0) return close(d, k, p.side > 0 ? Math.min(stop, b[1], mid) : Math.max(stop, b[1], mid), t, "stop while bot was off");
    if (p.side * (good - p.target) >= 0) return close(d, k, p.target, t, "target while bot was off");
  }
  return null;
}
/** A stop only moves closer, and a long-term stop never closer to the price than its room. */
export function tighten(p, stop, mid) {
  if (p.room && (p.side * (mid - stop)) / mid < p.room - 1e-9) return false;
  if (!Number.isFinite(stop) || p.side * (stop - p.stop) <= 0 || p.side * (mid - stop) <= 0) return false;
  p.stop = stop; return true;
}
/** Longs pay a positive rate, shorts receive it. Each hourly rate counts once per position, at the price of its own hour (`px`) when that is known. */
export function fund(d, coin, rates, mid) {
  for (const p of each(d)) if (p.coin === coin) for (const { time, rate, px } of rates) if (time > p.fundedTo) {
    const x = -p.side * p.qty * (px ?? mid) * rate;
    d.cash[p.pot] += x; d.funding += x; p.funding += x; p.fundedTo = time;
  }
}
/** Each hourly rate with the price at its hour, from candles of an hour or less. Without one the caller's price counts. */
export const atHour = (rates, bars = []) => rates.map((r) => { const hour = Math.floor(r.time / HOUR) * HOUR, b = bars.findLast((x) => x[0] < hour); return b && hour - b[0] <= HOUR ? { ...r, px: b[4] } : r; });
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
export const newShadow = (plan, accepted, reason, t) => ({ ...(plan.id && { id: plan.id }), rules: plan.rules, coin: plan.coin, pot: plan.pot, side: plan.side, setup: plan.setup, accepted, ...(plan.doubt && { live: true }), reason: String(reason).slice(0, 300), made: t, state: "waiting", desk: { ...newDesk(), plans: { [key(plan.pot, plan.coin)]: plan } } });
export const sameShadow = (s, plan, accepted) => !!s.desk && s.accepted === accepted && s.coin === plan.coin && s.pot === plan.pot && s.side === plan.side;
export function endShadow(s, trade, t) { Object.assign(s, trade ? { state: "closed", r: trade.r, exit: trade.why } : { state: "no entry" }, { ended: t }); delete s.desk; }
/** `blocked`: a real plan could not fill now either, because of an event, news or a wide spread. It has a pot of its own, so it measures the plan and not the account. */
export function stepShadow(s, px, t, blocked = false, forced = false, shut = false, closes = false) {
  const k = key(s.pot, s.coin), p = s.desk.plans[k];
  if (p) {
    if (t > p.expires || p.side * (px[s.coin] - p.stop) <= 0) return endShadow(s, null, t);
    if (blocked || !triggered(p, px[s.coin])) return;
    if (open(s.desk, p, px, t, closes).type === "refused") return endShadow(s, null, t);
    s.state = "open"; return;
  }
  const trade = watch(s.desk, px, t, shut)[0] ?? (forced ? close(s.desk, k, px[s.coin], t, "closed before an event") : null);
  if (trade) endShadow(s, trade, t);
}
/** Mean result in R of the plans the skeptic accepted and rejected. */
export const shadowScore = (list) => Object.fromEntries([["accepted", true], ["rejected", false]].map(([name, a]) => { const l = list.filter((s) => s.accepted === a), done = l.filter((s) => s.state === "closed"); return [name, { reviewed: l.length, closed: done.length, noEntry: l.filter((s) => s.state === "no entry").length, meanR: done.length ? done.reduce((x, s) => x + s.r, 0) / done.length : null, won: done.filter((s) => s.r > 0).length }]; }));

/** How far each of the last plans got, newest first: the skeptic said no, or it waits, was never filled, is open or closed. For the page. */
export function planPaths(d, shadows, n) {
  return shadows.map((s, i) => {
    const row = { coin: s.coin, pot: s.pot, side: s.side, made: s.made, reason: s.reason, ...(s.live && { half: true }) };
    if (!s.accepted && !s.live) return { ...row, end: "rejected" };
    const until = shadows.slice(i + 1).find((x) => (x.accepted || x.live) && x.coin === s.coin && x.pot === s.pot)?.made ?? Infinity, ours = (p) => p?.coin === s.coin && p.pot === s.pot && p.side === s.side, k = key(s.pot, s.coin);
    const during = (p) => ours(p) && p.opened >= s.made && p.opened < until, done = d.trades.find(during);
    if (done) return { ...row, end: "closed", net: done.net, why: done.why };
    if (during(d.pos[k])) return { ...row, end: "open" };
    return { ...row, end: until === Infinity && ours(d.plans[k]) ? "waiting" : "not filled" };
  }).slice(-n).reverse();
}

/** Every listed market outside COINS, by its full name on the exchange. `about` holds the exchange's own names and categories; crypto coins have none and need real volume. A coin that shares its ticker with a stock is left out. */
const KIND = { indices: "index", commodities: "commodity", fx: "currency", preipo: "stock before its IPO" };
export function otherStocks(meta, rows, about) {
  const names = new Map(about), out = {};
  meta.universe.forEach((u, i) => {
    const a = names.get(u.name), r = rows[i], price = Number(r?.midPx), [bid, ask] = (r?.impactPxs ?? []).map(Number);
    const crypto = !u.name.startsWith("xyz:"), kind = crypto ? "crypto" : KIND[a?.category] ?? "stock";
    if (u.isDelisted || Object.hasOwn(COINS, u.name) || !(price > 0) || (crypto && (!(r.dayNtlVlm >= 1e6) || names.has(`xyz:${u.name}`)))) return;
    out[u.name] = { name: String(a?.displayName ?? u.name.replace("xyz:", "")).slice(0, 30), kind, maxLev: u.maxLeverage, about: (a?.keywords ?? []).join(", ").slice(0, 60), price, change24hPct: Math.round((price / r.prevDayPx - 1) * 1e4) / 100, volume24hUsd: Math.round(r.dayNtlVlm), spreadPct: bid > 0 && ask > 0 ? Math.round((ask / bid - 1) * 1e4) / 100 : null };
  });
  return out;
}
/** Mean of results in R with its 95% range, by drawing them again 4,000 times. Always the same answer for the same list. */
export function meanRange(rs) {
  if (!rs.length) return null;
  let x = 7; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647, mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  const means = Array.from({ length: 4000 }, () => mean(rs.map(() => rs[Math.floor(rnd() * rs.length)]))).sort((a, b) => a - b);
  return { mean: mean(rs), lo: means[100], hi: means[3899] };
}
/** The trades that lost most in units of their risk, worst first, out of the whole record. */
export const worstLosses = (trades, n) => trades.filter((x) => x.net < 0).sort((a, b) => a.r - b.r).slice(0, n);
/** Closed trades like plan `p`: the same market in the same direction, or the same setup in the same direction. With the full record, so that losses are not seen alone. */
export function alike(trades, p) {
  const l = trades.filter((x) => x.side === p.side && (x.coin === p.coin || x.setup === p.setup));
  return { trades: l.length, wins: l.filter((x) => x.net > 0).length, averageR: l.length ? l.reduce((s, x) => s + x.r, 0) / l.length : null, losses: worstLosses(l, 3) };
}
/** Agents may leave out the exchange prefix. `known` holds the names outside COINS that exist now. */
export const fullName = (c, known = {}) => (Object.hasOwn(COINS, c ?? "") || Object.hasOwn(known, c ?? "") || String(c).startsWith("xyz:") ? c : `xyz:${c}`);
/** The markets the news scout named that really exist here, at most 6. */
export const nominated = (raw, universe) => [...new Set((Array.isArray(raw) ? raw : []).map((r) => fullName(r?.coin, universe)).filter((c) => Object.hasOwn(universe, c)))].slice(0, 6);

/** Closed bars only, as numbers. */
export const closedBars = (raw, now) => raw.filter((k) => k.T < now).map((k) => [k.t, +k.o, +k.h, +k.l, +k.c]);
export const isCurrent = (bars, now) => bars.length > 0 && bars.at(-1)[0] === Math.floor(now / HOUR) * HOUR - HOUR;
