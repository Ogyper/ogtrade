// Which markets move together, so that one piece of news finds its whole sector and one idea is not bought five times. Pure.
// Tickers without the exchange prefix, checked against Hyperliquid on 2026-12-25. A ticker that is not listed any more does no harm. Every crypto coin is in "crypto".
const MAP = {
  "chips": "NVDA INTC AMD MU SNDK SKHX SKHY TSM SMSN KIOXIA MRVL ARM ASML AVGO QCOM AMAT LRCX CBRS SMH SOXL SOXS DRAM MUU SNXX GIGADEV CXMT UMC CAMBRICON AMEC ADVANTEST IBIDEN WDC STX",
  "AI and cloud": "ANT OPENAI MSFT GOOGL AMZN ORCL CRWV NBIS IREN PLTR MINIMAX ZHIPU SMCI DELL NCLD SHAZ",
  "big tech": "AAPL MSFT GOOGL AMZN META NFLX MAGS",
  "software and internet": "NOW SNOW ACN IBM APP U RBLX ZM RDDT EBAY MELI PANW CRWD NET",
  "optics": "LITE COHR AAOI GLW LYTE NOK",
  "oil and gas": "CL BRENTOIL NATGAS HO XLE CVX",
  "power and nuclear": "GEV BE URNM",
  "precious metals": "GOLD SILVER PLATINUM PALLADIUM PAXG",
  "industrial metals and rare earths": "COPPER USAR",
  "space and defence": "SPCX RKLB ANDURIL PLTR",
  "robots": "UNITREE BOT",
  "cars": "TSLA RIVN HYUNDAI",
  "crypto stocks": "COIN HOOD MSTR CRCL STRC BMNR PURRDAT WULF",
  "banks and finance": "KRE BX ICE NU HOOD",
  "health": "LLY HIMS MRNA XBI TWST",
  "consumer and games": "COST GME DKNG TTWO SHEIN",
  "China": "BABA TENCENT KSTR MINIMAX ZHIPU CXMT GIGADEV UNITREE SHEIN CAMBRICON AMEC",
  "Korea": "EWY KORU KR200 HYUNDAI SMSN SKHX SKHY",
  "Japan": "EWJ JP225 SOFTBANK KIOXIA ADVANTEST IBIDEN",
  "India": "NIFTY RELIANCE JIO",
  "US index": "SP500 XYZ100 TQQQ",
  "currencies": "EUR GBP JPY",
  "crypto": "PURRDAT BMNR",
};
const BY = Object.fromEntries(Object.entries(MAP).map(([name, l]) => [name, new Set(l.split(" "))]));
export const SECTORS = Object.keys(MAP), PER_SECTOR = 2;
/** Funds that rise when their sector falls. */
const INVERSE = new Set(["xyz:SOXS"]);

export function sectorsOf(coin) {
  const s = coin.replace("xyz:", ""), out = SECTORS.filter((n) => BY[n].has(s) && !(n === "crypto" && !coin.startsWith("xyz:")));
  return coin.startsWith("xyz:") ? out : [...out, "crypto"];
}
const way = (p) => (INVERSE.has(p.coin) ? -p.side : p.side);
/** The sector in which `held` already has two other markets in the same direction, or null. Several pots in one market count once. */
export function crowded(p, held) {
  return sectorsOf(p.coin).find((n) => new Set(held.filter((h) => h.coin !== p.coin && way(h) === way(p) && sectorsOf(h.coin).includes(n)).map((h) => h.coin)).size >= PER_SECTOR) ?? null;
}
/** Can the desk get in and out here? Same spread limit as at the fill. */
export const liquid = (u) => u.spreadPct !== null && u.spreadPct <= 0.15 && u.volume24hUsd >= 5e5;
/** The busiest markets of the sectors in the news, taken in turns so that each sector gets a place. */
export function fromSectors(names, universe, skip, n) {
  const rows = [...new Set((Array.isArray(names) ? names : []).filter((x) => SECTORS.includes(x)))].map((x) => Object.keys(universe).filter((c) => sectorsOf(c).includes(x) && liquid(universe[c])).sort((a, b) => universe[b].volume24hUsd - universe[a].volume24hUsd)), out = [];
  for (let i = 0; out.length < n && rows.some((r) => i < r.length); i++) for (const r of rows) if (r[i] && !skip.includes(r[i]) && !out.includes(r[i]) && out.length < n) out.push(r[i]);
  return out;
}
/** The best chart scans, newest and strongest first, not more than two of one sector in one direction. */
export function best(scans, now, n) {
  const out = [];
  for (const s of Object.values(scans).filter((x) => x.found && now - x.t < 1.5 * 36e5).sort((a, b) => b.found.score - a.found.score)) if (out.length < n && !crowded({ coin: s.coin, side: s.found.side }, out.map((x) => ({ coin: x.coin, side: x.found.side })))) out.push(s);
  return out;
}
