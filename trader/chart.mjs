// Chart reading in code: swings, support and resistance zones, setups and patterns. Pure. Bars are [ms, o, h, l, c].
// The same functions run in research/levels.mjs (backtest) and in the live bot.
export const SWING = 3, LOOKBACK = 300, MIN_TOUCHES = 3;

/** Average true range at every bar, over the last n bars. */
export function atrs(b, n = 24) {
  let s = 0; const tr = b.map((r, i) => (i ? Math.max(r[2], b[i - 1][4]) - Math.min(r[3], b[i - 1][4]) : r[2] - r[3]));
  return tr.map((x, i) => { s += x; if (i >= n) s -= tr[i - n]; return s / Math.min(i + 1, n); });
}
/** Swing highs (side 1) and lows (side -1). A swing at bar i is known only SWING bars later. */
export function swings(b) {
  const out = [];
  for (let i = SWING; i < b.length - SWING; i++) {
    let hi = true, lo = true;
    for (let j = i - SWING; j <= i + SWING; j++) if (j !== i) { // two equal extremes count once, at the first
      if (j < i ? b[j][2] >= b[i][2] : b[j][2] > b[i][2]) hi = false;
      if (j < i ? b[j][3] <= b[i][3] : b[j][3] < b[i][3]) lo = false;
    }
    if (hi) out.push({ i, px: b[i][2], side: 1 });
    if (lo) out.push({ i, px: b[i][3], side: -1 });
  }
  return out;
}
/** Groups swing prices that lie within 0.6 ATR of each other. Each swing is one touch. */
export function zones(points, atr) {
  const out = [];
  for (const p of [...points].sort((a, b) => a.px - b.px)) {
    const z = out.at(-1);
    if (z && p.px - z.lo <= 0.6 * atr) { z.hi = p.px; z.touches++; z.last = Math.max(z.last, p.i); }
    else out.push({ lo: p.px, hi: p.px, touches: 1, last: p.i });
  }
  return out;
}
/** What the last closed bar `r` did at a zone, given the close before it. */
export function setupAt(prev, r, zs, atr) {
  const [, o, h, l, c] = r;
  for (const z of zs) {
    if (z.touches < MIN_TOUCHES) continue;
    if (prev > z.hi && l <= z.hi && c > z.hi && c > o) return { setup: "bounce", side: 1, zone: z, stop: z.lo - 0.5 * atr };
    if (prev < z.lo && h >= z.lo && c < z.lo && c < o) return { setup: "reject", side: -1, zone: z, stop: z.hi + 0.5 * atr };
    if (prev <= z.hi && c > z.hi + 0.25 * atr) return { setup: "breakout", side: 1, zone: z, stop: z.lo - 0.25 * atr };
    if (prev >= z.lo && c < z.lo - 0.25 * atr) return { setup: "breakdown", side: -1, zone: z, stop: z.hi + 0.25 * atr };
  }
  return null;
}
/** Simple named patterns from the latest swings. Names describe shape, not a forecast. */
export function patterns(points, atr, price) {
  const H = points.filter((p) => p.side > 0).slice(-3), L = points.filter((p) => p.side < 0).slice(-3), out = [];
  if (H.length < 3 || L.length < 3) return out;
  const up = (a) => a[2].px > a[1].px && a[1].px > a[0].px, down = (a) => a[2].px < a[1].px && a[1].px < a[0].px, flat = (a) => Math.max(...a.map((p) => p.px)) - Math.min(...a.map((p) => p.px)) < 0.6 * atr;
  if (up(H) && up(L)) out.push("uptrend: higher highs and higher lows");
  if (down(H) && down(L)) out.push("downtrend: lower highs and lower lows");
  if (down(H) && up(L)) out.push("symmetrical triangle: range is tightening");
  if (flat(H) && up(L)) out.push("ascending triangle: flat highs, rising lows");
  if (down(H) && flat(L)) out.push("descending triangle: falling highs, flat lows");
  if (flat(H) && flat(L)) out.push("range: flat highs and flat lows");
  const between = (a, set) => set.filter((p) => p.i > a[1].i && p.i < a[2].i);
  if (Math.abs(H[2].px - H[1].px) < 0.4 * atr) { const m = between(H, L); if (m.length && H[2].px - Math.min(...m.map((p) => p.px)) > 1.5 * atr) out.push(`double top near ${H[2].px}${price < Math.min(...m.map((p) => p.px)) ? ", confirmed" : ", not confirmed"}`); }
  if (Math.abs(L[2].px - L[1].px) < 0.4 * atr) { const m = between(L, H); if (m.length && Math.max(...m.map((p) => p.px)) - L[2].px > 1.5 * atr) out.push(`double bottom near ${L[2].px}${price > Math.max(...m.map((p) => p.px)) ? ", confirmed" : ", not confirmed"}`); }
  return out;
}
/** Everything the chart agent and the page need for one timeframe. Closed bars only. */
export function read(b) {
  const w = b.slice(-LOOKBACK), n = w.length, atr = atrs(w).at(-1), sw = swings(w), price = w.at(-1)[4];
  const all = zones(sw, atr).filter((z) => z.touches >= 2).map((z) => ({ lo: z.lo, hi: z.hi, touches: z.touches, barsSinceTouch: n - 1 - z.last, distanceAtr: Math.round(((z.lo + z.hi) / 2 - price) / atr * 10) / 10, kind: z.lo > price ? "resistance" : z.hi < price ? "support" : "price is inside" }));
  const near = all.sort((a, c) => Math.abs(a.distanceAtr) - Math.abs(c.distanceAtr)), recent = [];
  for (let i = Math.max(1, n - 12); i < n; i++) {
    const s = setupAt(w[i - 1][4], w[i], zones(sw.filter((p) => p.i + SWING < i), atr), atr);
    if (s) recent.push({ setup: s.setup, barsAgo: n - 1 - i, zone: [s.zone.lo, s.zone.hi], touches: s.zone.touches });
  }
  return { price, atr, atrPct: Math.round((atr / price) * 1e4) / 100, supports: near.filter((z) => z.kind === "support").slice(0, 4), resistances: near.filter((z) => z.kind === "resistance").slice(0, 4), inside: near.filter((z) => z.kind === "price is inside"), recent, patterns: patterns(sw, atr, price) };
}
/** The freshest setup at a zone on 1 h or 4 h candles, for the scan of every market. Only with room for 2 times the risk before the next zone.
 * The score only sorts the list. Our backtests found no edge in these setups alone. */
export function chance(h, h4) {
  const trend = h4.length >= 50 ? Math.sign(h4.at(-1)[4] - h4.slice(-50).reduce((s, r) => s + r[4], 0) / 50) : 0; let top = null;
  for (const [tf, b, old] of [["1h", h, 3], ["4h", h4, 1]]) {
    if (b.length < 100) continue;
    const r = read(b);
    for (const s of r.recent.filter((x) => x.barsAgo <= old)) {
      const side = ["bounce", "breakout"].includes(s.setup) ? 1 : -1, risk = Math.max(side > 0 ? r.price - s.zone[0] + 0.5 * r.atr : s.zone[1] - r.price + 0.5 * r.atr, 0.011 * r.price); // costs need a stop at least 1.1% away
      const next = side > 0 ? Math.min(...r.resistances.map((z) => z.lo)) : Math.max(...r.supports.map((z) => z.hi)), room = Number.isFinite(next) ? (side * (next - r.price)) / risk : null;
      if ((side > 0 ? r.price <= s.zone[0] : r.price >= s.zone[1]) || (room !== null && room < 2)) continue;
      const score = Math.min(s.touches, 6) + (tf === "4h" ? 3 : 0) + (trend === side ? 2 : trend === -side ? -2 : 0) - s.barsAgo;
      if (!top || score > top.score) top = { tf, setup: s.setup, side, zone: s.zone, touches: s.touches, barsAgo: s.barsAgo, withTrend4h: trend === side, roomInRisks: room === null ? "no zone ahead" : Math.round(room * 10) / 10, score };
    }
  }
  return top;
}
/** How strongly market `a` moves with market `b`: correlation, and the usual move of `a` when `b` moves 1%. Hourly bars, compared in steps of `step` hours over the last `days` days. */
export function link(a, b, days = 30, step = 4) {
  const H = 36e5, other = new Map(b.map((r) => [r[0], r[4]])), own = new Map(a.map((r) => [r[0], r[4]])), from = (a.at(-1)?.[0] ?? 0) - days * 24 * H, x = [], y = [];
  for (const [t, c] of own) { const o = t - step * H; if (t > from && (t / H) % step === 0 && own.has(o) && other.has(t) && other.has(o)) { x.push(Math.log(c / own.get(o))); y.push(Math.log(other.get(t) / other.get(o))); } }
  if (x.length < 40) return null;
  const mean = (l) => l.reduce((s, v) => s + v, 0) / l.length, mx = mean(x), my = mean(y); let xy = 0, xx = 0, yy = 0;
  x.forEach((v, i) => { xy += (v - mx) * (y[i] - my); xx += (v - mx) ** 2; yy += (y[i] - my) ** 2; });
  return xx && yy ? { correlation: xy / Math.sqrt(xx * yy), beta: xy / yy } : null;
}
