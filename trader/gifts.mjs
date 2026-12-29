// Donations that keep the desk alive. A process of its own: it reads the balance of the public donation addresses once a minute and hands the public site a list of what came in.
// It holds no key and cannot move money. The bot and the agents never see it, and a donation is never counted as profit.
// Run: GIFT_SOL=address GIFT_EVM=address node trader/gifts.mjs   (one of the two is enough)
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const SOLANA = "https://api.mainnet-beta.solana.com", SOL_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const EVM = {
  Ethereum: ["https://ethereum-rpc.publicnode.com", "ETH", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"],
  Base: ["https://mainnet.base.org", "ETH", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"],
  HyperEVM: ["https://rpc.hyperliquid.xyz/evm", "HYPE", "0xb88339CB7199b77E23DB6E890353E22632Ba630f"],
};
export const isSol = (a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a ?? ""), isEvm = (a) => /^0x[0-9a-fA-F]{40}$/.test(a ?? "");

/** One reading of one balance. More money counts once two readings in a row show it. Less money, which is the owner taking some out, counts after ten,
 * because a free chain reader sometimes answers with an old balance and the same donation would be counted twice. */
export function reading(was, amount) {
  if (!was) return { next: { at: amount }, came: 0 };
  if (amount > was.at) {
    if (was.up === undefined) return { next: { at: was.at, up: amount }, came: 0 };
    const at = Math.min(amount, was.up); return { next: { at }, came: at - was.at };
  }
  if (amount < was.at) { const low = (was.low ?? 0) + 1; return { next: low >= 10 ? { at: amount } : { at: was.at, low }, came: 0 }; }
  return { next: { at: was.at }, came: 0 };
}
/** What the donations add to the running week. A past week that fell short uses them up only if they filled the gap; the rest moves on. */
export function pool(gifts, goal) {
  let left = 0; const between = (a, b) => gifts.reduce((n, g) => n + (g.t >= a && g.t < b ? g.usd : 0), 0), saved = [];
  let from = 0;
  for (const w of goal.weeks) {
    left += between(from, w.until); from = w.until; const gap = Math.max(0, goal.need - w.made);
    if (gap && left >= gap) { left -= gap; saved.push(w.until); }
  }
  return { week: left + between(from, Infinity), saved };
}
const TEAM = /^(fable|news|news ?watch|chart|skeptic|coach|research|code|ogtrade|og|admin|owner|anonymous)$/i;
const FOUL = /n[i1]gg|f[a4]gg?[o0]t|k[i1]ke|r[e3]t[a4]rd|\brape|\bcunt|\bnazi|h[i1]tler|\bporn|\bkys\b|ch[i1]nk\b|sp[i1]c\b/i;
/** A name or a note as it may stand on the page: one plain line. Null when it holds a link, an address, a handle or a slur, because this is a tape and not free advertising. */
export function words(s, max) {
  const t = String(s ?? "").normalize("NFKC").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ").replace(/\p{M}{3,}/gu, "").replace(/\s+/g, " ").trim();
  if ([...t].length > max || /:\/\/|www\.|[@#]\w|\w\s?\.\s?(com|net|org|io|xyz|fun|app|gg|me|co|ai|win|us|dev|finance|money|link|site|online|top|vip|to)\b|\b0x[0-9a-f]{6}|[1-9A-HJ-NP-Za-km-z]{26}/iu.test(t) || FOUL.test(t)) return null;
  return t;
}
/** Puts a name on a donation that was already counted. The balance reader may have seen two at once, then the signed one is split off, so the sum never changes. False when there is nothing left to sign, null when it is under a dollar: a cent must not buy a line on the page. */
export const LEAST = 1;
export function sign(gifts, { chain, coin, amount }, name, note) {
  const i = gifts.findLastIndex((g) => !g.signed && g.chain === chain && g.coin === coin && g.amount >= amount * (1 - 1e-4)); if (i < 0) return false;
  const g = gifts[i], usd = Math.round(g.usd * Math.min(1, amount / g.amount) * 100) / 100; if (usd < LEAST) return null;
  const rest = g.amount - amount, mark = { signed: true, ...(name && { name }), ...(note && { note }) };
  if (rest <= g.amount * 1e-4) Object.assign(g, mark);
  else gifts.splice(i, 1, { ...g, amount: Number(rest.toPrecision(6)), usd: Math.round((g.usd - usd) * 100) / 100 }, { ...g, t: g.t + 1, amount: Number(amount.toPrecision(6)), usd, ...mark });
  return true;
}
/** A QR code as an SVG path, 29 squares wide. Only what an address needs: version 3, level L, mask 0, up to 53 characters. */
export function qr(text) {
  const N = 29, on = Array.from({ length: N }, () => Array(N).fill(null)), data = [...Buffer.from(text)]; if (data.length > 53) throw new Error("too long for this code");
  const bits = [..."0100", ...data.length.toString(2).padStart(8, "0"), ...data.flatMap((b) => [...b.toString(2).padStart(8, "0")]), ..."0000"]; while (bits.length % 8) bits.push("0");
  const words = []; for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let i = 0; words.length < 55; i++) words.push(i % 2 ? 17 : 236);
  const mul = (a, b) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a = (a << 1) ^ (a & 128 ? 285 : 0); } return r; };
  let gen = [1], root = 1; for (let i = 0; i < 15; i++) { const next = [...gen, 0]; gen.forEach((g, j) => (next[j + 1] ^= mul(g, root))); gen = next; root = mul(root, 2); }
  const rest = [...words, ...Array(15).fill(0)]; for (let i = 0; i < 55; i++) { const f = rest[i]; gen.forEach((g, j) => (rest[i + j] ^= mul(g, f))); }
  const square = (y, x) => { for (let a = -1; a < 8; a++) for (let b = -1; b < 8; b++) if (on[y + a]?.[x + b] !== undefined) on[y + a][x + b] = a >= 0 && a < 7 && b >= 0 && b < 7 && (a % 6 === 0 || b % 6 === 0 || (a > 1 && a < 5 && b > 1 && b < 5)); };
  square(0, 0); square(0, N - 7); square(N - 7, 0);
  for (let a = -2; a < 3; a++) for (let b = -2; b < 3; b++) on[22 + a][22 + b] = Math.max(Math.abs(a), Math.abs(b)) !== 1;
  for (let i = 8; i < N - 8; i++) on[6][i] = on[i][6] = i % 2 === 0;
  let f = 8 << 10; for (let i = 14; i > 9; i--) if (f >> i & 1) f ^= 0x537 << (i - 10); f = ((8 << 10) | f) ^ 0x5412; // level L, mask 0
  for (let i = 0; i < 15; i++) {
    const b = !!(f >> i & 1);
    on[i < 6 ? i : i < 8 ? i + 1 : N - 15 + i][8] = b; on[8][i < 8 ? N - 1 - i : i < 9 ? 7 : 14 - i] = b;
  }
  on[N - 8][8] = true;
  const stream = [...words, ...rest.slice(55)].flatMap((w) => [...w.toString(2).padStart(8, "0")].map(Number)); let n = 0, up = true;
  for (let x = N - 1; x > 0; x -= 2, up = !up) { if (x === 6) x--; for (let i = 0; i < N; i++) { const y = up ? N - 1 - i : i; for (const c of [x, x - 1]) if (on[y][c] === null) on[y][c] = !!((stream[n++] ?? 0) ^ ((y + c) % 2 === 0)); } }
  return on.flatMap((row, y) => row.map((v, x) => (v ? `M${x} ${y}h1v1h-1z` : ""))).join("");
}

const post = async (url, body) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(12e3) }); if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`); return r.json(); };
const result = (x) => { if (x?.error || x?.result === undefined) throw new Error(x?.error?.message ?? "no result"); return x.result; };
export async function solana(address) {
  const call = (method, params) => post(SOLANA, { jsonrpc: "2.0", id: 1, method, params }).then(result);
  const coin = await call("getBalance", [address]), usdc = await call("getTokenAccountsByOwner", [address, { mint: SOL_USDC }, { encoding: "jsonParsed" }]);
  return [["SOL", "Solana", coin.value / 1e9], ["USDC", "Solana", usdc.value.reduce((n, a) => n + Number(a.account.data.parsed.info.tokenAmount.amount), 0) / 1e6]];
}
export async function evm(chain, address) {
  const [url, own, usdc] = EVM[chain], call = (method, params) => post(url, { jsonrpc: "2.0", id: 1, method, params }).then(result);
  const coin = await call("eth_getBalance", [address, "latest"]), dollars = await call("eth_call", [{ to: usdc, data: "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0") }, "latest"]);
  return [[own, chain, Number(BigInt(coin)) / 1e18], ["USDC", chain, Number(BigInt(dollars)) / 1e6]];
}
/** What one transaction paid to our address, read from the chain. Null when it does not exist there or paid us nothing. */
export async function paid(chain, hash, to) {
  if (chain === "Solana") {
    const x = result(await post(SOLANA, { jsonrpc: "2.0", id: 1, method: "getTransaction", params: [hash, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }] }).then((r) => (/invalid param/i.test(r.error?.message) ? { result: null } : r))); if (!x || x.meta.err) return null;
    const i = x.transaction.message.accountKeys.findIndex((k) => k.pubkey === to), sol = i < 0 ? 0 : (x.meta.postBalances[i] - x.meta.preBalances[i]) / 1e9;
    const sum = (l) => (l ?? []).filter((b) => b.owner === to && b.mint === SOL_USDC).reduce((n, b) => n + Number(b.uiTokenAmount.amount), 0) / 1e6, usdc = sum(x.meta.postTokenBalances) - sum(x.meta.preTokenBalances);
    return usdc > 0 ? { chain, coin: "USDC", amount: usdc } : sol > 0 ? { chain, coin: "SOL", amount: sol } : null;
  }
  const [url, own, token] = EVM[chain], call = (method) => post(url, { jsonrpc: "2.0", id: 1, method, params: [hash] }).then(result), same = (a, b) => a?.toLowerCase() === b.toLowerCase();
  const done = await call("eth_getTransactionReceipt"); if (!done || done.status !== "0x1") return null;
  const usdc = done.logs.filter((l) => same(l.address, token) && l.topics[0] === "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" && same(l.topics[2], "0x" + to.slice(2).padStart(64, "0"))).reduce((n, l) => n + Number(BigInt(l.data)), 0) / 1e6;
  if (usdc > 0) return { chain, coin: "USDC", amount: usdc };
  const x = await call("eth_getTransactionByHash"), amount = same(x?.to, to) ? Number(BigInt(x.value)) / 1e18 : 0; return amount > 0 ? { chain, coin: own, amount } : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { GIFT_SOL: sol, GIFT_EVM: eth, STATE_DIRECTORY: dir = "." } = process.env, FILE = `${dir}/gifts.json`;
  if ((sol && !isSol(sol)) || (eth && !isEvm(eth)) || !(sol || eth)) { console.error("Set GIFT_SOL or GIFT_EVM to a valid public address."); process.exit(1); }
  const S = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { seen: {}, gifts: [] }; S.signed ??= [];
  const to = { ...(sol && { sol: { address: sol, qr: qr(sol) } }), ...(eth && { evm: { address: eth, qr: qr(eth) } }) };
  const look = async () => {
    const answers = await Promise.allSettled([post("https://api.hyperliquid.xyz/info", { type: "allMids" }), ...(sol ? [solana(sol)] : []), ...(eth ? Object.keys(EVM).map((c) => evm(c, eth)) : [])]);
    for (const a of answers) if (a.status === "rejected") console.error(new Date().toISOString(), a.reason.message);
    const mids = answers[0].value, usd = { USDC: 1, SOL: Number(mids?.SOL), ETH: Number(mids?.ETH), HYPE: Number(mids?.HYPE) };
    for (const [coin, chain, amount] of answers.slice(1).flatMap((a) => a.value ?? [])) {
      if (!(usd[coin] > 0) || !Number.isFinite(amount)) continue; // no price now, so the next round counts it
      const id = `${chain} ${coin} ${chain === "Solana" ? sol : eth}`, { next, came } = reading(S.seen[id], amount); S.seen[id] = next;
      if (came * usd[coin] >= 0.01) S.gifts.push({ t: Date.now(), usd: Math.round(came * usd[coin] * 100) / 100, amount: Number(came.toPrecision(6)), coin, chain });
    }
    keep();
  };
  const keep = () => { writeFileSync(`${FILE}.new`, JSON.stringify(S)); renameSync(`${FILE}.new`, FILE); };
  /** Answers with one word the page knows. */
  const claim = async ({ tx, name, note }) => {
    const who = words(name, 24), text = words(note, 90); if (who === null || text === null || TEAM.test(who)) return "words"; if (!who && !text) return "empty";
    const evmHash = String(tx).match(/0x[0-9a-f]{64}(?![0-9a-f])/i)?.[0].toLowerCase(), hash = evmHash ?? String(tx).match(/[1-9A-HJ-NP-Za-km-z]{80,90}/)?.[0]; if (!hash || !(evmHash ? eth : sol)) return "tx";
    if (S.signed.includes(hash)) return "used";
    const found = await Promise.allSettled((evmHash ? Object.keys(EVM) : ["Solana"]).map((c) => paid(c, hash, evmHash ? eth : sol))), hit = found.find((f) => f.value)?.value;
    if (!hit) return found.some((f) => f.status === "rejected") ? "later" : "tx";
    if (S.signed.includes(hash)) return "used"; // the same one, asked twice at once
    const done = sign(S.gifts, hit, who, text); if (!done) return done === null ? "small" : "later"; S.signed.push(hash); keep(); return "ok";
  };
  const again = () => look().catch((e) => console.error(new Date().toISOString(), e.message)).finally(() => setTimeout(again, 60e3)); again();
  createServer(async (q, r) => {
    const send = (x) => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(x)); if (q.method !== "POST") return send({ to, gifts: S.gifts });
    try {
      let b = ""; for await (const c of q) if ((b += c).length > 2000) return q.destroy(); const x = JSON.parse(b);
      if (q.url === "/sign") return send({ say: await claim(x) });
      if (q.url === "/hide") { const g = S.gifts.find((g) => g.t === x.t); if (g) { delete g.name; delete g.note; keep(); } return send({ hidden: !!g }); } // only from this machine: the site passes on /sign alone
      send({ say: "tx" });
    } catch (e) { console.error(new Date().toISOString(), e.message); send({ say: "later" }); }
  }).listen(Number(process.env.GIFT_PORT ?? 4482), "127.0.0.1");
}
