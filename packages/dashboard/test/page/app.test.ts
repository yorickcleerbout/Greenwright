import type { MergeView } from "@greenwright/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IssueDetailsView, IssueView, Overview } from "../../src/index.js";
import { LIVE_MS, MERGE_MS, REFRESH_MS, startApp } from "../../src/page/app.js";
import { FakeDocument, FakeNode } from "./fake-document.js";

const TOKEN = "t".repeat(43);
const NOW = Date.now();
const RUN: IssueView = {
  repo: "acme/shop",
  number: 7,
  title: "Discount codes",
  state: { kind: "awaiting-spec-approval", specHash: "3f9c2e1a7b4d" },
  sinceMs: NOW,
  working: false,
  usage: { tokens: 0, costUsd: 0 },
};
const OVERVIEW: Overview = {
  host: "build-box",
  nowMs: NOW,
  repos: [
    { name: "acme/shop", watching: true },
    { name: "acme/blog", watching: true },
  ],
  ready: [],
  waiting: [RUN, { ...RUN, repo: "acme/blog", number: 12, title: "Feeds" }],
  running: [],
  stuck: [],
  recent: [],
  agents: { working: 0, max: 2 },
  totals: { month: { sinceMs: NOW, tokens: 0, costUsd: 0 }, merged: 0 },
};
const DETAILS: IssueDetailsView = { ...RUN, history: [] };
const IDS = ["notice", "facts", "view", "run", "shade", "repo", "as-board", "as-list", "theme", "to-runs", "to-agents", "waits"] as const;

/** A browser tab at `hash`, on a server that answers with `answers`; "down" for one that does not. */
function tab(hash: string, stored: { readonly token?: string; readonly kept?: Record<string, string>; readonly blocked?: boolean } = {}) {
  const document = new FakeDocument();
  const parts = Object.fromEntries(IDS.map((id) => [id, new FakeNode("div", "", document)])) as Record<(typeof IDS)[number], FakeNode>;
  for (const [id, node] of Object.entries(parts)) document.byId.set(id, node);
  const storage = (start: Record<string, string>) => {
    const map = new Map(Object.entries(start));
    const guard = () => {
      if (stored.blocked === true) throw new Error("storage is blocked");
    };
    return {
      map,
      getItem: (key: string) => (guard(), map.get(key) ?? null),
      setItem: (key: string, value: string) => (guard(), void map.set(key, value)),
      removeItem: (key: string) => void map.delete(key),
    };
  };
  const session = { ...storage(stored.token === undefined ? {} : { "greenwright-token": stored.token }) };
  const local = storage(stored.kept ?? {});
  // Only the settings may be blocked here: without its own storage a tab cannot keep the token at all.
  session.getItem = (key) => session.map.get(key) ?? null;
  session.setItem = (key, value) => void session.map.set(key, value);
  const asked: { path: string; authorization: string | null }[] = [];
  /** What was asked of the runs. */
  const sent: { path: string; type: string | null; body: unknown }[] = [];
  const answers: Record<string, { status: number; body: unknown } | "down"> = {
    "/api/overview": { status: 200, body: OVERVIEW },
    "/api/issues/acme/shop/7": { status: 200, body: DETAILS },
  };
  const listeners = new Map<string, (event: unknown) => void>();
  const ticks = new Map<number, () => void>();
  const location = { hash };
  const listen = (name: string, listener: (event: unknown) => void) => listeners.set(name, listener);
  /** Lets every answer arrive and be shown. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const go = async (to: string) => ((location.hash = to), listeners.get("hashchange")?.({}), await settle());
  const window = {
    document: Object.assign(document, { addEventListener: listen }),
    location,
    history: { replaceState: (_state: unknown, _title: string, address: string) => (location.hash = address) },
    sessionStorage: session,
    localStorage: local,
    matchMedia: () => ({ matches: true }),
    addEventListener: listen,
    setInterval: (call: () => void, ms: number) => ticks.set(ms, call).size,
    fetch: async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") sent.push({ path, type: new Headers(init.headers).get("content-type"), body: JSON.parse(String(init.body)) });
      asked.push({ path, authorization: new Headers(init?.headers).get("authorization") });
      const answer = answers[path] ?? { status: 404, body: { error: "Greenwright does not know this issue" } };
      if (answer === "down") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    },
  };
  return {
    ...parts,
    start: () => startApp(window as unknown as Window & typeof globalThis),
    document,
    location,
    session: session.map,
    kept: local.map,
    asked,
    sent,
    answers,
    intervals: () => [...ticks.keys()],
    refresh: async () => (ticks.get(REFRESH_MS)?.(), await settle()),
    /** A second goes by. */
    second: async () => (ticks.get(LIVE_MS)?.(), await settle()),
    go,
    press: async (key: string) => (listeners.get("keydown")?.({ key }), await go(location.hash)),
    show: async () => ((document.hidden = false), listeners.get("visibilitychange")?.({}), await settle()),
  };
}
const open = (page: ReturnType<typeof tab>) => page.run.getAttribute("data-open");

/** What #7 said: `count` lines of `stage`, the first at `from`. */
const lines = (from: number, count: number, stage: "spec" | "build" = "build") =>
  Array.from({ length: count }, (_, index) => ({ seq: from + index, atMs: NOW, stage, kind: "print" as const, text: `line ${from + index}` }));
const OUTPUT = "/api/issues/acme/shop/7/output?after=";

describe("what an open run says (ADR-0024)", () => {
  const WORKING: IssueDetailsView = { ...DETAILS, state: { kind: "build", specHash: "3f9c2e1a7b4d" }, working: true };
  const answer = (said: ReturnType<typeof lines>) => ({ status: 200, body: { lines: said, last: said.at(-1)?.seq ?? 0 } });
  /** The page on #7, building, having said 3 lines of its spec and 10 of its build. */
  async function building() {
    const page = tab("#/acme/shop/7", { token: TOKEN });
    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: WORKING };
    page.answers[`${OUTPUT}0`] = answer([...lines(1, 3, "spec"), ...lines(4, 10)]);
    page.answers[`${OUTPUT}13`] = { status: 200, body: { lines: [], last: 13 } };
    await page.start();
    const log = (stage: number) => page.run.querySelectorAll("pre").find((one) => one.getAttribute("data-key") === `log-${stage}`);
    const button = (key: string) => page.run.querySelectorAll("button").find((one) => one.getAttribute("data-key") === key);
    return { page, log, button };
  }

  it("is asked for every second while its agents work, from the last line on, and added without touching what is there", async () => {
    const { page, log } = await building();
    expect(log(4)?.children).toHaveLength(10);
    expect(log(4)?.textContent).toContain("line 13");
    expect(log(4)?.scrollTop).toBe(200);
    const [first] = log(4)?.children ?? [];
    const before = page.asked.length;
    page.answers[`${OUTPUT}13`] = answer(lines(13, 3));
    await page.second();
    expect(page.asked.slice(before).map(({ path }) => path)).toEqual([`${OUTPUT}13`]);
    // Line 13 came again; it is there once.
    expect(log(4)?.children).toHaveLength(12);
    expect(log(4)?.children[0]).toBe(first);
    expect(log(4)?.scrollTop).toBe(240);

    page.document.hidden = true;
    await page.second();
    page.document.hidden = false;
    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: { ...WORKING, working: false } };
    page.answers[`${OUTPUT}15`] = { status: 200, body: { lines: [], last: 15 } };
    await page.refresh();
    const asked = page.asked.length;
    await page.second();
    expect(page.asked).toHaveLength(asked);
  });

  it("follows the last line until a person scrolls up, and again when asked to", async () => {
    const { page, log, button } = await building();
    const pre = log(4) as FakeNode;
    expect(pre).toBeDefined();
    expect(pre.getAttribute("data-following")).toBe("true");
    pre.scrollTop = 20;
    pre.fire("scroll");
    expect(pre.getAttribute("data-following")).toBe("false");
    page.answers[`${OUTPUT}13`] = answer(lines(14, 2));
    await page.second();
    expect(pre.scrollTop).toBe(20);
    // A redraw of the panel leaves it there too.
    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: { ...WORKING, title: "Discount codes, again" } };
    await page.refresh();
    expect(log(4)).not.toBe(pre);
    expect(log(4)?.children).toHaveLength(12);
    expect(log(4)?.scrollTop).toBe(20);
    button("follow-4")?.fire("click");
    expect(log(4)?.scrollTop).toBe(240);
    expect(log(4)?.getAttribute("data-following")).toBe("true");
  });

  it("of a stage that is done opens from its start, stays open over a refresh, keeps the keyboard's focus, and is forgotten with the run", async () => {
    const { page, log, button } = await building();
    expect(log(2)).toBeUndefined();
    button("stage-2")?.focus();
    button("stage-2")?.fire("click");
    expect(log(2)?.children).toHaveLength(3);
    expect(log(2)?.scrollTop).toBe(0);
    expect(page.document.activeElement).toBe(button("stage-2"));
    await page.refresh();
    expect(log(2)?.children).toHaveLength(3);
    button("stage-4")?.fire("click");
    expect(log(4)).toBeUndefined();

    await page.go("#/");
    page.answers[`${OUTPUT}0`] = answer(lines(1, 2));
    await page.go("#/acme/shop/7");
    expect(log(2)).toBeUndefined();
    expect(log(4)?.children).toHaveLength(2);
  });

  it("starts over when the server's output did, and shows the next stage at once when its first line comes", async () => {
    const { page, log } = await building();
    page.answers[`${OUTPUT}13`] = { status: 200, body: { lines: [], last: 2 } };
    page.answers[`${OUTPUT}0`] = answer(lines(1, 2));
    await page.second();
    await page.second();
    expect(log(4)?.children).toHaveLength(2);

    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: { ...WORKING, state: { kind: "review", specHash: "3f9c2e1a7b4d" } } };
    page.answers[`${OUTPUT}2`] = { status: 200, body: { lines: [{ ...lines(3, 1)[0], stage: "review" }], last: 3 } };
    page.answers[`${OUTPUT}3`] = { status: 200, body: { lines: [], last: 3 } };
    await page.second();
    expect(log(5)?.children).toHaveLength(1);
    expect(log(4)).toBeUndefined();
  });

  it("is left as it is when it cannot be read", async () => {
    const { page, log } = await building();
    page.answers[`${OUTPUT}13`] = "down";
    await page.second();
    page.answers[`${OUTPUT}13`] = { status: 500, body: { error: "x" } };
    await page.refresh();
    expect(log(4)?.children).toHaveLength(10);
    expect(page.notice.textContent).toBe("");
  });
});

describe("the spec in a run's panel (ADR-0024)", () => {
  const hashes = ["a", "b"].map((letter) => letter.repeat(64)) as [string, string];
  const at = (kind: "awaiting-spec-approval" | "build", specHash: string): { status: number; body: IssueDetailsView } => ({
    status: 200,
    body: { ...DETAILS, state: { kind, specHash } },
  });
  const spec = (specHash: string, title: string) => ({ status: 200, body: { specHash, spec: `# ${title}\n`, plan: "# Plan\n" } });
  const RUN_7 = "/api/issues/acme/shop/7";
  const reads = (page: ReturnType<typeof tab>) => page.asked.filter(({ path }) => path === `${RUN_7}/spec`).length;
  const button = (page: ReturnType<typeof tab>, key: string) => page.run.querySelectorAll("button").find((one) => one.getAttribute("data-key") === key);
  const click = async (page: ReturnType<typeof tab>, key: string) => (
    button(page, key)?.fire("click"),
    await new Promise((resolve) => setTimeout(resolve, 10))
  );

  it("is read once at the gate, and again when it was revised; until it is there it cannot be approved", async () => {
    const page = tab("#/acme/shop/7", { token: TOKEN });
    page.answers[RUN_7] = at("awaiting-spec-approval", hashes[0]);
    page.answers[`${RUN_7}/spec`] = spec(hashes[0], "First spec");
    await page.start();
    await page.refresh();
    expect(page.run.textContent).toContain("First spec");
    expect(reads(page)).toBe(1);

    page.answers[RUN_7] = at("awaiting-spec-approval", hashes[1]);
    // The first one still, as if this answer was on its way already.
    await page.refresh();
    expect(page.run.textContent).not.toContain("First spec");
    expect(button(page, "act-approve")?.getAttribute("disabled")).toBe("");
    await page.go("#/");
    page.answers[`${RUN_7}/spec`] = spec(hashes[1], "Second spec");
    await page.go("#/acme/shop/7");
    expect(page.run.textContent).toContain("Second spec");
    expect(button(page, "act-approve")?.getAttribute("disabled")).toBeNull();
  });

  it("is read for a run that is past the gate only when a person opens it", async () => {
    const page = tab("#/acme/shop/7", { token: TOKEN });
    page.answers[RUN_7] = at("build", hashes[0]);
    page.answers[`${RUN_7}/spec`] = spec(hashes[0], "First spec");
    await page.start();
    expect(reads(page)).toBe(0);
    await click(page, "stage-3");
    expect(page.run.textContent).toContain("First spec");
    await click(page, "stage-3");
    await click(page, "stage-3");
    expect(reads(page)).toBe(1);
  });

  it("says why it cannot be shown, without asking over and over, and tries again when asked to", async () => {
    const page = tab("#/acme/shop/7", { token: TOKEN });
    page.answers[RUN_7] = at("awaiting-spec-approval", hashes[0]);
    page.answers[`${RUN_7}/spec`] = { status: 500, body: { error: "GitHub does not answer" } };
    await page.start();
    await page.refresh();
    expect(page.run.textContent).toContain("GitHub does not answer");
    expect(reads(page)).toBe(1);
    page.answers[`${RUN_7}/spec`] = "down";
    await click(page, "again-spec");
    expect(page.run.textContent).toContain("Greenwright did not answer");
    page.answers[`${RUN_7}/spec`] = spec(hashes[0], "First spec");
    await click(page, "again-spec");
    expect(page.run.textContent).toContain("First spec");
  });
});

describe("steering a run from its panel (ADR-0024)", () => {
  const HASH = "3f9c2e1a7b4d".padEnd(64, "0");
  const GATE: IssueDetailsView = { ...DETAILS, state: { kind: "awaiting-spec-approval", specHash: HASH } };
  const ACTIONS = "/api/issues/acme/shop/7/actions";
  async function gate() {
    const page = tab("#/acme/shop/7", { token: TOKEN });
    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: GATE };
    page.answers[ACTIONS] = { status: 200, body: { kind: "build", specHash: HASH } };
    await page.start();
    const find = (key: string) =>
      [...page.run.querySelectorAll("button"), ...page.run.querySelectorAll("textarea")].find((one) => one.getAttribute("data-key") === key);
    const click = async (key: string) => (find(key)?.fire("click"), await new Promise((resolve) => setTimeout(resolve, 10)));
    return { page, find, click };
  }

  it("sends an approval of the very spec it shows, once, and shows at once where the run is then", async () => {
    const { page, find, click } = await gate();
    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: { ...GATE, state: { kind: "build", specHash: HASH } } };
    find("act-approve")?.focus();
    find("act-approve")?.fire("click");
    // Clicked again before the answer.
    find("act-approve")?.fire("click");
    await click("nothing");
    expect(page.sent).toEqual([{ path: ACTIONS, type: "application/json", body: { kind: "approve", specHash: HASH } }]);
    expect(page.asked.find(({ path }) => path === ACTIONS)?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(find("act-approve")).toBeUndefined();
    // The button is gone; the keyboard stays with the run.
    expect(page.document.activeElement).toBe(page.run);
  });

  it("keeps the notes for a revision while the page around them changes, and sends them as written", async () => {
    const { page, find, click } = await gate();
    await click("open-revise");
    const field = find("notes");
    expect(page.document.activeElement).toBe(field);
    if (field !== undefined) Object.assign(field, { value: "Also cover\n<b>SAVE20</b>", selectionStart: 4, selectionEnd: 6 });
    field?.fire("input");
    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: { ...GATE, title: "Discount codes, again" } };
    await page.refresh();
    expect(find("notes")).not.toBe(field);
    expect(find("notes")).toMatchObject({ value: "Also cover\n<b>SAVE20</b>", selectionStart: 4, selectionEnd: 6 });
    expect(page.document.activeElement).toBe(find("notes"));
    await click("act-revise");
    expect(page.sent.map(({ body }) => body)).toEqual([{ kind: "revise", specHash: HASH, notes: "Also cover\n<b>SAVE20</b>" }]);
    expect(find("notes")).toBeUndefined();
    // Sent, so not there the next time.
    await click("open-revise");
    expect(find("notes")?.value).toBe("");
  });

  it("cancels only after a second click, and retries with one", async () => {
    const { page, find, click } = await gate();
    await click("open-cancel");
    expect(page.sent).toEqual([]);
    await click("close");
    expect(find("act-cancel")).toBeUndefined();
    await click("open-cancel");
    await click("act-cancel");
    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: { ...GATE, state: { kind: "failed", from: { kind: "intake" }, reason: "x" } } };
    await page.refresh();
    await click("act-retry");
    expect(page.sent.map(({ body }) => body)).toEqual([{ kind: "cancel" }, { kind: "retry" }]);
  });

  it("says why an action was not done, or that it does not know, and lets a person try again with their notes kept", async () => {
    const { page, find, click } = await gate();
    await click("open-revise");
    if (find("notes") !== undefined) Object.assign(find("notes") ?? {}, { value: "More" });
    find("notes")?.fire("input");
    page.answers[ACTIONS] = { status: 409, body: { error: "the spec has changed since this page showed it: read it again first" } };
    await click("act-revise");
    expect(page.run.textContent).toContain("the spec has changed since this page showed it");
    expect(find("notes")?.value).toBe("More");
    page.answers[ACTIONS] = "down";
    await click("act-revise");
    expect(page.run.textContent).toContain("Greenwright did not answer");
    expect(page.run.textContent).not.toContain("the spec has changed");
    page.answers[ACTIONS] = { status: 200, body: {} };
    await click("act-revise");
    expect(page.sent).toHaveLength(3);
    expect(page.run.textContent).not.toContain("Greenwright did not answer");
    // A token that no longer works shows how to get in, as everywhere.
    page.answers[ACTIONS] = { status: 401, body: { error: "the token is missing or wrong" } };
    page.answers["/api/overview"] = { status: 401, body: { error: "the token is missing or wrong" } };
    await click("act-approve");
    expect(page.view.textContent).toContain("greenwright dashboard");
  });
});

describe("merging a run's pull request from its panel (ADR-0025)", () => {
  afterEach(() => vi.restoreAllMocks());
  const RUN_7 = "/api/issues/acme/shop/7";
  const HEADS = ["a", "b"].map((letter) => letter.repeat(40)) as [string, string];
  const pull = (headSha: string, more: Partial<MergeView> = {}): { status: number; body: MergeView } => ({
    status: 200,
    body: { pull: 31, headSha, base: "main", commits: 6, files: 4, additions: 120, deletions: 8, checks: [], method: "merge", ...more },
  });
  async function gate() {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const page = tab("#/acme/shop/7", { token: TOKEN });
    page.answers[RUN_7] = { status: 200, body: { ...DETAILS, state: { kind: "awaiting-pr-approval", specHash: "3f9c2e1a7b4d" }, pull: 31 } };
    page.answers[`${RUN_7}/merge`] = pull(HEADS[0]);
    page.answers[`${RUN_7}/actions`] = { status: 200, body: { kind: "merged" } };
    await page.start();
    const find = (key: string) => page.run.querySelectorAll("button").find((one) => one.getAttribute("data-key") === key);
    const click = async (key: string) => (find(key)?.fire("click"), await new Promise((resolve) => setTimeout(resolve, 10)));
    const reads = () => page.asked.filter(({ path }) => path === `${RUN_7}/merge`).length;
    // GitHub's answer comes after the run itself is there.
    await click("nothing");
    const later = async (ms: number) => ((now += ms), await page.refresh());
    return { page, find, click, reads, later };
  }

  it("merges the commit it shows, after a second click, and shows at once that the run is over", async () => {
    const { page, find, click } = await gate();
    await click("open-merge");
    expect(page.sent).toEqual([]);
    // Enter, pressed once too often, does not merge.
    expect(page.document.activeElement).toBe(find("close"));
    page.answers[RUN_7] = { status: 200, body: { ...DETAILS, state: { kind: "merged" }, pull: 31 } };
    await click("act-merge");
    expect(page.sent).toEqual([{ path: `${RUN_7}/actions`, type: "application/json", body: { kind: "merge", headSha: HEADS[0] } }]);
    expect(find("open-merge")).toBeUndefined();
    expect(page.run.textContent).toContain("{✓}Your merge");
  });

  it("asks GitHub again now and then, and asks a person again when there is another commit than they were about to merge", async () => {
    const { page, find, click, reads, later } = await gate();
    await later(REFRESH_MS);
    expect(reads()).toBe(1);
    await click("open-merge");
    page.answers[`${RUN_7}/merge`] = pull(HEADS[0], { commits: 6, checks: [{ name: "late", state: "passed" }] });
    await later(MERGE_MS);
    expect(reads()).toBe(2);
    expect(page.run.textContent).toContain("late");
    expect(find("act-merge")).toBeDefined();
    page.answers[`${RUN_7}/merge`] = pull(HEADS[1], { commits: 7 });
    await later(MERGE_MS);
    expect(find("act-merge")).toBeUndefined();
    expect(page.run.textContent).toContain("Someone pushed to the pull request: look at it again.");
    expect(page.run.textContent).toContain("7\u00a0commits");
    await click("open-merge");
    await click("act-merge");
    expect(page.sent.map(({ body }) => body)).toEqual([{ kind: "merge", headSha: HEADS[1] }]);
  });

  it("says why it was not merged, and reads again how it stands", async () => {
    const { page, click, reads } = await gate();
    page.answers[`${RUN_7}/actions`] = { status: 409, body: { error: "it cannot be merged from here now: this check failed: build" } };
    page.answers[`${RUN_7}/merge`] = pull(HEADS[0], { problem: "this check failed: build" });
    await click("open-merge");
    await click("act-merge");
    expect(page.run.textContent).toContain("it cannot be merged from here now: this check failed: build");
    expect(reads()).toBe(2);
    expect(page.sent).toHaveLength(1);
  });

  it("says when that cannot be read, without asking over and over, and tries again when asked to", async () => {
    const { page, click, reads, later } = await gate();
    page.answers[`${RUN_7}/merge`] = "down";
    await later(MERGE_MS);
    expect(page.run.textContent).toContain("Greenwright did not answer");
    await later(REFRESH_MS);
    expect(reads()).toBe(2);
    page.answers[`${RUN_7}/merge`] = pull(HEADS[0]);
    await click("again-merge");
    expect(page.run.textContent).toContain("into main");
  });
});

describe("the tabs at the side", () => {
  const AGENTS = ["intake", "builder"].map((name) => ({ name, description: `What ${name} does.`, instructions: `You are the ${name}.`, maxTokens: 1024 }));
  const here = (page: ReturnType<typeof tab>) => [page["to-runs"].getAttribute("aria-current"), page["to-agents"].getAttribute("aria-current")];
  async function agents(hash: string) {
    const page = tab(hash, { token: TOKEN });
    page.answers["/api/agents"] = { status: 200, body: AGENTS };
    await page.start();
    return page;
  }

  it("are the runs and the agents, each with an address, and the runs' own controls only beside the runs", async () => {
    const page = await agents("#/");
    expect(here(page)).toEqual(["page", null]);
    expect(page.document.documentElement.getAttribute("data-tab")).toBe("runs");
    expect(page.waits.textContent).toBe("2");
    // Not asked for before someone looks.
    expect(page.asked.some(({ path }) => path === "/api/agents")).toBe(false);

    await page.go("#/agents");
    expect(here(page)).toEqual([null, "page"]);
    expect(page.document.documentElement.getAttribute("data-tab")).toBe("agents");
    expect(page.view.getAttribute("class")).toBe("agents-page");
    expect(page.view.textContent).toContain("You are the intake.");
    expect(page.view.textContent).not.toContain("Discount codes");
    expect(page.document.title).toBe("(2) Agents | Greenwright");
    // What waits is still counted there.
    page.answers["/api/overview"] = { status: 200, body: { ...OVERVIEW, waiting: [RUN] } };
    await page.refresh();
    expect(page.waits.textContent).toBe("1");
    expect(page.view.textContent).toContain("You are the intake.");
    expect(page.asked.at(-1)?.authorization).toBe(`Bearer ${TOKEN}`);

    await page.go("#/");
    expect(here(page)).toEqual(["page", null]);
    expect(page.view.getAttribute("class")).toBe("board");
    expect(page.view.textContent).toContain("Discount codes");
  });

  it("open an agent at its own address, from its first moment, and keep the view of the runs for later", async () => {
    const page = await agents("#/agents/builder");
    expect(page.view.textContent).toContain("You are the builder.");
    page["as-list"].fire("click");
    expect(page.view.textContent).toContain("You are the builder.");
    await page.go("#/agents/intake");
    expect(page.view.textContent).toContain("You are the intake.");
    expect(page.view.scrollTop).toBe(0);
    await page.go("#/acme/shop/7");
    // A run opens beside the runs.
    expect(here(page)).toEqual(["page", null]);
    expect(page.view.getAttribute("class")).toBe("list");
    expect(open(page)).toBe("true");
    await page.go("#/agents");
    expect(open(page)).toBe("false");
    expect(page.view.inert).toBe(false);
  });

  it("say why the agents cannot be shown, and show them when they can; without the token nothing stays", async () => {
    const page = tab("#/agents", { token: TOKEN });
    page.answers["/api/agents"] = { status: 500, body: { error: "the dashboard failed" } };
    await page.start();
    expect(page.view.textContent).toContain("The agents cannot be shown: the dashboard failed.");
    page.answers["/api/agents"] = { status: 200, body: AGENTS };
    await page.refresh();
    expect(page.view.textContent).toContain("You are the intake.");
    page.answers["/api/overview"] = { status: 401, body: { error: "the token is missing or wrong" } };
    await page.refresh();
    expect(page.view.textContent).toContain("greenwright dashboard");
    expect(page.view.textContent).not.toContain("You are the intake.");
    expect(page.waits.textContent).toBe("");
  });
});

describe("the page's app (ADR-0024)", () => {
  it("takes the token out of the address at once, keeps it for this tab, and sends it in the header only", async () => {
    const page = tab(`#${TOKEN}`);
    await page.start();
    expect(page.location.hash).toBe("#/");
    expect(page.session.get("greenwright-token")).toBe(TOKEN);
    expect(page.kept.size).toBe(0);
    expect(page.asked).toEqual([{ path: "/api/overview", authorization: `Bearer ${TOKEN}` }]);
    expect(page.view.textContent).toContain("Discount codes");
    expect(page.view.textContent).not.toContain(TOKEN);
    expect(page.facts.textContent).toContain("build-box");
    // What waits shows in the tab's title too.
    expect(page.document.title).toBe("(2) Greenwright");
  });

  it("says how to get in without a token, and forgets one the server refuses, asking nothing more with it", async () => {
    const without = tab("");
    await without.start();
    expect(without.view.textContent).toContain("greenwright dashboard");
    expect(without.asked).toEqual([]);

    const old = tab("#/", { token: TOKEN });
    await old.start();
    old.answers["/api/overview"] = { status: 401, body: { error: "the token is missing or wrong" } };
    await old.refresh();
    // Nothing of what it knew stays behind.
    expect(old.view.textContent).toContain("greenwright dashboard");
    expect(old.view.textContent).not.toContain("Discount codes");
    expect(old.facts.textContent).toBe("");
    expect(old.session.size).toBe(0);
    await old.refresh();
    expect(old.asked).toHaveLength(2);
    // A new address, opened in the same tab, lets it in again.
    old.answers["/api/overview"] = { status: 200, body: OVERVIEW };
    await old.go(`#${"n".repeat(43)}`);
    expect(old.asked.at(-1)?.authorization).toBe(`Bearer ${"n".repeat(43)}`);
    expect(old.view.textContent).toContain("Discount codes");
  });

  it("opens a run beside the board at the run's own address, and closes it with Escape or a click beside it, back at its card", async () => {
    const page = tab("#/", { token: TOKEN });
    await page.start();
    expect(open(page)).toBe("false");
    await page.go("#/acme/shop/7");
    expect(page.asked.slice(1).map(({ path }) => path)).toEqual([
      "/api/overview",
      "/api/issues/acme/shop/7",
      "/api/issues/acme/shop/7/output?after=0",
      "/api/issues/acme/shop/7/spec",
    ]);
    expect(page.run.querySelectorAll("h1").map((heading) => heading.textContent)).toEqual(["Discount codes"]);
    expect(open(page)).toBe("true");
    expect(page.document.title).toBe("Discount codes | Greenwright");
    // The board stays, but the keyboard goes to the run.
    expect(page.view.textContent).toContain("Discount codes");
    expect(page.view.inert).toBe(true);
    expect(page.document.activeElement).toBe(page.run);

    await page.press("Escape");
    expect(page.location.hash).toBe("#/");
    expect(open(page)).toBe("false");
    expect(page.view.inert).toBe(false);
    expect(page.document.activeElement?.getAttribute("href")).toBe("#/acme/shop/7");
    await page.go("#/acme/shop/7");
    page.shade.fire("click");
    expect(page.location.hash).toBe("#/");

    await page.go("#/acme/shop/8");
    expect(page.run.textContent).toContain("Greenwright does not know this issue");
    // An address that is no run's asks for nothing it was not meant to.
    const before = page.asked.length;
    await page.go("#/../../api/proof");
    expect(page.asked.slice(before).map(({ path }) => path)).toEqual(["/api/overview"]);
  });

  it("switches between board and list, one repository and all, light and dark, and remembers the view and the theme", async () => {
    const page = tab("#/", { token: TOKEN });
    await page.start();
    expect(page.view.querySelectorAll("section")).toHaveLength(6);
    page["as-list"].fire("click");
    expect(page.view.querySelectorAll("table")).toHaveLength(1);
    expect(page["as-list"].getAttribute("aria-pressed")).toBe("true");
    expect(page["as-board"].getAttribute("aria-pressed")).toBe("false");

    expect(page.repo.children.map((option) => option.textContent)).toEqual(["All repositories", "acme/shop", "acme/blog"]);
    page.repo.value = "acme/blog";
    page.repo.fire("change");
    expect(page.view.textContent).toContain("Feeds");
    expect(page.view.textContent).not.toContain("Discount codes");
    page.repo.value = "All repositories";
    page.repo.fire("change");
    expect(page.view.textContent).toContain("Discount codes");

    // The system is dark here: the first switch makes the page light.
    page.theme.fire("click");
    expect(page.document.documentElement.getAttribute("data-theme")).toBe("light");
    page.theme.fire("click");
    expect(page.document.documentElement.getAttribute("data-theme")).toBe("dark");

    const again = tab("#/", { token: TOKEN, kept: Object.fromEntries(page.kept) });
    await again.start();
    expect(again.view.querySelectorAll("table")).toHaveLength(1);
    expect(again.document.documentElement.getAttribute("data-theme")).toBe("dark");
    // A browser that keeps nothing for the page still shows it, and still switches.
    const blocked = tab("#/", { token: TOKEN, blocked: true });
    await blocked.start();
    blocked["as-list"].fire("click");
    expect(blocked.view.querySelectorAll("table")).toHaveLength(1);
  });

  it("asks again every five seconds, only while it can be seen, and leaves alone what did not change", async () => {
    const page = tab("#/", { token: TOKEN });
    await page.start();
    expect(REFRESH_MS).toBe(5_000);
    expect(page.intervals()).toContain(REFRESH_MS);
    const shown = page.view.children;
    // Only the server's clock moved, by less than the page shows.
    page.answers["/api/overview"] = { status: 200, body: { ...OVERVIEW, nowMs: NOW + 1 } };
    await page.refresh();
    expect(page.asked).toHaveLength(2);
    expect(page.view.children).toBe(shown);

    // A change is shown; the card that had the keyboard's focus has it still, and a scrolled column stays where it was.
    page.view
      .querySelectorAll("a")
      .find((link) => link.getAttribute("href") === "#/acme/shop/7")
      ?.focus();
    const before = page.document.activeElement;
    const [column] = page.view.querySelectorAll("ul");
    if (column !== undefined) column.scrollTop = 120;
    page.answers["/api/overview"] = { status: 200, body: { ...OVERVIEW, recent: [{ ...RUN, number: 3, title: "Search", state: { kind: "merged" } }] } };
    await page.refresh();
    expect(page.view.textContent).toContain("Search");
    expect(page.document.activeElement).not.toBe(before);
    expect(page.document.activeElement?.getAttribute("href")).toBe("#/acme/shop/7");
    expect(page.view.querySelectorAll("ul")[0]?.scrollTop).toBe(120);

    page.document.hidden = true;
    await page.refresh();
    expect(page.asked).toHaveLength(3);
    await page.show();
    expect(page.asked).toHaveLength(4);
  });

  it("keeps showing what it knew when Greenwright stops answering, says so, and goes on when it is back", async () => {
    const page = tab("#/acme/shop/7", { token: TOKEN });
    await page.start();
    page.answers["/api/overview"] = "down";
    page.answers["/api/issues/acme/shop/7"] = "down";
    await page.refresh();
    expect(page.notice.textContent).toContain("Greenwright does not answer");
    expect(page.view.textContent).toContain("Discount codes");
    expect(page.run.textContent).toContain("Discount codes");
    page.answers["/api/overview"] = { status: 200, body: OVERVIEW };
    page.answers["/api/issues/acme/shop/7"] = { status: 200, body: DETAILS };
    await page.refresh();
    expect(page.notice.textContent).toBe("");

    page.answers["/api/overview"] = { status: 500, body: { error: "the store failed: disk I/O error" } };
    await page.refresh();
    expect(page.notice.textContent).toContain("the store failed: disk I/O error");
  });
});
