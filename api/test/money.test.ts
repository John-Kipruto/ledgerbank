import { test } from "node:test";
import assert from "node:assert/strict";
import { move, validAmount } from "../src/money";
test("money conserved", () =>
  assert.deepEqual(move(100n, 20n, 30n), { from: 70n, to: 50n }));
test("overspend rejected", () => assert.throws(() => move(10n, 0n, 11n)));
test("integer minor units only", () => {
  assert.equal(validAmount(1.2), false);
  assert.equal(validAmount(100), true);
});
test("demo funding has offset", () =>
  assert.deepEqual(move(0n, 0n, 20n, true), { from: -20n, to: 20n }));
