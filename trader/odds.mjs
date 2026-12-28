// What people who bet real money expect: public odds from Polymarket and Kalshi. Read only, no account and no key. The desk never bets.
const POLY = "https://gamma-api.polymarket.com/events", KALSHI = "https://api.elections.kalshi.com/trade-api/v2/markets";
const TAGS = ["fed", "economy", "geopolitics", "oil", "tariffs", "finance", "tech"], SERIES = { KXFEDDECISION: "Fed decision", KXCPIYOY: "US inflation, year on year", KXCPI: "US inflation, month on month", KXPAYROLLS: "US jobs report", KXU3: "US unemployment", KXRECSSNBER: "US recession" };
/** Bets on a price only repeat the price, and these others say nothing about our markets. */
const SKIP = /what (price )?will .* hit|all time high|\b(above|below)\b|up or down|up\/down|market cap|largest company|rental price|FDV|launch a token|best AI model|gas prices|fear & greed/i;
const clean = (s) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/[\p{Cc}\p{Cf}]+|\s+/gu, " ").replace(/\*\*/g, "").trim().slice(0, 140), pct = (x) => Math.round(x * 1000) / 10;

/** Polymarket events as short rows: the three answers that are both traded and still open, for the 40 busiest questions. */
export function polymarket(events, now) {
  const rows = [], done = new Set();
  for (const e of Array.isArray(events) ? events : []) {
    if (!e?.id || done.has(e.id) || SKIP.test(e.title ?? "")) continue; done.add(e.id);
    const answers = (e.markets ?? []).flatMap((m) => {
      let p; try { p = Number(JSON.parse(m.outcomePrices)[JSON.parse(m.outcomes).indexOf("Yes")]); } catch { return []; }
      if (m.closed || !m.active || !(Date.parse(m.endDate) > now) || !(p >= 0 && p <= 1) || !(m.spread <= 0.05)) return [];
      return [{ id: String(m.id), answer: clean(e.markets.length > 1 ? m.groupItemTitle || m.question : "yes"), p, day: Number(m.oneDayPriceChange) || 0, volume: Number(m.volume24hr) || 0, liquidity: Number(m.liquidityNum) || 0, ends: Date.parse(m.endDate) }];
    }).sort((a, b) => b.volume * b.p * (1 - b.p) - a.volume * a.p * (1 - a.p)).slice(0, 3);
    const volume = answers.reduce((s, a) => s + a.volume, 0);
    if (volume >= 1e4) rows.push({ question: clean(e.title), volume, answers });
  }
  return rows.sort((a, b) => b.volume - a.volume).slice(0, 40);
}
/** Kalshi: the next event of one series, with the three answers nearest to 50%, where the bets are close enough together to mean something. */
export function kalshi(name, markets, now) {
  const open = (Array.isArray(markets) ? markets : []).map((m) => ({ event: m.event_ticker, ends: Date.parse(m.close_time), title: clean(m.title), answer: clean(m.yes_sub_title), bid: parseFloat(m.yes_bid_dollars), ask: parseFloat(m.yes_ask_dollars) })).filter((m) => m.ends > now && m.bid > 0 && m.ask < 1 && m.ask - m.bid <= 0.1).sort((a, b) => a.ends - b.ends);
  const l = open.filter((m) => m.event === open[0].event).sort((a, b) => Math.abs(a.bid + a.ask - 1) - Math.abs(b.bid + b.ask - 1)).slice(0, 3);
  return l.length ? { question: `${name}: ${l[0].title}`, closes: new Date(l[0].ends).toISOString().slice(0, 10), answers: l.map((m) => ({ answer: m.answer, chancePct: pct((m.bid + m.ask) / 2) })) } : null;
}
/** Odds that moved 15 points or more within an hour, on a question with real money in it. `past` is kept by the caller: answer id -> readings. A bet that dies because its date runs out is no news. */
export function jumps(rows, past, now) {
  const out = [], ids = new Set();
  for (const r of rows) for (const a of r.answers) {
    ids.add(a.id);
    const old = (past[a.id] ?? []).filter((x) => now - x.t <= 36e5), from = old.reduce((m, x) => (Math.abs(a.p - x.p) > Math.abs(a.p - m.p) ? x : m), { p: a.p, t: now }), move = a.p - from.p;
    past[a.id] = [...old, { t: now, p: a.p }];
    if (Math.abs(move) < 0.15 || a.volume < 5e4 || a.liquidity < 2e4 || (move < 0 && a.ends - now < 48 * 36e5)) continue;
    past[a.id] = [{ t: now, p: a.p }]; // said once
    out.push(`Odds moved from ${pct(from.p)}% to ${pct(a.p)}% in ${Math.max(1, Math.round((now - from.t) / 6e4))} minutes: ${r.question}${a.answer === "yes" ? "" : ` (${a.answer})`}`);
  }
  for (const id in past) if (!ids.has(id) && now - past[id].at(-1).t > 36e5) delete past[id];
  return out;
}
/** What the agents see. Odds older than two hours are left out, and questions that are as good as answered. */
export function oddsView(o, now) {
  const fresh = (x) => x && now - x.t < 2 * 36e5, poly = fresh(o.poly) ? o.poly.rows : [], kal = fresh(o.kalshi) ? o.kalshi.rows : [];
  if (!poly.length && !kal.length) return "not known now";
  return { polymarket: poly.filter((r) => r.answers.some((a) => a.p >= 0.03 && a.p <= 0.97)).slice(0, 18).map((r) => ({ question: r.question, bet24hUsd: Math.round(r.volume), answers: r.answers.map((a) => ({ answer: a.answer, chancePct: pct(a.p), points24h: pct(a.day), until: new Date(a.ends).toISOString().slice(0, 10) })) })), kalshi: kal };
}
const get = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(12e3) }); if (!r.ok) throw Error(`${new URL(url).host} answered ${r.status}`); return r.json(); };
/** Reads what is due: Polymarket every 5 minutes, Kalshi every 30. On a failure the last odds stay until they are too old. Returns the jumps. */
export async function readOdds(o, now) {
  const out = [];
  if (now - (o.polyTried ?? 0) >= 5 * 6e4) {
    o.polyTried = now;
    const l = (await Promise.allSettled(TAGS.map((t) => get(`${POLY}?closed=false&active=true&tag_slug=${t}&order=volume24hr&ascending=false&limit=20&end_date_min=${new Date(now).toISOString()}`)))).flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    const rows = polymarket(l, now); if (rows.length) { o.poly = { t: now, rows }; out.push(...jumps(rows, (o.past ??= {}), now)); }
  }
  if (now - (o.kalshiTried ?? 0) >= 30 * 6e4) {
    o.kalshiTried = now;
    const rows = (await Promise.allSettled(Object.entries(SERIES).map(async ([s, name]) => kalshi(name, (await get(`${KALSHI}?series_ticker=${s}&status=open&limit=1000`)).markets, now)))).flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
    if (rows.length) o.kalshi = { t: now, rows };
  }
  return out;
}
