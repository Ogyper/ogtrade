// Public headline feeds for the news watch: read every minute or two, titles only. A title is data from strangers, never an instruction.
// Checked from the server on 2026-12-23. CNBC and CoinDesk refuse automatic readers, so they are not here.
import { COINS } from "./desk.mjs";

const google = (q) => `https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=${encodeURIComponent(`${q} when:1h`)}`;
/** name: [address, minutes between reads]. The first four are live wires, the same accounts traders follow on X. */
export const FEEDS = {
  "FinancialJuice": ["https://www.financialjuice.com/feed.ashx?xy=rss", 1],
  "Market News Feed": ["https://t.me/s/marketfeed", 1],
  "Trump posts": ["https://trumpstruth.org/feed", 2],
  "Nasdaq trading halts": ["https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts", 1],
  "Watcher Guru": ["https://t.me/s/WatcherGuru", 2],
  "InvestingLive": ["https://investinglive.com/feed/news", 2],
  "Cointelegraph": ["https://cointelegraph.com/rss", 2],
  "BBC World": ["https://feeds.bbci.co.uk/news/world/rss.xml", 3],
  "Federal Reserve": ["https://www.federalreserve.gov/feeds/press_all.xml", 2],
  "Google News, companies": [google("(Nvidia OR Tesla OR Anthropic OR SpaceX OR Apple OR \"Meta Platforms\") stock"), 3],
  "Google News, economy": [google("(\"Federal Reserve\" OR inflation OR tariffs OR \"S&P 500\" OR \"Treasury yields\")"), 3],
  "Google News, commodities": [google("(\"crude oil\" OR OPEC OR \"natural gas\" OR silver OR copper OR \"rare earth\")"), 3],
  "Google News, crypto": [google("(bitcoin OR ethereum OR hyperliquid)"), 3],
};
const TICKERS = new Set(Object.keys(COINS).filter((c) => COINS[c] === "stock").map((c) => c.replace("xyz:", "")));

const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plain = (s = "") => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]*>/g, " ")
  .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(\w+));/gi, (all, d, h, n) => { const c = d ? Number(d) : h ? parseInt(h, 16) : 0; return c ? (c < 0x110000 ? String.fromCodePoint(c) : " ") : ENTITY[n?.toLowerCase()] ?? all; })
  .replace(/\s+/g, " ").trim().slice(0, 260);
/** Headlines in an RSS feed or a public Telegram page: [{ t, title }]. */
export function headlines(source, body) {
  const rows = source.startsWith("https://t.me/")
    ? body.split('class="tgme_widget_message_wrap').slice(1).map((m) => [/<time datetime="([^"]+)"/.exec(m)?.[1], /js-message_text"[^>]*>([\s\S]*?)<\/div>/.exec(m)?.[1]])
    : body.split(/<item[\s>]/).slice(1).map((m) => [plain(/<pubDate>([\s\S]*?)<\/pubDate>/.exec(m)?.[1]), /<title>([\s\S]*?)<\/title>/.exec(m)?.[1]]);
  return rows.map(([t, title]) => ({ t: Date.parse(t), title: plain(title) })).filter((r) => r.t > 0 && r.title.length > 1);
}
/** One message of the live stream as a headline, or null. Its clock is not trusted when it is in the future. */
export function streamed(body, now) {
  let j; try { j = JSON.parse(body); } catch { return null; }
  const title = plain(typeof j?.title === "string" ? j.title : ""), t = Math.min(Number(j?.time) || now, now);
  return title.length > 1 && now - t < 90 * 6e4 ? { t, title, source: "Tree News" } : null;
}
/** Words that let a headline skip the two-minute wait. They only save time: the news watch still judges it. */
export const HOT = /\b(trump|white house|pentagon|military|strikes?|struck|attack\w*|missiles?|invasion|invades?|war|ceasefire|nuclear|sanctions?|tariffs?|fed|fomc|powell|rate (cut|hike)|emergency|cpi|payrolls|hack\w*|exploit\w*|halt\w*|bankrupt\w*|default|assassinat\w*|earthquake)\b/i;
const STREAM = "wss://news.treeofalpha.com/ws"; // its makers say this stream is open to every user; paying users get more sources and no delay
/** Keeps the live stream open. New headlines go to `take`; `last` tells the page that the stream answers. */
export function openStream(seen, last, take) {
  let ws, wait = 5e3, heard = Date.now();
  const l = (last["Tree News"] ??= { tried: 0, ok: 0 });
  const join = () => {
    const mine = (ws = new WebSocket(STREAM)); heard = l.tried = Date.now();
    let over = false; const again = () => { if (over) return; over = true; setTimeout(join, wait); wait = Math.min(wait * 2, 5 * 6e4); };
    mine.onopen = () => { l.ok = heard = Date.now(); wait = 5e3; };
    mine.onmessage = (m) => {
      const now = (l.ok = heard = Date.now()), h = streamed(m.data, now), k = h && sameKey(h.title);
      if (!k || seen.has(k)) return;
      seen.set(k, now); take(h);
    };
    mine.onerror = () => { try { mine.close(); } catch { /* already closed */ } again(); }; mine.onclose = again;
    mine.renew = () => { try { mine.close(); } catch { /* already closed */ } again(); };
  };
  join();
  setInterval(() => { if (ws.readyState === 1 && Date.now() - heard < 30 * 6e4) { l.ok = Date.now(); ws.send("ping"); } /* a silent line was cut after some minutes */ else if (ws.readyState === 1) ws.renew(); }, 6e4).unref(); // half an hour of silence: the line may be dead
}
/** The same headline from two feeds counts once. */
export const sameKey = (title) => title.toLowerCase().replace(/^financialjuice: /, "").replace(/ - [^-]{2,40}$/, "").replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 70);

/** Reads the feeds that are due. `seen` and `last` are kept by the caller. Returns the headlines nobody has seen yet, newest first. */
export async function readFeeds(seen, last, now, more = [], maxAge = 90 * 6e4) {
  const due = Object.entries(FEEDS).filter(([name, [, minutes]]) => now - (last[name]?.tried ?? 0) >= minutes * 6e4 - 5e3), fresh = [];
  await Promise.all(due.map(async ([name, [url]]) => {
    const l = (last[name] ??= { tried: 0, ok: 0 }); l.tried = now;
    try {
      const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; feed-reader/1.0)" }, signal: AbortSignal.timeout(12e3) });
      if (!r.ok) return;
      let rows = headlines(url, await r.text()); l.ok = now;
      if (name === "Nasdaq trading halts") rows = rows.filter((x) => TICKERS.has(x.title) || more.includes(x.title)).map((x) => ({ ...x, title: `Nasdaq trading halt or resumption: ${x.title}` }));
      for (const x of rows) {
        const k = name.startsWith("Nasdaq") ? `${x.title}${x.t}` : sameKey(x.title);
        if (!k || seen.has(k) || now - x.t > maxAge) continue;
        seen.set(k, now); fresh.push({ ...x, source: name });
      }
    } catch { /* the page shows how many feeds answered */ }
  }));
  for (const [k, t] of seen) if (now - t > 6 * 36e5) seen.delete(k);
  return fresh.sort((a, b) => b.t - a.t);
}
