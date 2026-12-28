// Records the order books of the 11 markets once a minute, to test later whether price turns at big waiting orders. The bot does not read this.
// Run: node research/walls.mjs <folder> <last day, 2027-01-09>
// One file per UTC day, a gzip member every 30 minutes. A row: [time, coin, digits, bids, asks], a book: [price, dollars, price, dollars, ...], best price first.
import { appendFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { COINS } from "../trader/desk.mjs";

const MINUTE = 6e4, DIGITS = [3, 4]; // 3 digits reach far with coarse steps, 4 digits show more detail near the price
/** One side of a book: price and dollars of each level. */
export const side = (levels) => levels.flatMap((l) => [Number(l.px), Math.round(l.px * l.sz)]);

async function book(coin, nSigFigs) {
  const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "l2Book", coin, nSigFigs }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Hyperliquid ${r.status}`);
  const { time, levels: [bids, asks] } = await r.json();
  return [time, coin, nSigFigs, side(bids), side(asks)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, last] = process.argv.slice(2), end = Date.parse(`${last}T00:00Z`) + 24 * 60 * MINUTE;
  if (!dir || !(end > 0)) { console.error("Usage: node research/walls.mjs <folder> <last day>"); process.exit(1); }
  mkdirSync(dir, { recursive: true });
  let rows = [], day = "", failed = 0, flushed = Date.now();
  const flush = () => { if (rows.length) appendFileSync(`${dir}/${day}.jsonl.gz`, gzipSync(rows.map((r) => JSON.stringify(r)).join("\n") + "\n")); console.log(`saved ${rows.length} books, ${failed} failed`); rows = []; failed = 0; flushed = Date.now(); };
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { flush(); process.exit(0); });
  while (Date.now() < end) {
    const now = new Date().toISOString().slice(0, 10); if (now !== day) { flush(); day = now; }
    for (const c of Object.keys(COINS)) for (const n of DIGITS) try { rows.push(await book(c, n)); } catch { failed++; }
    if (Date.now() - flushed >= 30 * MINUTE) flush();
    await new Promise((ok) => setTimeout(ok, MINUTE - (Date.now() % MINUTE)));
  }
  flush();
}
