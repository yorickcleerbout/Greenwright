import { copyFile, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isPrivate } from "@greenwright/platform/testing";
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

/** Writes a store at `path` as Greenwright 1.3 left it (layout 5), with these acme/shop issues: number, state and when it changed. */
function layout5(path: string, issues: readonly (readonly [number, string, number])[]): void {
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE issues (repo TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL, updated_at INTEGER NOT NULL,
                         lease_holder TEXT, lease_expires_at INTEGER,
                         comments_after_id INTEGER NOT NULL DEFAULT 0, comments_since TEXT NOT NULL DEFAULT '',
                         used_tokens INTEGER NOT NULL DEFAULT 0, used_micro_usd INTEGER NOT NULL DEFAULT 0,
                         labels_after_id INTEGER NOT NULL DEFAULT 0, labels_since TEXT NOT NULL DEFAULT '',
                         PRIMARY KEY (repo, number)) STRICT;
    PRAGMA user_version = 5;
  `);
  const since = "2026-12-21T10:00:00.000Z";
  const insert = old.prepare("INSERT INTO issues (repo, number, state, updated_at, comments_since, labels_since) VALUES ('acme/shop', ?, ?, ?, ?, ?)");
  for (const [number, state, at] of issues) insert.run(number, state, at, since, since);
  old.close();
}

describe("openStore", () => {
  it("tracks a new issue in intake, and returns it", async () => {
    const clock = fakeClock();
    const store = await mustOpen(":memory:", clock.now);

    expect(store.get(SHOP_7)).toEqual({ ok: true, value: undefined });
    expect(store.track(SHOP_7)).toEqual({
      ok: true,
      value: {
        repo: "acme/shop",
        number: 7,
        state: { kind: "intake" },
        updatedAtMs: clock.now(),
        commentCursor: { afterId: 0, since: new Date(clock.now()).toISOString() },
        labelCursor: { afterId: 0, since: new Date(clock.now()).toISOString() },
        usage: { tokens: 0, costUsd: 0 },
        pickedUpAtMs: clock.now(),
      },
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

  describe("on disk", () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "greenwright-store-"));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it("remembers every issue after it is closed and opened again", async () => {
      const path = join(dir, "state.db");
      const first = await mustOpen(path);
      first.track(SHOP_7);
      first.apply(SHOP_7, { type: "intake.actionable" });
      first.close();

      const second = await mustOpen(path);
      expect(second.get(SHOP_7)).toMatchObject({ ok: true, value: { state: { kind: "baseline" } } });
      second.close();
    });

    it("creates the file so that only its owner can read it", async () => {
      const path = join(dir, "state.db");
      (await mustOpen(path)).close();
      expect(await isPrivate(path, "file")).toBe(true);
    });

    it("creates a new store with the current layout, version 7", async () => {
      const path = join(dir, "state.db");
      (await mustOpen(path)).close();

      const inspector = new DatabaseSync(path);
      expect(inspector.prepare("PRAGMA user_version").get()).toEqual({ user_version: 7 });
      inspector.close();
    });

    it("upgrades a store from layout 1, keeping every issue, and reads its comments from the upgrade on", async () => {
      const path = join(dir, "state.db");
      const old = new DatabaseSync(path);
      old.exec(`
        CREATE TABLE issues (repo TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL,
                             updated_at INTEGER NOT NULL, PRIMARY KEY (repo, number)) STRICT;
        INSERT INTO issues VALUES ('acme/shop', 7, '{"kind":"baseline"}', 0);
        PRAGMA user_version = 1;
      `);
      old.close();

      const store = await mustOpen(path);
      const upgraded = store.get(SHOP_7);
      expect(upgraded).toMatchObject({ ok: true, value: { state: { kind: "baseline" }, commentCursor: { afterId: 0 }, usage: { tokens: 0, costUsd: 0 } } });
      // The cursors start at the moment of the upgrade, not at the beginning of time.
      const since = upgraded.ok ? Date.parse(upgraded.value?.commentCursor.since ?? "") : Number.NaN;
      expect(Math.abs(since - Date.now())).toBeLessThan(60_000);
      const labelsSince = upgraded.ok ? Date.parse(upgraded.value?.labelCursor.since ?? "") : Number.NaN;
      expect(Math.abs(labelsSince - Date.now())).toBeLessThan(60_000);
      expect(upgraded).toMatchObject({ ok: true, value: { labelCursor: { afterId: 0 } } });
      store.close();

      const inspector = new DatabaseSync(path);
      expect(inspector.prepare("PRAGMA user_version").get()).toEqual({ user_version: 7 });
      inspector.close();
    });

    it("upgrades a store from layout 5: when a finished run ended is known, when one was picked up is not, and a damaged row stops nothing", async () => {
      const path = join(dir, "state.db");
      layout5(path, [
        [7, '{"kind":"merged"}', 7_000],
        [8, '{"kind":"build","specHash":"3f9c2e1a7b4d"}', 8_000],
        [9, "not JSON", 9_000],
        [10, '{"kind":"cancelled"}', 10_000],
      ]);

      const store = await mustOpen(path);
      const listed = store.list("acme/shop");
      const histories = [7, 8, 9].map((number) => store.history({ repo: "acme/shop", number }));
      store.close();
      expect(
        listed.ok && listed.value.map(({ number, pickedUpAtMs, finishedAtMs, title, pull }) => ({ number, pickedUpAtMs, finishedAtMs, title, pull })),
      ).toEqual([{ number: 7, finishedAtMs: 7_000 }, { number: 8 }, { number: 10, finishedAtMs: 10_000 }]);
      // The history starts where the issue was: how it got there was never kept.
      expect(histories).toEqual([
        { ok: true, value: [{ to: "merged", atMs: 7_000, source: "restored" }] },
        { ok: true, value: [{ to: "build", atMs: 8_000, source: "restored" }] },
        { ok: true, value: [] },
      ]);
    });

    it("keeps a private copy of a store before upgrading it, leaves an earlier copy of the same layout alone, and copies nothing it does not upgrade", async () => {
      const path = join(dir, "state.db");
      const old = new DatabaseSync(path);
      old.exec(`
        CREATE TABLE issues (repo TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL,
                             updated_at INTEGER NOT NULL, PRIMARY KEY (repo, number)) STRICT;
        INSERT INTO issues VALUES ('acme/shop', 7, '{"kind":"baseline"}', 0);
        PRAGMA user_version = 1;
      `);
      old.close();

      (await mustOpen(path)).close();

      // The copy is the store exactly as it was: layout 1, with its issue.
      const backup = join(dir, "state.db.layout-1.backup");
      const copy = new DatabaseSync(backup);
      expect(copy.prepare("PRAGMA user_version").get()).toEqual({ user_version: 1 });
      expect(copy.prepare("SELECT repo, number FROM issues").all()).toEqual([{ repo: "acme/shop", number: 7 }]);
      copy.close();
      expect(await isPrivate(backup, "file")).toBe(true);

      // Upgrading again from layout 1 (the store put back from the copy)
      // keeps the first copy rather than failing or writing over it.
      await copyFile(backup, path);
      const before = await readFile(backup);
      (await mustOpen(path)).close();
      expect(await readFile(backup)).toEqual(before);

      // A store at the current layout needs no upgrade, and gets no copy.
      (await mustOpen(path)).close();
      expect((await readdir(dir)).sort()).toEqual(["state.db", "state.db.layout-1.backup"]);
    });

    it("refuses a store written by a different version of Greenwright", async () => {
      const path = join(dir, "state.db");
      const other = new DatabaseSync(path);
      other.exec("PRAGMA user_version = 99");
      other.close();

      expect(await openStore(path)).toMatchObject({ ok: false, error: expect.stringContaining("different version") });
    });

    it("reports a damaged state instead of throwing, and says the store can be rebuilt", async () => {
      const path = join(dir, "state.db");
      const store = await mustOpen(path);
      store.track(SHOP_7);
      store.close();

      const editor = new DatabaseSync(path);
      editor.exec(`UPDATE issues SET state = '{"kind":"exploded"}'`);
      editor.close();

      const reopened = await mustOpen(path);
      expect(() => reopened.get(SHOP_7)).not.toThrow();
      expect(reopened.get(SHOP_7)).toMatchObject({ ok: false, error: expect.stringContaining("rebuild it from GitHub") });
      reopened.close();
    });
  });

  describe("what it keeps to show (layout 6, ADR-0024)", () => {
    it("remembers the title and the pull request, each until GitHub gives another", async () => {
      const store = await mustOpen(":memory:");
      expect(store.setDetails(SHOP_7, { title: "Discount codes" })).toMatchObject({ ok: false, error: expect.stringContaining("not tracked") });
      store.track(SHOP_7);
      expect(store.setDetails(SHOP_7, { title: "Discount codes" })).toEqual({ ok: true, value: undefined });
      store.setDetails(SHOP_7, { pull: 31 });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { title: "Discount codes", pull: 31 } });
      store.setDetails(SHOP_7, { title: "Discount codes for members" });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { title: "Discount codes for members", pull: 31 } });
      expect(store.setDetails(SHOP_7, { pull: 0 })).toMatchObject({ ok: false });
      store.close();
    });

    it("remembers when an issue was picked up and when its run was over, and not when a restored one was", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);
      const pickedUpAtMs = clock.now();
      clock.advance(60_000);
      store.apply(SHOP_7, { type: "intake.actionable" });
      expect(store.get(SHOP_7)).not.toHaveProperty("value.finishedAtMs");
      clock.advance(60_000);
      const over = store.apply(SHOP_7, { type: "command.cancel" });
      expect(over).toMatchObject({ ok: true, value: { pickedUpAtMs, finishedAtMs: clock.now() } });
      expect(store.get(SHOP_7)).toEqual(over);

      const SHOP_8 = { repo: "acme/shop", number: 8 };
      store.restore(SHOP_8, {
        state: { kind: "baseline" },
        commentCursor: { afterId: 0, since: "2026-12-14T20:15:00.000Z" },
        usage: { tokens: 0, costUsd: 0 },
      });
      expect(store.get(SHOP_8)).toMatchObject({ ok: true, value: { state: { kind: "baseline" } } });
      expect(store.get(SHOP_8)).not.toHaveProperty("value.pickedUpAtMs");
      store.close();
    });
  });

  describe("history (layout 6, ADR-0024)", () => {
    it("keeps every change of an issue's state, with when, what moved it and who", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      const start = clock.now();
      store.track(SHOP_7, { source: "label", actor: "tara" });
      // Tracking it again changes nothing, so it adds nothing.
      store.track(SHOP_7, { source: "label", actor: "wanda" });
      clock.advance(1_000);
      store.apply(SHOP_7, { type: "intake.actionable" });
      clock.advance(1_000);
      // Refused: the issue did not move.
      store.apply(SHOP_7, { type: "command.retry" }, { source: "comment", actor: "wanda" });
      store.apply(SHOP_7, { type: "command.cancel" }, { source: "comment", actor: "wanda" });
      expect(store.history({ repo: "Acme/Shop", number: 7 })).toEqual({
        ok: true,
        value: [
          { to: "intake", atMs: start, source: "label", actor: "tara" },
          { from: "intake", to: "baseline", atMs: start + 1_000, source: "greenwright" },
          { from: "baseline", to: "cancelled", atMs: start + 2_000, source: "comment", actor: "wanda" },
        ],
      });
      expect(store.history({ repo: "acme/shop", number: 8 })).toEqual({ ok: true, value: [] });
      store.close();
    });

    it("dates a change when it happened, but never before the one before it, nor after now", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      const start = clock.now();
      const waiting = (number: number) => {
        const key = { repo: "acme/shop", number };
        store.restore(key, {
          state: { kind: "awaiting-pr-approval", specHash: HASH },
          commentCursor: { afterId: 0, since: "2026-12-14T20:15:00.000Z" },
          usage: { tokens: 0, costUsd: 0 },
        });
        return key;
      };
      const [seenLater, clockBehind, clockAhead] = [waiting(7), waiting(8), waiting(9)];
      clock.advance(60_000);
      const merge = (key: { repo: string; number: number }, atMs: number) => store.apply(key, { type: "pr.merged" }, { source: "pull-request", atMs });

      expect(merge(seenLater, start + 5_000)).toMatchObject({ ok: true, value: { finishedAtMs: start + 5_000, updatedAtMs: start + 5_000 } });
      expect(store.get(seenLater)).toMatchObject({ ok: true, value: { finishedAtMs: start + 5_000 } });
      expect(store.history(seenLater)).toEqual({
        ok: true,
        value: [
          { to: "awaiting-pr-approval", atMs: start, source: "restored" },
          { from: "awaiting-pr-approval", to: "merged", atMs: start + 5_000, source: "pull-request" },
        ],
      });
      expect(merge(clockBehind, start - 5_000)).toMatchObject({ ok: true, value: { finishedAtMs: start } });
      expect(merge(clockAhead, start + 99_000)).toMatchObject({ ok: true, value: { finishedAtMs: start + 60_000 } });
      store.close();
    });
  });

  describe("list", () => {
    it("gives every issue tracked in a repository, by number, in any case of its name, and no other repository's", async () => {
      const store = await mustOpen(":memory:");
      store.track({ repo: "acme/shop", number: 12 });
      store.track(SHOP_7);
      store.track({ repo: "acme/blog", number: 3 });
      store.apply(SHOP_7, { type: "intake.actionable" });

      expect(store.list("Acme/Shop")).toMatchObject({
        ok: true,
        value: [
          { repo: "acme/shop", number: 7, state: { kind: "baseline" } },
          { repo: "acme/shop", number: 12, state: { kind: "intake" } },
        ],
      });
      const everywhere = store.list();
      expect(everywhere.ok && everywhere.value.map(({ repo, number }) => `${repo}#${number}`)).toEqual(["acme/blog#3", "acme/shop#7", "acme/shop#12"]);
      expect(store.list("acme/other")).toEqual({ ok: true, value: [] });
      expect(store.list("shop")).toMatchObject({ ok: false, error: expect.stringContaining("shop") });
      store.close();
    });

    it("leaves out an issue whose row is damaged, so the others are still found", async () => {
      const dir = await mkdtemp(join(tmpdir(), "greenwright-store-"));
      try {
        const path = join(dir, "state.db");
        const store = await mustOpen(path);
        store.track(SHOP_7);
        store.track({ repo: "acme/shop", number: 12 });
        store.close();
        const editor = new DatabaseSync(path);
        editor.exec(`UPDATE issues SET state = '{"kind":"exploded"}' WHERE number = 7`);
        editor.close();

        const reopened = await mustOpen(path);
        const listed = reopened.list("acme/shop");
        reopened.close();
        expect(listed.ok && listed.value.map((issue) => issue.number)).toEqual([12]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });

  describe("issue keys", () => {
    it("treats repository names in any case as the same repository, as GitHub does", async () => {
      const store = await mustOpen(":memory:");
      store.track({ repo: "Acme/Shop", number: 7 });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { repo: "acme/shop", state: { kind: "intake" } } });
      store.close();
    });

    it.each([
      ["a repository without an owner", { repo: "shop", number: 7 }],
      ["a negative issue number", { repo: "acme/shop", number: -1 }],
      ["a fractional issue number", { repo: "acme/shop", number: 1.5 }],
    ])("refuses %s", async (_description, key) => {
      const store = await mustOpen(":memory:");
      expect(store.track(key)).toMatchObject({ ok: false });
      expect(store.get(key)).toMatchObject({ ok: false });
      store.close();
    });
  });

  describe("leases", () => {
    const MINUTE = 60_000;

    it("lets one holder take a free issue", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);

      expect(store.acquire(SHOP_7, "worker-a", MINUTE)).toEqual({
        ok: true,
        value: { holder: "worker-a", expiresAtMs: clock.now() + MINUTE },
      });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { lease: { holder: "worker-a" } } });
      store.close();
    });

    it("refuses a second holder while the lease lasts", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);
      store.acquire(SHOP_7, "worker-a", MINUTE);
      clock.advance(MINUTE - 1);

      expect(store.acquire(SHOP_7, "worker-b", MINUTE)).toMatchObject({
        ok: false,
        error: expect.stringContaining("held by worker-a"),
      });
      store.close();
    });

    it("hands the issue to another holder once the lease has run out (a crashed worker)", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);
      store.acquire(SHOP_7, "worker-a", MINUTE);
      clock.advance(MINUTE);

      const expired = store.get(SHOP_7);
      expect(expired.ok && expired.value?.lease).toBeUndefined();
      expect(store.acquire(SHOP_7, "worker-b", MINUTE)).toMatchObject({ ok: true, value: { holder: "worker-b" } });
      store.close();
    });

    it("lets the holder take it again, which extends it", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);
      store.acquire(SHOP_7, "worker-a", MINUTE);
      clock.advance(30_000);

      expect(store.acquire(SHOP_7, "worker-a", MINUTE)).toEqual({
        ok: true,
        value: { holder: "worker-a", expiresAtMs: clock.now() + MINUTE },
      });
      store.close();
    });

    it("refuses a lease on an issue it does not track", async () => {
      const store = await mustOpen(":memory:");
      expect(store.acquire(SHOP_7, "worker-a", MINUTE)).toMatchObject({ ok: false, error: expect.stringContaining("not tracked") });
      store.close();
    });

    it("extends the lease when its holder renews it in time (a heartbeat)", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);
      store.acquire(SHOP_7, "worker-a", MINUTE);
      clock.advance(45_000);

      expect(store.renew(SHOP_7, "worker-a", MINUTE)).toEqual({
        ok: true,
        value: { holder: "worker-a", expiresAtMs: clock.now() + MINUTE },
      });
      clock.advance(45_000);
      expect(store.acquire(SHOP_7, "worker-b", MINUTE)).toMatchObject({ ok: false });
      store.close();
    });

    it("refuses a renewal from anyone but the holder", async () => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);
      store.acquire(SHOP_7, "worker-a", MINUTE);

      expect(store.renew(SHOP_7, "worker-b", MINUTE)).toMatchObject({ ok: false, error: expect.stringContaining("not held by worker-b") });
      store.close();
    });

    it("refuses a renewal once the lease has run out: the holder must take the issue again", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);
      store.acquire(SHOP_7, "worker-a", MINUTE);
      clock.advance(MINUTE);

      expect(store.renew(SHOP_7, "worker-a", MINUTE)).toMatchObject({ ok: false });
      store.close();
    });

    it("frees the issue when its holder releases it", async () => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);
      store.acquire(SHOP_7, "worker-a", MINUTE);

      expect(store.release(SHOP_7, "worker-a")).toEqual({ ok: true, value: undefined });
      expect(store.acquire(SHOP_7, "worker-b", MINUTE)).toMatchObject({ ok: true, value: { holder: "worker-b" } });
      store.close();
    });

    it("refuses a release by a holder whose lease ran out, and keeps the new holder's lease", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      store.track(SHOP_7);
      store.acquire(SHOP_7, "worker-a", MINUTE);
      clock.advance(MINUTE);
      store.acquire(SHOP_7, "worker-b", MINUTE);

      expect(store.release(SHOP_7, "worker-a")).toMatchObject({ ok: false });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { lease: { holder: "worker-b" } } });
      store.close();
    });

    it.each([
      ["an empty holder name", "", MINUTE],
      ["a holder name with a space", "worker a", MINUTE],
      ["a holder name that is too long", "w".repeat(101), MINUTE],
      ["a lease of no time", "worker-a", 0],
      ["a fractional lease", "worker-a", 1.5],
      ["a lease longer than an hour", "worker-a", 60 * MINUTE + 1],
      ["NaN as lease time", "worker-a", Number.NaN],
    ])("refuses %s", async (_description, holder, ttlMs) => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);
      expect(store.acquire(SHOP_7, holder, ttlMs)).toMatchObject({ ok: false });
      store.close();
    });
  });

  describe("restore", () => {
    const RESTORED = {
      state: { kind: "awaiting-spec-approval", specHash: "3f9c2e1a7b4d" },
      commentCursor: { afterId: 912, since: "2026-12-14T20:15:00.000Z" },
      usage: { tokens: 87588, costUsd: 0.019 },
    } as const;

    it("tracks a lost issue where its record says it was, leaves a tracked one alone, and refuses a record that is not one", async () => {
      const store = await mustOpen(":memory:");
      expect(store.restore(SHOP_7, RESTORED)).toMatchObject({ ok: true, value: { repo: "acme/shop", number: 7, ...RESTORED } });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: RESTORED });
      // Usage keeps adding up from there.
      expect(store.addUsage(SHOP_7, { tokens: 12, costUsd: 0.001 })).toEqual({ ok: true, value: { tokens: 87600, costUsd: 0.02 } });

      // An issue the store tracks keeps its own state: the store wins.
      const SHOP_8 = { repo: "acme/shop", number: 8 };
      store.track(SHOP_8);
      store.restore(SHOP_8, RESTORED);
      expect(store.get(SHOP_8)).toMatchObject({ ok: true, value: { state: { kind: "intake" }, usage: { tokens: 0 } } });

      const SHOP_9 = { repo: "acme/shop", number: 9 };
      for (const broken of [
        { ...RESTORED, state: { kind: "deploying" } },
        { ...RESTORED, usage: { tokens: -1, costUsd: 0 } },
        { ...RESTORED, usage: { tokens: 1, costUsd: Number.NaN } },
        { ...RESTORED, commentCursor: { afterId: -1, since: RESTORED.commentCursor.since } },
        { ...RESTORED, commentCursor: { afterId: 1, since: "yesterday" } },
      ]) {
        expect(store.restore(SHOP_9, broken as never)).toMatchObject({ ok: false });
        expect(store.get(SHOP_9)).toEqual({ ok: true, value: undefined });
      }
      store.close();
    });
  });

  describe("usage", () => {
    it("adds what each agent run used to the issue's total", async () => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);

      expect(store.addUsage(SHOP_7, { tokens: 1200, costUsd: 0.0031 })).toEqual({ ok: true, value: { tokens: 1200, costUsd: 0.0031 } });
      expect(store.addUsage(SHOP_7, { tokens: 800, costUsd: 0.0019 })).toEqual({ ok: true, value: { tokens: 2000, costUsd: 0.005 } });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { usage: { tokens: 2000, costUsd: 0.005 } } });
      store.close();
    });

    it("counts money in millionths of a dollar, rounding each run up, so the total never drifts below what was spent", async () => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);
      for (let run = 0; run < 10; run += 1) {
        store.addUsage(SHOP_7, { tokens: 1, costUsd: 0.1 });
      }
      store.addUsage(SHOP_7, { tokens: 1, costUsd: 0.0000001 });

      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { usage: { tokens: 11, costUsd: 1.000001 } } });
      store.close();
    });

    it.each([
      ["negative tokens", { tokens: -1, costUsd: 0 }],
      ["a fractional token", { tokens: 1.5, costUsd: 0 }],
      ["a negative cost", { tokens: 0, costUsd: -0.01 }],
      ["NaN as cost", { tokens: 0, costUsd: Number.NaN }],
      ["an infinite cost", { tokens: 0, costUsd: Number.POSITIVE_INFINITY }],
    ])("refuses %s, and keeps the total", async (_description, usage) => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);
      store.addUsage(SHOP_7, { tokens: 10, costUsd: 0.01 });

      expect(store.addUsage(SHOP_7, usage)).toMatchObject({ ok: false });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { usage: { tokens: 10, costUsd: 0.01 } } });
      store.close();
    });

    it("says what every run since a moment used, in every repository (ADR-0024)", async () => {
      const clock = fakeClock();
      const store = await mustOpen(":memory:", clock.now);
      const blog = { repo: "acme/blog", number: 3 };
      store.track(SHOP_7);
      store.track(blog);
      expect(store.spentSince(0)).toEqual({ ok: true, value: { tokens: 0, costUsd: 0 } });
      store.addUsage(SHOP_7, { tokens: 1_000, costUsd: 0.5 });
      clock.advance(1_000);
      const later = clock.now();
      store.addUsage(SHOP_7, { tokens: 20, costUsd: 0.02 });
      store.addUsage(blog, { tokens: 3, costUsd: 0.003 });
      expect(store.spentSince(later)).toEqual({ ok: true, value: { tokens: 23, costUsd: 0.023 } });
      expect(store.spentSince(0)).toEqual({ ok: true, value: { tokens: 1_023, costUsd: 0.523 } });
      store.close();
    });

    it("refuses usage for an issue it does not track", async () => {
      const store = await mustOpen(":memory:");
      expect(store.addUsage(SHOP_7, { tokens: 1, costUsd: 0 })).toMatchObject({ ok: false, error: expect.stringContaining("not tracked") });
      store.close();
    });
  });

  describe("the comment cursor", () => {
    it("moves forward past handled comments, and is remembered", async () => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);
      const forward = { afterId: 105, since: "2030-01-01T00:00:00.000Z" };

      expect(store.advanceCommentCursor(SHOP_7, forward)).toEqual({ ok: true, value: forward });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { commentCursor: forward } });
      store.close();
    });

    it.each([
      ["an older comment id", { afterId: 99, since: "2030-01-01T00:00:00.000Z" }],
      ["an earlier time", { afterId: 105, since: "2020-01-01T00:00:00.000Z" }],
    ])("never moves back to %s, so no command is carried out twice", async (_description, back) => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);
      store.advanceCommentCursor(SHOP_7, { afterId: 100, since: "2030-01-01T00:00:00.000Z" });

      expect(store.advanceCommentCursor(SHOP_7, back)).toMatchObject({ ok: false, error: expect.stringContaining("only moves forward") });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { commentCursor: { afterId: 100 } } });
      store.close();
    });

    it("refuses a cursor that is not a comment id and a time", async () => {
      const store = await mustOpen(":memory:");
      store.track(SHOP_7);
      expect(store.advanceCommentCursor(SHOP_7, { afterId: 1, since: "yesterday" })).toMatchObject({ ok: false });
      store.close();
    });
  });

  describe("the label cursor (ADR-0023)", () => {
    it("starts when the issue is tracked, so labels added before do nothing, and moves forward past handled label events", async () => {
      let clock = Date.parse("2030-01-01T00:00:00.000Z");
      const store = await mustOpen(":memory:", () => clock);
      store.track(SHOP_7);
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { labelCursor: { afterId: 0, since: "2030-01-01T00:00:00.000Z" } } });

      clock += 1000;
      const forward = { afterId: 9_001, since: "2030-01-01T00:05:00.000Z" };
      expect(store.advanceLabelCursor(SHOP_7, forward)).toEqual({ ok: true, value: forward });
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { labelCursor: forward, commentCursor: { afterId: 0 } } });

      expect(store.advanceLabelCursor(SHOP_7, { afterId: 9_000, since: "2030-01-01T00:05:00.000Z" })).toMatchObject({
        ok: false,
        error: expect.stringContaining("only moves forward"),
      });
      expect(store.advanceLabelCursor(SHOP_7, { afterId: 9_002, since: "soon" })).toMatchObject({ ok: false });
      expect(store.advanceLabelCursor({ repo: "acme/shop", number: 8 }, forward)).toMatchObject({ ok: false, error: expect.stringContaining("not tracked") });
      store.close();
    });

    it("is restored from the issue's record, or starts at the restore when an older record has none", async () => {
      const store = await mustOpen(":memory:", () => Date.parse("2030-02-01T00:00:00.000Z"));
      const cursor = { afterId: 5, since: "2030-01-01T00:00:00.000Z" };
      const record = { state: { kind: "needs-info" as const }, commentCursor: cursor, usage: { tokens: 0, costUsd: 0 } };

      expect(store.restore(SHOP_7, { ...record, labelCursor: { afterId: 77, since: "2030-01-02T00:00:00.000Z" } })).toMatchObject({
        ok: true,
        value: { labelCursor: { afterId: 77, since: "2030-01-02T00:00:00.000Z" } },
      });
      expect(store.restore({ repo: "acme/shop", number: 8 }, record)).toMatchObject({
        ok: true,
        value: { labelCursor: { afterId: 0, since: "2030-02-01T00:00:00.000Z" } },
      });
      store.close();
    });
  });
});
