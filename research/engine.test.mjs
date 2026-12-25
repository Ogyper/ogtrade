// node --test research/engine.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { RULES, run, sizes, stats } from "./engine.mjs";

let seed = 5; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const bars = []; let p = 100;
for (let i = 0; i < 2000; i++) { const o = p; p *= 1 + (rnd() - 0.5) * 0.02; bars.push([i * 36e5, o, Math.max(o, p) * 1.002, Math.min(o, p) * 0.998, p]); }

test("no look-ahead: signals and sizes up to bar i do not depend on later bars", () => {
  const cut = bars.map((b, i) => (i > 1500 ? [b[0], 1, 1e6, 1e-6, 5] : b));
  for (const f of [...Object.values(RULES), sizes]) assert.deepEqual(f(cut).slice(0, 1501), f(bars).slice(0, 1501));
});
test("a signal earns the next bar, not its own", () => {
  const b = [[0, 1, 1, 1, 100], [1, 1, 1, 1, 110], [2, 1, 1, 1, 121], [3, 1, 1, 1, 121]];
  const r = run(b, [0, 1, 0, 0], [1, 1, 1, 1], 0).ret;
  assert.equal(r[0], 0); assert.ok(Math.abs(r[1] - 0.1) < 1e-4); assert.equal(r[2], 0);
});
test("a flip pays cost on both sides, and a short earns a fall", () => {
  const b = [[0, 1, 1, 1, 100], [1, 1, 1, 1, 100], [2, 1, 1, 1, 90]];
  const r = run(b, [1, -1, -1], [1, 1, 1], 0.001);
  assert.ok(Math.abs(r.turnover - 3) < 1e-9); assert.ok(Math.abs(r.ret[1] - (0.1 - 0.002)) < 1e-9);
});
test("drawdown", () => assert.ok(Math.abs(stats([0.1, -0.5, 0.1]).dd - 0.5) < 1e-9));
