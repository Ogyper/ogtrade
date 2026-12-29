// Known dated events and the limits they put on high leverage. Pure: no clock, network or files.
// Smaller US releases are not here, because each date blocks high leverage: the news agent goes through them in every scan.
// Checked 2026-12-22 (PPI and GDP 2026-12-23) against federalreserve.gov, bls.gov, bea.gov and the Anthropic prospectus (424B4).
// SPCX lock-up dates come from two trackers that cite the SpaceX prospectus.
// Tesla had not announced its dates when this was checked, so they are in UNDATED.
// shortcut: dates end in June 2027, add the second half before then.
import { COINS, HOUR } from "./desk.mjs";

const ALL = Object.keys(COINS), ANT = ["xyz:ANT"], SPCX = ["xyz:SPCX"];
const summer = (day) => day >= "2027-03-14" && day < "2027-11-07";
const et = (day, time) => Date.parse(`${day}T${time}:00${summer(day) ? "-04:00" : "-05:00"}`);
const each = (name, time, coins, days) => days.map((d) => ({ name, t: et(d, time), coins }));

export const EVENTS = [
  ...each("US PCE inflation and GDP", "08:30", ALL, ["2026-12-23", "2027-01-28", "2027-02-25", "2027-03-31", "2027-04-29", "2027-05-27", "2027-06-25"]),
  ...each("US jobs report", "08:30", ALL, ["2027-01-08", "2027-02-05", "2027-03-05", "2027-04-02", "2027-05-07", "2027-06-04"]),
  ...each("US CPI inflation", "08:30", ALL, ["2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10"]),
  ...each("US PPI inflation", "08:30", ALL, ["2027-01-14", "2027-02-12", "2027-03-12", "2027-04-14", "2027-05-13", "2027-06-11"]),
  ...each("Fed rate decision", "14:00", ALL, ["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09"]),
  ...each("ANT lock-up release, up to 303M shares", "06:00", ANT, ["2027-01-05"]),
  ...each("ANT lock-up release, up to 353M shares", "06:00", ANT, ["2027-01-19", "2027-02-02"]),
  ...each("ANT lock-up release, up to 3.0B shares (180th day at the latest)", "16:00", ANT, ["2027-05-17"]),
  ...each("SPCX lock-up release, up to 176M shares", "09:30", SPCX, ["2027-03-18", "2027-05-17"]),
  ...each("SPCX lock-up release, up to 352M shares plus Musk's stock", "09:30", SPCX, ["2027-06-14"]),
].sort((a, b) => a.t - b.t);

/** Real events whose date was not announced when this file was checked. The news agent looks for the date. */
export const UNDATED = [
  "ANT first results as a public company (FY2026), expected late February or early March 2027. Up to 1.7B shares unlock on the second full trading day after them.",
  "SPCX Q4 2026 results, expected late January or early February 2027. Up to 352M shares unlock on the second full trading day after them.",
  "TSLA Q4 2026 deliveries, expected in the first days of January 2027. The release usually confirms the results date.",
  "TSLA Q4 2026 results, expected late January 2027.",
  "META Q4 2026 results, expected in the last week of January 2027 after the close.",
  "AAPL results for the December quarter, expected in the last week of January 2027 after the close.",
  "NVDA results for the quarter ending in January 2027, expected in late February 2027 after the close.",
  "HYPE team tokens: distributions, if any, happen on the 6th of a month. The amount is not known in advance.",
];

// The US stock market, from the NYSE calendar. shortcut: dates end in 2027, add 2028 before then.
const CLOSED = ["2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"], SHORT_DAY = ["2026-12-24", "2027-11-26"];
/** A reason to meet. News replaces a price alarm, and later news joins the news already waiting. */
export function joinAlarm(alarm, why, news, t) {
  if (!alarm || (news && !alarm.news)) return { why, news, t };
  return news ? { why: `${alarm.why}. Also: ${why}`, news, t } : alarm;
}
/** The alarm without one reason, once that news turned out to be nothing. */
export function leaveAlarm(alarm, why) {
  const rest = alarm?.news ? alarm.why.split(". Also: ").filter((x) => x !== why) : [];
  return alarm?.news ? (rest.length ? { ...alarm, why: rest.join(". Also: ") } : null) : alarm;
}
/** A big fall: `price` is `share` or more under the highest price of the last six hours. Null when it is not, or when the same market was looked at
    in the last 12 hours and has not fallen by `share` again since. `bars` are hourly [t, o, h, l, c]. */
export function bigDrop(bars, price, now, share, last = null) {
  const recent = bars.filter((b) => b[0] >= now - 7 * 36e5); if (!recent.length || !(price > 0)) return null;
  const top = recent.reduce((m, b) => (b[2] >= m[2] ? b : m)), fall = 1 - price / top[2];
  if (fall < share || (last && now - last.t < 12 * 36e5 && price > last.px * (1 - share))) return null;
  return { from: top[2], since: top[0], fall };
}
/** Where checked news goes: "fast" straight to Fable, "team" to the next meeting, "drop" nowhere. A rumour never takes the fast way. */
export function newsRoute({ value, status }) {
  if (status === "false" || value === "none") return "drop";
  return value === "critical" && ["confirmed", "reported"].includes(status) ? "fast" : "team";
}
/** The fixed meetings of the days around `now`. Each starts with a full news scan, and the team meets as soon as the scan is done. The first starts 20 minutes before the opening bell. */
export function fixedMeetings(now) {
  return [-2, -1, 0, 1, 2].flatMap((n) => {
    const day = new Date(now + n * 24 * HOUR).toISOString().slice(0, 10), off = CLOSED.includes(day) || [0, 6].includes(new Date(`${day}T12:00Z`).getUTCDay()), short = SHORT_DAY.includes(day);
    const names = off ? ["morning, US stocks closed today", "midday, US stocks closed today", "afternoon, US stocks closed today"] : ["before the US stock market opens", "middle of the US stock day", "after the US stock market closes"];
    return [["09:10", names[0]], [short ? "11:15" : "12:45", names[1]], [short ? "13:10" : "16:10", names[2]]].map(([time, name]) => ({ t: et(day, time), name }));
  });
}
/** Days on which index futures, metals, energy and currencies do not trade at all, the same holidays that docs.trade.xyz lists for 2026 (checked 2026-12-29). shortcut: it had no list for 2027 yet, so those dates are derived; short days are left out. */
const FUTURES_CLOSED = ["2026-12-25", "2027-01-01", "2027-03-26", "2027-12-24"];
const weekdays = (now, off) => [...Array(14).keys()].map((n) => new Date(now + (n - 5) * 24 * HOUR).toISOString().slice(0, 10)).filter((day) => !off.includes(day) && ![0, 6].includes(new Date(`${day}T12:00Z`).getUTCDay()));
const stockDays = (now) => weekdays(now, CLOSED).map((day) => ({ open: et(day, "09:30"), close: et(day, SHORT_DAY.includes(day) ? "13:00" : "16:00") }));
/** The rest trades from 18:00 New York time on the evening before to 17:00. */
const futuresDays = (now) => weekdays(now, FUTURES_CLOSED).map((day) => ({ open: et(new Date(Date.parse(day) - 24 * HOUR).toISOString().slice(0, 10), "18:00"), close: et(day, "17:00") }));
/** The next closure of more than a day (weekend or holiday) of a real market, or the one that runs now. shortcut: Asian stocks get the US hours, which end a closure some hours late. */
export function longClosure(now, stock = true) {
  const days = stock ? stockDays(now) : futuresDays(now);
  return days.map((s, i) => ({ from: s.close, to: days[i + 1]?.open })).find((g) => g.to > now && g.to - g.from > 24 * HOUR) ?? null;
}
/** Is the real US stock market open, and when is its next long closure? */
export function stockHours(now) {
  const days = stockDays(now), gap = longClosure(now), utc = (t) => new Date(t).toISOString();
  return { usStocksOpenNow: days.some((s) => s.open <= now && now < s.close), longClosure: gap ? { runsNow: gap.from <= now, fromUtc: utc(gap.from), toUtc: utc(gap.to), hours: Math.round((gap.to - gap.from) / HOUR) } : null };
}
/** Two meetings are never less than an hour apart: true when the last one is too recent or the next fixed one too near. */
export const tooClose = (now, lastRun) => now - lastRun < HOUR || fixedMeetings(now).some((m) => m.t > now && m.t - now < HOUR);
/** Extra meetings the head trader asked for: at most 3, in the next 24 hours, not right beside another one. */
export function extraMeetings(raw, now) {
  const kept = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const t = Date.parse(r?.utc);
    if (!/Z$/.test(r?.utc) || !(t >= now + HOUR && t <= now + 24 * HOUR) || kept.length >= 3) continue;
    if ([...fixedMeetings(now), ...kept].some((m) => Math.abs(m.t - t) < HOUR)) continue;
    kept.push({ t, name: String(r.why ?? "asked for by Fable").slice(0, 160) });
  }
  return kept.sort((a, b) => a.t - b.t);
}

/** General US events also hit the stocks outside our 11 markets. */
const hits = (e, coin) => e.coins.includes(coin) || (!ALL.includes(coin) && e.coins.includes("xyz:SP500"));
/** A closed stock market is no price risk: it must not block high leverage. */
export const isHoliday = (e) => /holiday|early close|(nyse|nasdaq|markets?) (is |are )?closed/i.test(e.name);
const NO_MARGIN = 24 * HOUR, CLOSE = HOUR, AFTER = HOUR / 4, MAX_FOUND = 10;
export const upcoming = (events, now, days = 28) => events.filter((e) => e.t > now && e.t <= now + days * 24 * HOUR);
/** The event that forbids a new turbo trade in this market now, if any. */
export const blocksMargin = (events, coin, now) => events.find((e) => hits(e, coin) && e.t > now && e.t - now <= NO_MARGIN);
/** The event before which an open turbo position in this market must be closed now, if any. */
export const forcesClose = (events, coin, now) => events.find((e) => hits(e, coin) && e.t > now && e.t - now <= CLOSE);
/** An event that came out 15 minutes to 2 hours ago and that no decision has seen yet. */
export const needsDecision = (events, now, lastAsked) => events.find((e) => now - e.t >= AFTER && now - e.t <= 2 * HOUR && lastAsked < e.t + AFTER);

/** Results dates of stocks outside our 11 markets, from the news scout's candidates. A stock without a new date keeps its old one. */
export function addResults(known, raw, universe, now) {
  const out = Object.fromEntries(Object.entries(known).filter(([, e]) => e.t > now - 24 * HOUR));
  for (const r of Array.isArray(raw) ? raw : []) {
    const coin = [r?.coin, `xyz:${r?.coin}`].find((c) => Object.hasOwn(universe, c ?? "")), t = Date.parse(r?.nextResults);
    if (coin && /Z$/.test(r.nextResults) && t > now && t < now + 120 * 24 * HOUR) out[coin] = { name: `${universe[coin].name} results`, t, coins: [coin], other: true };
  }
  return out;
}
/** Adds events the news agent found on the web. They can only restrict high leverage and trigger one extra decision. */
export function addFound(known, found, raw, now) {
  const kept = found.filter((e) => e.t > now - 24 * HOUR), added = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const t = Date.parse(r?.utc), coins = ALL.filter((c) => r?.coins?.includes?.(c));
    if (!/Z$/.test(r?.utc) || !(t > now && t < now + 60 * 24 * HOUR) || !coins.length || kept.length >= MAX_FOUND || isHoliday({ name: String(r.name) })) continue;
    // The same news must not be added twice under two names.
    if ([...known, ...kept].some((e) => Math.abs(e.t - t) < HOUR && coins.every((c) => e.coins.includes(c)))) continue;
    const e = { name: String(r.name ?? "event").slice(0, 120), t, coins, source: String(r.source ?? "").slice(0, 200) };
    kept.push(e); added.push(e);
  }
  return { found: kept, added };
}
