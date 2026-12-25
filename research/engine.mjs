// Rules and accounting from PLAN.md. Pure functions over hourly bars [ms, o, h, l, c].
export const COST = { crypto: 0.00065, stock: 0.0011, longFundingYear: 0.1 };
const HOURS_YEAR = 8760, VOL_TARGET = 0.2, MAX_LEV = 2;

function breakout(b, inN, outN) {
  const pos = []; let p = 0;
  for (let i = 0; i < b.length; i++) {
    if (i < inN) { pos.push(0); continue; }
    let hi = -Infinity, lo = Infinity, xhi = -Infinity, xlo = Infinity;
    for (let j = i - inN; j < i; j++) { hi = Math.max(hi, b[j][2]); lo = Math.min(lo, b[j][3]); if (j >= i - outN) { xhi = Math.max(xhi, b[j][2]); xlo = Math.min(xlo, b[j][3]); } }
    const c = b[i][4];
    if (p > 0 && c < xlo) p = 0;
    if (p < 0 && c > xhi) p = 0;
    if (c > hi) p = 1; else if (c < lo) p = -1;
    pos.push(p);
  }
  return pos;
}
function blend(b) {
  let last = 0;
  return b.map((r, i) => {
    if (i < 28 * 24) return 0;
    if (i % 4 === 0) last = [1, 3, 7, 14, 28].reduce((s, d) => s + Math.sign(r[4] - b[i - d * 24][4]), 0) / 5;
    return last;
  });
}
function dip(b) {
  const pos = []; let since = -1, long = 0;
  for (let i = 0; i < b.length; i++) {
    long += b[i][4]; if (i >= 720) long -= b[i - 720][4];
    if (i < 720) { pos.push(0); continue; }
    let m = 0, v = 0;
    for (let j = i - 23; j <= i; j++) m += b[j][4] / 24;
    for (let j = i - 23; j <= i; j++) v += (b[j][4] - m) ** 2 / 24;
    const c = b[i][4];
    if (since >= 0 && (c >= m || i - since >= 24)) since = -1;
    else if (since < 0 && c < m - 2.5 * Math.sqrt(v) && c > long / 720) since = i;
    pos.push(since >= 0 ? 1 : 0);
  }
  return pos;
}
export const RULES = {
  R1: (b) => breakout(b, 6, 3), R2: (b) => breakout(b, 24, 12), R3: (b) => breakout(b, 120, 60), R4: (b) => breakout(b, 480, 240),
  R5: blend, R6: (b) => blend(b).map((x) => Math.max(0, x)), R7: dip,
};
export const hold = (b) => b.map((_, i) => (i < 672 ? 0 : 1));

/** Leverage that targets 20% yearly volatility, from returns up to and including bar i. */
export function sizes(b) {
  const out = [], r = b.map((x, i) => (i ? Math.log(x[4] / b[i - 1][4]) : 0)); let s = 0;
  for (let i = 0; i < b.length; i++) {
    s += r[i] ** 2; if (i >= 720) s -= r[i - 720] ** 2;
    const n = Math.min(i, 720);
    out.push(n < 120 ? 0 : Math.min(MAX_LEV, VOL_TARGET / Math.sqrt((Math.max(s, 1e-12) / n) * HOURS_YEAR)));
  }
  return out;
}

/** Hourly net returns. `sig` is known at the close of bar t and earns bar t+1. */
export function run(b, sig, size, cost, from = 0, to = b.length) {
  const ret = []; let held = 0, turnover = 0, trades = 0;
  for (let i = Math.max(1, from); i < to; i++) {
    const want = sig[i - 1] * size[i - 1];
    let fee = 0;
    if (Math.sign(want) !== Math.sign(held) || Math.abs(want - held) > 0.2 * size[i - 1]) {
      const d = Math.abs(want - held); fee = d * cost; turnover += d;
      if (Math.sign(want) !== Math.sign(held) && want !== 0) trades++;
      held = want;
    }
    ret.push(held * (b[i][4] / b[i - 1][4] - 1) - fee - (Math.max(0, held) * COST.longFundingYear) / HOURS_YEAR);
  }
  return { ret, turnover, trades };
}

export function stats(ret) {
  const n = ret.length, m = ret.reduce((a, x) => a + x, 0) / n, sd = Math.sqrt(ret.reduce((a, x) => a + (x - m) ** 2, 0) / n);
  let eq = 1, peak = 1, dd = 0;
  for (const x of ret) { eq *= 1 + x; peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); }
  return { sharpe: sd ? (m / sd) * Math.sqrt(HOURS_YEAR) : 0, year: eq ** (HOURS_YEAR / n) - 1, total: eq - 1, dd };
}
