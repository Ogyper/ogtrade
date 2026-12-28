import assert from "node:assert/strict";
import { test } from "node:test";
import { gaps, play, sweeps } from "./smc.mjs";

const flat = (n) => Array.from({ length: n }, (_, i) => [i * 36e5, 100, 101, 99, 100]);

test("a gap is found, waits for the price, and pays 2R", () => {
  const b = [...flat(310), [0, 100, 110, 100, 110], [0, 110, 112, 107, 111], [0, 111, 112, 103, 105], [0, 105, 200, 105, 190], ...flat(80)];
  const g = gaps(b.slice(0, 312)); // hole between 101 and 107
  assert.deepEqual(g, [{ i: 311, side: 1, limit: 104, stop: 100 }]);
  assert.equal(play(b, g[0], 0).r, 2);
  assert.equal(play(b.map((x, i) => (i === 312 ? [0, 111, 112, 99, 105] : x)), g[0], 0).r, -1);
});
test("a sweep needs a close back inside, and an old swing counts once", () => {
  const b = flat(400); b[330] = [0, 100, 101, 95, 100]; b[350] = [0, 100, 101, 94, 100]; b[370] = [0, 100, 101, 94.5, 100];
  assert.deepEqual(sweeps(b).map((s) => [s.i, s.side]), [[350, 1]]);
  b[350] = [0, 100, 101, 94, 94.5]; assert.equal(sweeps(b).some((s) => s.i === 350), false);
});
test("signals never look ahead", () => {
  let x = 100, s = 5; const r = () => ((s = (s * 48271) % 2147483647) / 2147483647) - 0.5;
  const b = Array.from({ length: 900 }, (_, i) => { const o = x, c = (x += r() * 2); return [i, o, Math.max(o, c) + 0.3 + r() * 0.5, Math.min(o, c) - 0.3 - r() * 0.5, c]; });
  for (const f of [gaps, sweeps]) { const full = f(b); assert.ok(full.length > 5); for (const n of [500, 640, 777]) assert.deepEqual(f(b.slice(0, n)), full.filter((g) => g.i < n)); }
});
