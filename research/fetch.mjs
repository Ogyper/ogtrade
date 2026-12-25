// Downloads the candles used by replay.mjs into data/perp. Usage: node research/fetch.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../data/perp/", import.meta.url));
mkdirSync(DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function json(url, init) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }).catch((e) => ({ ok: false, status: e.message }));
    if (r.ok) return r.json();
    if (i === 5) throw new Error(`${url} ${r.status}`);
    await sleep(3000 * (i + 1));
  }
}
const hl = (b) => json("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const save = (name, rows) => { // rows: [ms, open, high, low, close]; the running candle is dropped
  const done = rows.filter((r) => r[0] + 36e5 <= Date.now());
  let gaps = 0; for (let i = 1; i < done.length; i++) if (done[i][0] - done[i - 1][0] !== 36e5) gaps++;
  writeFileSync(DIR + name.replace(":", "_") + ".json", JSON.stringify(done));
  console.log(name, done.length, "bars, gaps", gaps, new Date(done[0][0]).toISOString().slice(0, 10));
};

for (const s of ["BTC", "ETH"]) {
  const rows = [];
  for (let t = Date.UTC(2020, 0, 1); ;) {
    const k = await json(`https://data-api.binance.vision/api/v3/klines?symbol=${s}USDT&interval=1h&limit=1000&startTime=${t}`);
    rows.push(...k.map((x) => [x[0], +x[1], +x[2], +x[3], +x[4]]));
    if (k.length < 1000) break;
    t = k.at(-1)[0] + 36e5; await sleep(100);
  }
  save(s, rows);
}
const [meta] = await hl({ type: "metaAndAssetCtxs", dex: "xyz" });
for (const u of meta.universe.filter((x) => !x.isDelisted)) {
  const c = await hl({ type: "candleSnapshot", req: { coin: u.name, interval: "1h", startTime: Date.now() - 5000 * 36e5, endTime: Date.now() } });
  if (c.length >= 4000 || u.name === "xyz:ANT") save(u.name, c.map((x) => [x.t, +x.o, +x.h, +x.l, +x.c]));
  await sleep(400);
}
