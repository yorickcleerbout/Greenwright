import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "./cart.js";

test("the total is the sum of the lines", () => {
  assert.equal(total({ lines: [{ price: 20 }, { price: 30 }] }), 50);
});

test("an empty cart costs nothing", () => {
  assert.equal(total({ lines: [] }), 0);
});
