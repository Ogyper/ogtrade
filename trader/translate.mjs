// Turkish for the agents' own words. A small model translates each text once, the result is kept in tr.json. It never changes the record and has no tools.
import { TR } from "./tr.mjs";

const SKIP = new Set(["source", "url", "type", "state", "version", "team", "label", "names", "rule", "coin", "coins", "stop", "messages"]);
const FIRST = /^(text|message|thesis|wrongIf|reason|why|what|title|mood|summary|watch|name|structure)$/; // what the page shows without a click comes first
/** Every English sentence the page can show, newest and most visible first, without the fixed texts. */
export function texts(view) {
  const now = new Set(), later = new Set();
  const walk = (x, key, deep) => {
    if (typeof x === "string") { if (/[a-z]{2}[^a-z]+[a-z]{2}/i.test(x) && !/^https?:/.test(x) && !Object.hasOwn(TR, x)) (FIRST.test(key) && !deep ? now : later).add(x); }
    else if (Array.isArray(x)) for (const v of key === "chat" ? [...x].reverse() : x) walk(v, key, deep);
    else if (x && typeof x === "object") for (const k in x) if (!SKIP.has(k)) walk(x[k], k, deep || k === "data");
  };
  walk(view, "", false);
  return [...now, ...[...later].filter((s) => !now.has(s))];
}
/** The next texts to send together: at most `size` characters, but always one. */
export function batch(list, size = 5000) { let n = 0; return list.filter((s, i) => (n += s.length) <= size || i === 0).slice(0, 40); }
const numbers = (s) => (s.match(/\d+/g) ?? []).sort().join();
/** Keeps an answer only when it is there and holds exactly the same numbers. A wrong price is worse than an English sentence. */
export function accept(sent, answer) {
  const out = {};
  for (const a of Array.isArray(answer) ? answer : []) { const s = sent[a?.n]; if (s !== undefined && typeof a.tr === "string" && a.tr.trim() && numbers(a.tr) === numbers(s)) out[s] = a.tr; }
  return out;
}
