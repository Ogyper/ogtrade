import assert from "node:assert/strict";
import { test } from "node:test";
import { side } from "./walls.mjs";
test("a side of the book keeps price and dollars per level, best first", () => {
  assert.deepEqual(side([{ px: "731.5", sz: "2" }, { px: "731", sz: "10.001" }]), [731.5, 1463, 731, 7311]);
});
