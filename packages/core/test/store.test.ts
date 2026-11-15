import { mkdtemp, rm, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openStore, type Store } from "../src/index.js";

const HASH = "3f9c2e1a7b4d".padEnd(64, "0");
const SHOP_7 = { repo: "acme/shop", number: 7 };

/** A fake clock that starts at a fixed moment and moves only when told to. */
function fakeClock() {
  let time = Date.UTC(2026, 10, 14, 12, 0, 0);
  return { now: () => time, advance: (ms: number) => (time += ms) };
}

/** Opens a store; the test fails with an assertion if that does not work. */
async function mustOpen(path: string, now?: () => number): Promise<Store> {
  const opened = openStore(path, now);
  // .resolves: an open that throws, or returns an error, fails as an assertion.
  await expect(opened).resolves.toMatchObject({ ok: true });
  const result = await opened;
  if (!result.ok) {
    throw new Error("unreachable: checked just above");
  }
  return result.value;
}

describe("openStore", () => {
  it("tracks a new issue in intake, and returns it", async () => {
    const clock = fakeClock();
    const store = await mustOpen(":memory:", clock.now);

    expect(store.get(SHOP_7)).toEqual({ ok: true, value: undefined });
    expect(store.track(SHOP_7)).toEqual({
      ok: true,
      value: { repo: "acme/shop", number: 7, state: { kind: "intake" }, updatedAtMs: clock.now() },
    });
    expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { state: { kind: "intake" } } });
    store.close();
  });

  it("leaves an issue that is already tracked as it is", async () => {
    const clock = fakeClock();
    const store = await mustOpen(":memory:", clock.now);

    const first = store.track(SHOP_7);
    clock.advance(60_000);
    expect(store.track(SHOP_7)).toEqual(first);
    store.close();
  });

  describe("apply", () => {
    it("moves the issue through the state machine and remembers when", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);
      clock.advance(60_000);

      expect(store.apply(SHOP_7, { type: "intake.actionable" })).toMatchObject({
        ok: true,
        value: { state: { kind: "baseline" }, updatedAtMs: clock.now() },
      });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { state: { kind: "baseline" } } });
      store.close();
    });

    it("refuses an event the state machine refuses, and keeps the state", async () => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);

      expect(store.apply(SHOP_7, { type: "command.approve", specHash: HASH })).toMatchObject({
        ok: false,
        error: "command.approve does not apply to an issue in intake",
      });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { state: { kind: "intake" } } });
      store.close();
    });

    it("refuses an event for an issue it does not track", async () => {
      const store = await mustOpen(":memory:");
      expect(store.apply(SHOP_7, { type: "intake.actionable" })).toMatchObject({
        ok: false,
        error: expect.stringContaining("not tracked"),
      });
      store.close();
    });
  });
});