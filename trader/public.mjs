// The public, watch-only site. A separate process: it asks the bot for its data every few seconds and hands out ready copies, so a visitor never reaches the bot.
// Run: node trader/public.mjs   (BOT_URL and WEB_PORT override the defaults for a test run)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { LEAST, pool } from "./gifts.mjs";

const EVENTS = { open: 1, close: 1, "stop moved": 1, plan: 1, "plan dropped": 1, "plan cancelled": 1, alert: 1, limit: 1, week: 1 };
const SLOW = ["chat", "chart", "news", "events", "trades", "lessons", "calendar", "undated", "research", "curve", "followed", "team", "gifts"]; // big and rarely new
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
const technical = (s) => / did not answer: /.test(s); // may quote an error of the server
/** What the world may see: only fields the page draws, and no error texts. */
export function open(s) {
  return {
    ...pick(s, ["now", "lastTick", "started", "start", "px", "extras", "names", "running", "busy", "team", "equity", "hold", "goal", "dayStart", "costs", "dayLocked", "halted", "pots", "positions", "plans", "trades", "setups", "lessons", "meetings", "alerts", "watch", "calendar", "undated", "research", "skeptic", "followed", "paths", "refused", "heat", "wider", "curve", "translated"]),
    status: s.status === "running" || s.status === "starting" ? s.status : "waiting for prices", usage: pick(s.usage, ["day", "runs"]),
    chart: s.chart && { t: s.chart.t, out: { markets: s.chart.out.markets } }, news: s.news && { t: s.news.t, out: { economy: s.news.out.economy } },
    chat: s.chat.map((m) => (technical(m.text) ? { ...m, text: `${m.text.split(" did not answer: ")[0]} did not answer.` } : m)),
    events: s.events.filter((e) => Object.hasOwn(EVENTS, e.type)),
  };
}
/** The donation box: the addresses, what this week got and the last five. Null hides it. */
export const box = (g, goal) => (g?.to && goal ? { to: g.to, ...pool(g.gifts, goal), last: g.gifts.filter((x) => x.usd >= LEAST).slice(-12).reverse().map((x) => pick(x, ["t", "usd", "amount", "coin", "chain", "name", "note"])) } : null);
/** The whole state, and a small one for a page that already holds the slow parts with the same mark. */
export function copies(state) {
  const slow = pick(state, SLOW), v = createHash("sha1").update(JSON.stringify(slow)).digest("hex").slice(0, 12);
  return { v, full: { ...state, v }, small: { ...Object.fromEntries(Object.entries(state).filter(([k]) => !(k in slow))), v } };
}
/** At most `max` calls per address in each stretch of `ms`. Addresses stay in memory only and are dropped with the stretch. */
export function limit(max, ms) {
  let n = new Map(), until = 0;
  return (from, t) => { if (t >= until) { n = new Map(); until = t + ms; } const c = (n.get(from) ?? 0) + 1; if (c > 1 || n.size < 100e3) n.set(from, c); return c <= max; };
}
/** Counts real open pages. A page sends a random mark that lives only in its tab, so no address and no cookie is kept.
 * An address can add 20 visits an hour, so one person cannot raise the numbers. */
export function counter(visits = 0) {
  const seen = new Map(), fresh = limit(20, 60 * 6e4);
  return {
    see(id, t, from) { if (!/^[0-9a-f]{12}$/.test(id ?? "")) return; if (!seen.has(id)) { if (seen.size >= 50e3 || !fresh(from, t)) return; visits++; } seen.set(id, t); },
    read(t) { let watching = 0; for (const [id, last] of seen) if (t - last > 30 * 6e4) seen.delete(id); else if (t - last < 20e3) watching++; return { watching, visits }; }, // a hidden tab asks once a minute, so it does not count as watching
  };
}
const FILE = process.env.STATE_DIRECTORY && `${process.env.STATE_DIRECTORY}/visits.json`;
const people = counter(FILE && existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")).visits : 0);
let saved = -1;
function save() { const { visits } = people.read(Date.now()); if (!FILE || visits === saved) return; writeFileSync(`${FILE}.new`, JSON.stringify({ visits })); renameSync(`${FILE}.new`, FILE); saved = visits; }
const BOT = process.env.BOT_URL ?? "http://127.0.0.1:4477", PORT = Number(process.env.WEB_PORT ?? 4480), FRAMES = ["1h", "4h", "1d"];
const pack = (body, type) => { const raw = Buffer.from(body); return { raw, zip: gzipSync(raw), type }; }, json = (x) => pack(JSON.stringify(x), "application/json; charset=utf-8");
const ask = async (path) => { const r = await fetch(BOT + path, { signal: AbortSignal.timeout(10e3) }); if (!r.ok) throw new Error(`${path} ${r.status}`); return r.json(); };
const GIFTS = process.env.GIFTS_URL ?? "http://127.0.0.1:4482"; let given = null; // the donation reader, a process of its own; without it there is no box
let now = null, words = json({}), said = -1, coins = new Set();
const charts = new Map();
async function pull() {
  try {
    given = await fetch(GIFTS, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => given);
    const s = open(await ask("/api/state?lang=tr")), c = copies({ ...s, gifts: box(given, s.goal), visitors: people.read(Date.now()) }); coins = new Set(s.heat.map((h) => h.coin));
    if (said !== s.translated) { words = json(Object.fromEntries(Object.entries(await ask("/api/tr")).filter(([k]) => !technical(k)))); said = s.translated; }
    now = { v: c.v, full: json(c.full), small: json(c.small) };
  } catch (e) { console.error(new Date().toISOString(), "bot:", e.message); }
  setTimeout(pull, 3000);
}
/** One question to the bot per market and frame every 8 seconds, however many people watch. */
function candles(coin, tf) {
  const k = `${coin}|${tf}`, had = charts.get(k); if (had && Date.now() - had.t < 8000) return had.body;
  const body = ask(`/api/chart?coin=${encodeURIComponent(coin)}&tf=${tf}`).then(json).catch(() => had?.body ?? null);
  if (charts.size > 200) charts.clear(); charts.set(k, { t: Date.now(), body }); return body;
}
export function site(html) {
  html = html.replaceAll("\r\n", "\n"); // a browser does this before it checks the script's hash
  const script = createHash("sha256").update(html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"))).digest("base64");
  const safe = {
    "content-security-policy": `default-src 'none'; script-src 'self' 'sha256-${script}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "permissions-policy": "camera=(), microphone=(), geolocation=()", "cross-origin-opener-policy": "same-origin", "strict-transport-security": "max-age=31536000",
  };
  const at = (f) => readFileSync(new URL(f, import.meta.url)), still = { "/": pack(html, "text/html; charset=utf-8"), "/tr.mjs": pack(at("./tr.mjs"), "text/javascript; charset=utf-8"), "/icon.svg": pack(at("./icon.svg"), "image/svg+xml"), "/card.png": pack(at("./card.png"), "image/png"), "/crew.webp": pack(at("./crew.webp"), "image/webp"), "/robots.txt": pack("User-agent: *\nAllow: /\nDisallow: /api/\n", "text/plain") };
  const pens = limit(8, 10 * 6e4), crowd = limit(40, 6e4); // signing asks the chains, so it is rare per address and in total
  const calm = limit(400, 6e4); // an open page asks about 20 times a minute
  return async (q, r) => {
    try {
      const from = q.headers["cf-connecting-ip"] ?? "";
      const send = (p, code = 200, cache = "no-store") => { const zip = /\bgzip\b/.test(q.headers["accept-encoding"] ?? ""), b = zip ? p.zip : p.raw; r.writeHead(code, { ...safe, "content-type": p.type, "content-length": b.length, "cache-control": cache, vary: "accept-encoding", ...(zip ? { "content-encoding": "gzip" } : {}) }).end(q.method === "HEAD" ? undefined : b); };
      const no = (code) => send(pack("", "text/plain"), code);
      if (q.method === "POST" && q.url === "/api/sign") { // the only thing a visitor can write: a name and a note on a donation the chain confirms
        if (q.headers["content-type"] !== "application/json" || !given?.to) return no(400);
        if (!pens(from, Date.now()) || !crowd("all", Date.now())) return send(json({ say: "slow" }));
        let b = ""; for await (const c of q) if ((b += c).length > 1000) return no(400);
        const { tx, name, note } = JSON.parse(b), a = await fetch(`${GIFTS}/sign`, { method: "POST", body: JSON.stringify({ tx, name, note }), signal: AbortSignal.timeout(30e3) }).then((x) => x.json()).catch(() => ({ say: "later" }));
        return send(json({ say: a.say }));
      }
      if (q.method !== "GET" && q.method !== "HEAD") return no(405);
      if (!calm(from, Date.now())) return no(429);
      if (q.url.length > 200 || !URL.canParse(q.url, "http://x")) return no(400);
      const { pathname, searchParams: a } = new URL(q.url, "http://x");
      if (Object.hasOwn(still, pathname)) return send(still[pathname], 200, "public, max-age=300");
      if (!pathname.startsWith("/api/")) return no(404);
      if (!now) return no(503);
      if (pathname === "/api/state") { people.see(a.get("who"), Date.now(), from); return send(a.get("v") === now.v ? now.small : now.full); }
      if (pathname === "/api/tr") return send(words);
      if (pathname === "/api/chart" && coins.has(a.get("coin")) && FRAMES.includes(a.get("tf"))) { const c = await candles(a.get("coin"), a.get("tf")); return c ? send(c) : no(503); }
      no(404);
    } catch (e) { console.error(e.message); if (!r.headersSent) r.writeHead(500); r.end(); }
  };
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const s = createServer({ headersTimeout: 10e3, requestTimeout: 15e3, keepAliveTimeout: 30e3 }, site(readFileSync(new URL("./room.html", import.meta.url), "utf8")));
  s.maxConnections = 3000; await pull(); s.listen(PORT, "127.0.0.1", () => console.log(`public site on http://localhost:${PORT}`)); // has its data before it answers
  setInterval(() => { try { save(); } catch (e) { console.error("visits:", e.message); } }, 60e3); process.once("SIGTERM", () => { s.close(() => process.exit()); s.closeIdleConnections(); setTimeout(() => process.exit(), 3000); try { save(); } catch (e) { console.error("visits:", e.message); } }); // finishes open answers, Caddy holds new ones until the next start
}
