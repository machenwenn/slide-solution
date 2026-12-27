import assert from "node:assert/strict";
import { test } from "node:test";
import { MediaReadBudget } from "./graphic-composition-media-budget.mjs";

test("media reservations are replaced between loads and consumed by reads", async () => {
  const budget = new MediaReadBudget(4, 1000);
  assert.equal(await budget.reserve(4), 0);
  assert.equal(await budget.acquire(), 0);
  assert.equal(await budget.acquire(), 0);
  assert.equal(budget.reserved, 2);
  assert.equal(await budget.reserve(2), 0);
  assert.equal(budget.reserved, 2);
  assert.equal(budget.reads.length, 2);
});

test("media reads wait for the sliding window when no reservation remains", async () => {
  const budget = new MediaReadBudget(1, 15);
  assert.equal(await budget.acquire(), 0);
  const wait = await budget.acquire();
  assert.ok(wait > 0);
  assert.equal(budget.reads.length, 1);
});
