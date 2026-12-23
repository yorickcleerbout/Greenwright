import type { MergeView } from "@greenwright/core";
import { describe, expect, it } from "vitest";
import type { AgentView, IssueDetailsView, IssueView, Overview } from "../../src/index.js";
import type { Content, Tree } from "../../src/page/tree.js";
import {
  agentsPage,
  board,
  duration,
  facts,
  list,
  money,
  notices,
  outputLine,
  problemPanel,
  runPanel,
  specShown,
  stageOfOutput,
  staleNote,
  tokenPage,
  waits,
} from "../../src/page/views.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 22, 12);
const HASH = "3f9c2e1a7b4d".padEnd(64, "0");
const BUILD = { kind: "build", specHash: HASH } as const;
const GATE = { kind: "awaiting-spec-approval", specHash: HASH } as const;
const PULL = { kind: "awaiting-pr-approval", specHash: HASH } as const;

type Contents = Content | readonly Content[];
const each = (content: Contents): readonly Content[] => (Array.isArray(content) ? (content as readonly Content[]) : [content as Content]);
const all = (content: Contents): Tree[] => each(content).flatMap((one) => (typeof one === "string" ? [] : [one, ...all(one.children)]));
/** What a person reads, a space between elements, with ordinary spaces where the page keeps a number and its unit together. */
const text = (content: Contents): string =>
  each(content)
    .map((one) => (typeof one === "string" ? one : text(one.children)))
    .join(" ")
    .replaceAll("\u00a0", " ")
    .replace(/\s+/g, " ")
    .trim();
const classed = (content: Contents, name: string) => all(content).filter((tree) => tree.attributes.class?.split(" ").includes(name));
const links = (content: Contents) => all(content).flatMap((tree) => (tree.attributes.href === undefined ? [] : [tree.attributes.href]));

const issue = (state: IssueView["state"], more: Partial<IssueView> = {}): IssueView => ({
  repo: "acme/shop",
  number: 7,
  title: "Discount codes",
  state,
  sinceMs: NOW - 2 * HOUR,
  working: false,
  pickedUpAtMs: NOW - 5 * HOUR,
  usage: { tokens: 1_234_567, costUsd: 1.234 },
  ...more,
});
const overview = (more: Partial<Overview> = {}): Overview => ({
  host: "build-box",
  nowMs: NOW,
  repos: [{ name: "acme/shop", watching: true }],
  ready: [],
  waiting: [],
  running: [],
  stuck: [],
  recent: [],
  agents: { working: 1, max: 2 },
  totals: { month: { sinceMs: new Date(2026, 11, 1).getTime(), tokens: 3_100_000, costUsd: 12.4 }, merged: 14, medianTimeToMergeMs: 200 * MINUTE },
  ...more,
});
/** Each column of the board: its heading, and what its cards say. */
const columns = (shown: Overview, repo?: string) =>
  all(board(shown, repo))
    .filter((tree) => tree.tag === "section")
    .map((column) => ({ heading: text(column.children[0] ?? ""), cards: classed(column, "card").map((card) => text(card)) }));

const FULL = overview({
  ready: [
    { repo: "acme/shop", number: 40, title: "Wish <b>list</b>" },
    { repo: "acme/blog", number: 15, title: "Tags" },
  ],
  waiting: [
    issue(PULL, { number: 31, title: "Gift cards", pull: 44, sinceMs: NOW - 26 * HOUR }),
    issue(GATE),
    issue({ kind: "needs-info", questions: ["Which page?", "Which browser?"] }, { number: 12, repo: "acme/blog", title: "Feeds" }),
  ],
  running: [
    issue(BUILD, { number: 38, title: "Delivery date", working: true, sinceMs: NOW - 16 * MINUTE }),
    issue({ kind: "baseline" }, { number: 14, title: "Dark mode" }),
    issue({ kind: "intake" }, { number: 39, title: "Refunds" }),
  ],
  stuck: [
    issue({ kind: "blocked", reason: "2 tests fail" }, { number: 9, title: "Links" }),
    issue({ kind: "failed", from: BUILD, reason: "the budget is spent" }, { number: 25, title: "Export" }),
  ],
  recent: [
    issue({ kind: "merged" }, { number: 22, title: "Search", finishedAtMs: NOW - 2 * HOUR }),
    issue({ kind: "cancelled", closedPull: 39 }, { number: 20, title: "Banner" }),
    issue({ kind: "declined", reason: "A support question." }, { number: 6, title: "Help" }),
  ],
});

describe("the board", () => {
  it("has a column for each part of the way, the two a person takes marked with the logo's braces, and each run where it is or stopped", () => {
    expect(columns(FULL)).toEqual([
      {
        // Picked up, but not begun: #39 waits as the others do.
        heading: "Ready 3",
        cards: [
          "acme/shop #39 2 h Refunds Waits for its turn",
          "acme/shop #40 Wish <b>list</b> Waits to be picked up",
          "acme/blog #15 Tags Waits to be picked up",
        ],
      },
      {
        heading: "Plan 3",
        cards: [
          "acme/blog #12 2 h Feeds Answer 2 questions",
          "acme/shop #9 2 h Links The existing tests fail",
          "acme/shop #14 2 h Dark mode Waits for its turn",
        ],
      },
      { heading: "{ } Approve: you 1", cards: ["acme/shop #7 2 h Discount codes Read and approve the spec"] },
      { heading: "Build 2", cards: ["acme/shop #25 2 h Export Failed: build", "acme/shop #38 16 min Delivery date Build"] },
      { heading: "{ } Merge: you 1", cards: ["acme/shop #31 1 day Gift cards Review and merge #44"] },
      {
        heading: "Done 3",
        cards: ["acme/shop #22 2 h Search Merged in 3 h", "acme/shop #20 2 h Banner Pull request #39 closed", "acme/shop #6 2 h Help Declined"],
      },
    ]);
  });

  it("opens a run from its card, and tells at a glance what is yours, stuck, at work and over", () => {
    const cards = classed(board(FULL), "card").map((card) => [card.attributes.href, card.attributes.class]);
    expect(cards).toContainEqual(["#/acme/shop/7", "card yours"]);
    expect(cards).toContainEqual(["#/acme/shop/25", "card bad"]);
    expect(cards).toContainEqual(["#/acme/shop/22", "card good"]);
    expect(cards).toContainEqual(["#/acme/shop/20", "card off"]);
    // There is no run to open yet: its issue on GitHub is all there is.
    expect(cards).toContainEqual(["https://github.com/acme/shop/issues/40", "card"]);
    // Only a run whose agents work now shows that it does.
    expect(classed(board(FULL), "spin")).toHaveLength(1);
  });

  it("shows one repository when asked to, and names a run without a title by its number", () => {
    expect(columns(FULL, "acme/blog").flatMap(({ cards }) => cards)).toEqual([
      "acme/blog #15 Tags Waits to be picked up",
      "acme/blog #12 2 h Feeds Answer 2 questions",
    ]);
    const { title: _, ...untitled } = issue(GATE);
    expect(columns(overview({ waiting: [untitled] }))[2]?.cards).toEqual(["acme/shop #7 2 h Issue #7 Read and approve the spec"]);
  });

  it("says what to do when it is empty", () => {
    const said = text(board(overview()));
    expect(said).toContain("Add the wright label to an issue to start a run.");
    expect(said).toContain("Nothing waits for you here.");
    expect(columns(overview()).map(({ heading }) => heading)[0]).toBe("Ready 0");
  });
});

describe("a run at work, on the board", () => {
  it("shows the last thing its agent did, as text; one without news shows nothing of the kind", () => {
    const working = issue(BUILD, { working: true, latest: "read <b>src/cart.js</b>" });
    const cards = classed(board(overview({ running: [working, issue(BUILD, { number: 8 })] })), "card");
    expect(cards.map((card) => classed(card, "latest").map((latest) => text(latest)))).toEqual([["read <b>src/cart.js</b>"], []]);
  });
});

describe("the list", () => {
  it("has the same runs in the board's order, each with its way from label to merge drawn and said in words", () => {
    const rows = all(list(FULL))
      .filter((tree) => tree.tag === "tr")
      .slice(1);
    expect(rows.map((row) => /#\d+/.exec(text(row))?.[0])).toEqual(["#39", "#40", "#15", "#12", "#9", "#14", "#7", "#25", "#38", "#31", "#22", "#20", "#6"]);
    expect(links(rows[1] ?? "")).toEqual(["https://github.com/acme/shop/issues/40"]);
    expect(text(rows[1] ?? "")).toBe("Wish <b>list</b> acme/shop #40 Waits to be picked up");
    expect(links(rows[3] ?? "")).toEqual(["#/acme/blog/12"]);
    const way = (number: number) => {
      const line = classed(rows.find((row) => text(row).includes(`#${number} `)) ?? "", "way")[0];
      return [
        line?.attributes["aria-label"],
        line?.children.map((step) => (typeof step === "string" ? step : `${step.attributes.class}${text(step)}`)).join(","),
      ];
    };
    expect(way(38)).toEqual(["Stage 5 of 7: Build", "step done,step done,step done,gate done{✓},step here,step,gate{ }"]);
    expect(way(25)[1]).toBe("step done,step done,step done,gate done{✓},step stuck,step,gate{ }");
    expect(way(7)).toEqual(["Stage 4 of 7: Your approval", "step done,step done,step done,gate here{ },step,step,gate{ }"]);
    expect(way(22)[0]).toBe("All 7 stages done");
    // Cancelled: how far it got is in its history, not in its state.
    expect(way(20)).toEqual([undefined, undefined]);
    expect(text(list(FULL, "acme/other"))).toContain("No runs yet");
  });
});

const SPEC = {
  specHash: HASH,
  spec: "# Discount codes\n\n## Problem\n\nPay less, <b>please</b>.\n",
  plan: "# Plan\n\n## Test list\n\n1. **SAVE10 takes 10% off** (AC1)\n   Fails first with: 50\n",
};

describe("the panel of one run", () => {
  const T = NOW - 5 * HOUR;
  const TO_BUILD: IssueDetailsView["history"] = [
    { to: "intake", atMs: T, source: "label", actor: "tara" },
    { from: "intake", to: "baseline", atMs: T + MINUTE, source: "greenwright" },
    { from: "baseline", to: "spec-and-plan", atMs: T + 3 * MINUTE, source: "greenwright" },
    { from: "spec-and-plan", to: "awaiting-spec-approval", atMs: T + 7 * MINUTE, source: "greenwright" },
    { from: "awaiting-spec-approval", to: "build", atMs: T + 67 * MINUTE, source: "comment", actor: "wanda" },
  ];
  const details = (state: IssueView["state"], history: IssueDetailsView["history"], more: Partial<IssueView> = {}): IssueDetailsView => ({
    ...issue(state, more),
    history,
  });
  /** Each stage: how it stands, and what it says. */
  const stages = (run: IssueDetailsView) => classed(runPanel(run, NOW), "stage").map((stage) => [stage.attributes.class?.replace("stage ", ""), text(stage)]);

  it("lists the seven stages, how long each took, who let it through, and which one is at work", () => {
    expect(stages(details(BUILD, TO_BUILD, { working: true, sinceMs: T + 67 * MINUTE }))).toEqual([
      ["done", "✓ Read the issue label added by tara 1 min"],
      ["done", "✓ Existing tests 2 min"],
      ["done", "✓ Spec and plan 4 min"],
      ["done gate", "{✓} Your approval by wanda 1 h"],
      ["here", "Build at work 3 h 53 min"],
      ["todo", "○ Review"],
      ["todo gate", "{ } Your merge"],
    ]);
  });

  it("adds up a stage it came back to, and says when the spec needed no approval, or when what came before is not known", () => {
    const back: IssueDetailsView["history"] = [
      { to: "intake", atMs: T, source: "label", actor: "tara" },
      { from: "intake", to: "baseline", atMs: T + MINUTE, source: "greenwright" },
      { from: "baseline", to: "spec-and-plan", atMs: T + 3 * MINUTE, source: "greenwright" },
      { from: "spec-and-plan", to: "build", atMs: T + 7 * MINUTE, source: "greenwright" },
      { from: "build", to: "review", atMs: T + 17 * MINUTE, source: "greenwright" },
      { from: "review", to: "build", atMs: T + 20 * MINUTE, source: "greenwright" },
      { from: "build", to: "review", atMs: T + 25 * MINUTE, source: "greenwright" },
      { from: "review", to: "awaiting-pr-approval", atMs: T + 30 * MINUTE, source: "greenwright" },
      { from: "awaiting-pr-approval", to: "merged", atMs: T + 60 * MINUTE, source: "pull-request" },
    ];
    expect(stages(details({ kind: "merged" }, back, { pull: 31, finishedAtMs: T + 60 * MINUTE })).slice(3)).toEqual([
      ["done gate", "{✓} Your approval not asked for"],
      ["done", "✓ Build 15 min"],
      ["done", "✓ Review 8 min"],
      ["done gate", "{✓} Your merge merged on GitHub 30 min"],
    ]);
    const restored = stages(details(BUILD, [{ to: "build", atMs: T, source: "restored" }]));
    expect(restored[0]).toEqual(["done", "✓ Read the issue"]);
    expect(text(runPanel(details(BUILD, [{ to: "build", atMs: T, source: "restored" }]), NOW))).toContain("What happened before is not known");
  });

  it("marks the stage a run failed in, without naming it twice", () => {
    const failed = details({ kind: "failed", from: BUILD, reason: "the budget is spent" }, [
      ...TO_BUILD,
      { from: "build", to: "failed", atMs: NOW, source: "greenwright" },
    ]);
    expect(stages(failed)[4]?.[0]).toBe("bad");
    expect(stages(failed)[4]?.[1]).toMatch(/^✗ Build failed 3 h 53 min the budget is spent/);
  });

  it("opens the stage that needs someone, with why and what to do", () => {
    const open = (state: IssueView["state"], more: Partial<IssueView> = {}) => {
      const [body] = classed(runPanel(details(state, TO_BUILD, more), NOW), "body");
      return { said: text(body ?? ""), links: links(body ?? "") };
    };
    const spec = open(GATE);
    expect(spec.said).toMatch(/Nothing is built until you approve/);
    const merge = open(PULL, { pull: 44 });
    expect(merge.said).toContain("Only a person merges");
    expect(merge.links).toEqual(["https://github.com/acme/shop/pull/44/files"]);
    expect(open({ kind: "needs-info", questions: ["Which page?", "Which <b>browser</b>?"] }).said).toMatch(/Which page\? Which <b>browser<\/b>\?/);
    expect(open({ kind: "failed", from: BUILD, reason: "the budget is spent" }).said).toMatch(/the budget is spent.*Retry/);
    expect(open({ kind: "blocked", reason: "2 tests fail" }).said).toMatch(/2 tests fail.*default branch.*Retry/);
  });

  it("has a stage's output behind its bar: open where the agents are or stopped, closed where they are done, and as a person chose", () => {
    const shown = (run: IssueDetailsView, chosen: ReadonlyMap<number, boolean> = new Map(), stages: ReadonlySet<number> = new Set([0, 2, 4])) =>
      classed(runPanel(run, NOW, { stages, chosen }), "stage").map((stage) => ({
        expanded: all(stage).find((tree) => tree.tag === "button")?.attributes["aria-expanded"],
        logs: all(stage)
          .filter((tree) => tree.tag === "pre")
          .map((log) => log.attributes["data-key"]),
      }));
    const none = { expanded: undefined, logs: [] };
    const closed = { expanded: "false", logs: [] };
    const working = details(BUILD, TO_BUILD, { working: true });
    expect(shown(working)).toEqual([closed, none, closed, closed, { expanded: "true", logs: ["log-4"] }, none, none]);
    expect(shown(details({ kind: "failed", from: BUILD, reason: "x" }, TO_BUILD))[4]).toEqual({ expanded: "true", logs: ["log-4"] });
    // At the gate, what the agents said is done and closed: the question for a person is what is open.
    expect(shown(details(GATE, TO_BUILD.slice(0, 4)))[2]).toEqual(closed);
    expect(
      shown(
        working,
        new Map([
          [2, true],
          [4, false],
        ]),
      ),
    ).toEqual([closed, none, { expanded: "true", logs: ["log-2"] }, closed, closed, none, none]);
    // Only what is still going on is live, and can be followed.
    const live = (run: IssueDetailsView) => classed(runPanel(run, NOW, { stages: new Set([4]), chosen: new Map() }), "live").map((foot) => text(foot));
    expect(live(working)).toEqual(["Live from the agent Follow again"]);
    expect(live(details({ kind: "failed", from: BUILD, reason: "x" }, TO_BUILD))).toEqual([]);
  });

  it("gives each line of output its time and its kind, tells a passing test from a failing one, and never reads it as markup", () => {
    const line = (kind: "note" | "say" | "print" | "refused", said: string) => {
      const tree = outputLine({ seq: 1, atMs: new Date(2026, 11, 22, 9, 5, 7).getTime(), stage: "build", kind, text: said });
      return [tree.attributes.class, text(tree)];
    };
    expect(line("note", "cloned <b>acme/shop</b>")).toEqual(["line note", "09:05:07 cloned <b>acme/shop</b>"]);
    expect(line("print", " ✓ adds up")).toEqual(["line print pass", "09:05:07 ✓ adds up"]);
    expect(line("print", " × adds up")).toEqual(["line print fail", "09:05:07 × adds up"]);
    expect(line("print", "not ok 3 - adds up")[0]).toBe("line print fail");
    expect(line("print", "ok 3 - adds up")[0]).toBe("line print pass");
    expect(line("print", "okay then")[0]).toBe("line print");
    expect(line("say", "✓ I am done")[0]).toBe("line say");
    expect((["intake", "baseline", "spec", "build", "review"] as const).map(stageOfOutput)).toEqual([0, 1, 2, 4, 5]);
  });

  describe("the spec and the plan", () => {
    type View = NonNullable<Parameters<typeof runPanel>[2]>;
    const shown = (state: IssueView["state"], view: Partial<View> = {}) =>
      runPanel(details(state, TO_BUILD), NOW, { stages: new Set(), chosen: new Map(), ...view });
    const keys = (panel: Content[]) =>
      all(panel).flatMap((tree) => (tree.tag === "button" ? [`${tree.attributes["data-key"]}${"disabled" in tree.attributes ? " disabled" : ""}`] : []));

    it("are there to read at the gate, before the buttons, so nobody has to leave for GitHub", () => {
      const panel = shown(GATE, { spec: SPEC });
      expect(text(classed(panel, "ask"))).toMatch(
        /Discount codes Problem Pay less, <b>please<\/b>\. Plan Test list 1\. SAVE10 takes 10% off.*3f9c2e1a7b4d.*Approve this spec Ask for changes/,
      );
      expect(
        classed(panel, "doc")
          .flatMap((doc) => all(doc))
          .map((tree) => tree.tag),
      ).toEqual(expect.arrayContaining(["h2", "h3", "p", "ol", "strong"]));
    });

    it("cannot be approved before they are there; when they cannot be read, GitHub still has them", () => {
      expect(keys(shown(GATE))).toEqual(["act-approve disabled", "open-revise disabled", "open-cancel"]);
      expect(text(shown(GATE))).toContain("Reading the spec");
      // Read before the spec was revised: not the one that waits.
      expect(keys(shown(GATE, { spec: { ...SPEC, specHash: "a".repeat(64) } }))[0]).toBe("act-approve disabled");
      const failed = shown(GATE, { spec: { problem: "GitHub <b>does not</b> answer" } });
      expect(text(failed)).toContain("GitHub <b>does not</b> answer");
      expect(keys(failed)).toEqual(["again-spec", "act-approve", "open-revise", "open-cancel"]);
      expect(links(classed(failed, "ask"))).toEqual(["https://github.com/acme/shop/issues/7"]);
    });

    it("can be opened again behind the approval while the run is built from them", () => {
      const at = (panel: Content[]) => classed(panel, "stage")[3];
      const closed = at(shown(BUILD));
      expect(all(closed ?? "").find((tree) => tree.tag === "button")?.attributes).toMatchObject({ "aria-expanded": "false", "data-key": "stage-3" });
      const open = at(shown(BUILD, { chosen: new Map([[3, true]]), spec: SPEC }));
      expect(text(open ?? "")).toContain("Pay less");
      expect(keys([open ?? ""])).toEqual(["stage-3"]);
      expect(all(at(shown({ kind: "merged" })) ?? "").some((tree) => tree.tag === "button")).toBe(false);

      const opened = new Map([[3, true]]);
      const none = new Map<number, boolean>();
      expect([
        specShown(GATE, none),
        specShown(BUILD, none),
        specShown(BUILD, opened),
        specShown({ kind: "failed", from: BUILD, reason: "x" }, opened),
      ]).toEqual([HASH, undefined, HASH, HASH]);
      expect(specShown({ kind: "intake" }, opened)).toBeUndefined();
    });
  });

  describe("what can be done there", () => {
    type View = NonNullable<Parameters<typeof runPanel>[2]>;
    const VIEW: View = { stages: new Set(), chosen: new Map() };
    const shown = (state: IssueView["state"], view: Partial<View> = {}) => runPanel(details(state, TO_BUILD), NOW, { ...VIEW, ...view });
    const buttons = (panel: Content[]) =>
      all(panel).flatMap((tree) =>
        tree.tag === "button" && tree.attributes["data-key"] !== "stage-3"
          ? [[tree.attributes["data-key"], text(tree), ...("disabled" in tree.attributes ? ["disabled"] : [])]]
          : [],
      );

    it("is approving or asking for changes at the gate, retrying what stopped, and cancelling whatever is not over", () => {
      const cancel = ["open-cancel", "Cancel this run"];
      expect(buttons(shown(GATE, { spec: SPEC }))).toEqual([["act-approve", "Approve this spec"], ["open-revise", "Ask for changes"], cancel]);
      expect(buttons(shown({ kind: "failed", from: BUILD, reason: "x" }))).toEqual([["act-retry", "Retry"], cancel]);
      expect(buttons(shown({ kind: "blocked", reason: "x" }))).toEqual([["act-retry", "Retry"], cancel]);
      expect(buttons(shown(BUILD))).toEqual([cancel]);
      expect(buttons(shown(PULL))).toEqual([cancel]);
      for (const over of [{ kind: "merged" }, { kind: "cancelled" }, { kind: "declined" }] as const) expect(buttons(shown(over))).toEqual([]);
    });

    it("asks for the notes of a revision, and whether to cancel for good, before anything is sent", () => {
      const revise = shown(GATE, { open: "revise" });
      expect(all(revise).find((tree) => tree.tag === "textarea")?.attributes).toMatchObject({
        "aria-label": "What should change",
        maxlength: "4000",
        "data-key": "notes",
      });
      expect(buttons(revise)).toEqual([
        ["act-revise", "Send"],
        ["close", "Never mind"],
        ["open-cancel", "Cancel this run"],
      ]);
      const cancel = shown(BUILD, { open: "cancel" });
      expect(text(cancel)).toContain("This stops the run for good");
      expect(buttons(cancel)).toEqual([
        ["act-cancel", "Cancel the run"],
        ["close", "Keep it going"],
      ]);
      // The run moved on while the notes were open: there is nothing to revise.
      expect(all(shown(BUILD, { open: "revise" })).some((tree) => tree.tag === "textarea")).toBe(false);
    });

    it("cannot be asked twice while it is on its way, and says why it was not done, as text", () => {
      expect(buttons(shown(GATE, { sending: true })).every((button) => button.includes("disabled"))).toBe(true);
      const [problem] = classed(shown(GATE, { problem: "the spec <b>changed</b>" }), "problem");
      expect([problem?.attributes.role, text(problem ?? "")]).toEqual(["alert", "the spec <b>changed</b>"]);
      expect(classed(shown(GATE), "problem")).toEqual([]);
    });

    describe("merging (ADR-0025)", () => {
      const HEAD = "7f3a2c91".padEnd(40, "0");
      const READY: MergeView = {
        pull: 44,
        headSha: HEAD,
        base: "main",
        commits: 6,
        files: 1,
        additions: 1_120,
        deletions: 8,
        checks: [
          { name: "greenwright / tdd", state: "passed" },
          { name: "<b>build</b>", state: "passed" },
        ],
        method: "merge",
      };
      const cancel = ["open-cancel", "Cancel this run"];
      const gate = (view: Partial<View>) => runPanel(details(PULL, TO_BUILD, { pull: 44 }), NOW, { ...VIEW, ...view });

      it("shows what would be merged and every check, sends a person to the changes first, and asks twice", () => {
        const panel = gate({ merge: READY });
        expect(text(panel)).toContain("6 commits in 1 file, +1,120 −8, into main");
        expect(classed(panel, "check").map((one) => text(one))).toEqual(["✓ greenwright / tdd", "✓ <b>build</b>"]);
        expect(links(panel)).toContain("https://github.com/acme/shop/pull/44/files");
        expect(buttons(panel)).toEqual([["open-merge", "Merge"], cancel]);

        const sure = gate({ merge: READY, open: "merge" });
        expect(text(sure)).toContain(
          "This merges commit 7f3a2c9 into main with a merge commit, closes the issue and deletes its branch. It cannot be undone here.",
        );
        expect(buttons(sure)).toEqual([["act-merge", "Merge pull request #44"], ["close", "Not yet"], cancel]);
        expect(text(gate({ merge: { ...READY, method: "squash" }, open: "merge" }))).toContain("into main as one commit,");
        expect(text(gate({ merge: { ...READY, method: "rebase" }, open: "merge" }))).toContain("into main commit by commit,");
        expect(buttons(gate({ merge: READY, open: "merge", sending: true })).every((button) => button.includes("disabled"))).toBe(true);
      });

      it("says why it cannot be merged from here, and has no button for it then, not even one left open", () => {
        const checks = [
          { name: "lint", state: "failed" },
          { name: "e2e", state: "running" },
        ] as const;
        const panel = gate({ merge: { ...READY, checks, problem: "this check <b>failed</b>: lint" }, open: "merge" });
        expect(text(panel)).toContain("It cannot be merged from here now: this check <b>failed</b>: lint.");
        expect(classed(panel, "check").map((one) => [one.attributes.class, text(one)])).toEqual([
          ["check failed", "✗ lint failed"],
          ["check running", "○ e2e still runs"],
        ]);
        expect(buttons(panel)).toEqual([cancel]);
        expect(links(panel)).toContain("https://github.com/acme/shop/pull/44");
      });

      it("says so while GitHub is asked, and when it cannot be, with the pull request to open there", () => {
        const asking = gate({});
        expect(text(asking)).toContain("Asking GitHub how the pull request stands…");
        expect(buttons(asking)).toEqual([cancel]);
        const unread = gate({ merge: { problem: "GitHub does not answer" } });
        expect(text(unread)).toContain("How the pull request stands cannot be shown here: GitHub does not answer.");
        expect(buttons(unread)).toEqual([["again-merge", "Try again"], cancel]);
        for (const panel of [asking, unread]) expect(links(panel)).toContain("https://github.com/acme/shop/pull/44/files");
      });

      it("shows in the run's stages where it was merged", () => {
        const merged = (source: "dashboard" | "pull-request") =>
          stages(details({ kind: "merged" }, [...TO_BUILD, { from: "awaiting-pr-approval", to: "merged", atMs: T + 90 * MINUTE, source }])).at(-1)?.[1];
        expect(merged("dashboard")).toContain("merged from the dashboard");
        expect(merged("pull-request")).toContain("merged on GitHub");
      });
    });

    it("shows in the run's stages when the spec was approved there", () => {
      const history = TO_BUILD.map(({ actor: _actor, ...change }) => (change.to === "build" ? { ...change, source: "dashboard" as const } : change));
      expect(stages(details(BUILD, history))[3]?.[1]).toBe("{✓} Your approval from the dashboard 1 h");
    });
  });

  it("says where a cancelled or declined run stopped", () => {
    const closed: IssueDetailsView["history"] = [
      { to: "awaiting-pr-approval", atMs: T, source: "restored" },
      { from: "awaiting-pr-approval", to: "cancelled", atMs: T + MINUTE, source: "pull-request" },
    ];
    expect(stages(details({ kind: "cancelled", closedPull: 39 }, closed)).at(-1)).toEqual(["off gate", "{ } Your merge Pull request #39 closed 1 min"]);
    // Failed first, then cancelled: it stopped where it failed.
    const failed: IssueDetailsView["history"] = [
      ...TO_BUILD,
      { from: "build", to: "failed", atMs: T + 70 * MINUTE, source: "greenwright" },
      { from: "failed", to: "cancelled", atMs: T + 90 * MINUTE, source: "dashboard" },
    ];
    expect(stages(details({ kind: "cancelled" }, failed)).map(([standing]) => standing)).toEqual([
      "done",
      "done",
      "done",
      "done gate",
      "off",
      "todo",
      "todo gate",
    ]);
    const declined: IssueDetailsView["history"] = [
      { to: "intake", atMs: T, source: "label", actor: "tara" },
      { from: "intake", to: "declined", atMs: T + MINUTE, source: "greenwright" },
    ];
    expect(stages(details({ kind: "declined", reason: "A support question." }, declined)).slice(0, 2)).toEqual([
      ["off", "○ Read the issue Declined 1 min A support question."],
      ["todo", "○ Existing tests"],
    ]);
  });

  it("is headed by the run's title, with its issue and pull request on GitHub, what it cost, and a way back", () => {
    const panel = runPanel(details(PULL, TO_BUILD, { pull: 44 }), NOW);
    expect(
      all(panel)
        .filter((tree) => tree.tag === "h1")
        .map((heading) => text(heading)),
    ).toEqual(["Discount codes"]);
    expect(text(panel)).toContain("$1.23, 1,234,567 tokens");
    const back = classed(panel, "close")[0]?.attributes;
    expect(back).toMatchObject({ href: "#/", "aria-label": "Close" });
    expect(links(panel)).toEqual(expect.arrayContaining(["https://github.com/acme/shop/issues/7", "https://github.com/acme/shop/pull/44"]));
    expect(text(problemPanel("Greenwright does not know this issue"))).toContain("Greenwright does not know this issue");
    expect(classed(problemPanel("x"), "close")).toHaveLength(1);
  });
});

describe("around the board", () => {
  it("says how busy the agents are, what this month cost and how long a run takes, and only what is known", () => {
    expect(facts(overview()).map((fact) => text(fact))).toEqual(["1 of 2 agents at work", "$12.40 in December", "3 h 20 min to merge", "build-box"]);
    const early = facts(overview({ agents: { working: 0, max: 2 }, totals: { month: { sinceMs: NOW, tokens: 0, costUsd: 0 }, merged: 0 } }));
    expect(early.map((fact) => text(fact))).toEqual(["No agent at work", "$0.00 in December", "build-box"]);
  });

  it("says which repositories are not watched and why, and how to add the first one", () => {
    expect(notices(overview())).toEqual([]);
    const repos = [
      { name: "acme/shop", watching: true },
      { name: "acme/web", watching: false, problem: "its config is not merged" },
    ];
    expect(text(notices(overview({ repos })))).toBe("acme/web is not watched yet: its config is not merged");
    expect(text(notices(overview({ repos: [] })))).toContain("greenwright repo add <owner/name>");
  });

  it("says how to get in, and since when the page is out of date", () => {
    expect(text(tokenPage())).toMatch(/token.*greenwright dashboard/);
    expect(text(staleNote(NOW))).toMatch(/Greenwright does not answer.*greenwright service status/);
  });
});

describe("durations and money", () => {
  it("are said as a person would, a number and its unit never on two lines", () => {
    expect([0, 59_000, 4 * MINUTE, HOUR, 200 * MINUTE, 23 * HOUR, 26 * HOUR, 60 * HOUR].map((ms) => text(duration(ms)))).toEqual([
      "under a minute",
      "under a minute",
      "4 min",
      "1 h",
      "3 h 20 min",
      "23 h",
      "1 day",
      "2 days",
    ]);
    expect(duration(200 * MINUTE)).toBe("3\u00a0h 20\u00a0min");
    expect([0, 0.002, 0.43, 1234.5].map(money)).toEqual(["$0.00", "less than $0.01", "$0.43", "$1,234.50"]);
  });
});

describe("the agents", () => {
  const AGENTS: AgentView[] = [
    { name: "intake", description: "Decides whether an issue is ready.", instructions: "You are the intake step.", maxTokens: 1024 },
    {
      name: "spec-writer",
      description: "Writes the <b>spec</b>.",
      instructions: "You are the **spec writer**.\n\n- problem: what is `wrong`\n- constraints: <script>rules</script>",
      maxTokens: 8192,
      maxTurns: 25,
      readBudget: 400_000,
      model: { name: "claude-sonnet-5-6", provider: "anthropic" },
    },
  ];
  const read = (chosen?: string) => classed(agentsPage(AGENTS, chosen), "agent")[0] ?? "";
  const facts = (tree: Content) => all(tree).flatMap((one) => (one.tag === "div" && one.attributes.class === "fact" ? [text(one)] : []));

  it("are listed in the order they work, each at an address of its own, with the one that is open marked", () => {
    const [side] = classed(agentsPage(AGENTS, "spec-writer"), "agents");
    expect(links(side ?? "")).toEqual(["#/agents/intake", "#/agents/spec-writer"]);
    expect(all(side ?? "").flatMap((one) => (one.tag === "a" ? [[text(one), one.attributes["aria-current"]]] : []))).toEqual([
      ["Intake Read the issue", undefined],
      ["Spec writer Spec and plan", "true"],
    ]);
  });

  it("each show what they are told, formatted, with their model and how far they may go", () => {
    const agent = read("spec-writer");
    expect(all(agent).find((one) => one.tag === "h1")?.children).toEqual(["Spec writer"]);
    expect(text(agent)).toContain("Writes the <b>spec</b>.");
    expect(facts(agent)).toEqual([
      "Model claude-sonnet-5-6, by anthropic",
      "One answer at most 8,192 tokens",
      "One run at most 25 turns, reading at most 400,000 characters",
    ]);
    const [doc] = classed(agent, "doc");
    expect(all(doc ?? "").map((one) => one.tag)).toEqual(["div", "p", "strong", "ul", "li", "code", "li"]);
    expect(text(doc ?? "")).toContain("<script>rules</script>");
  });

  it("are shown without the line breaks that only keep their files narrow, and with those that mean something", () => {
    const long = "word ".repeat(18).trim();
    const instructions = [
      `${long}`,
      "goes on.",
      "Short.",
      "Next.",
      `- ${long}`,
      "  goes on too.",
      `- ${long}`,
      "After the list.",
      "",
      `Answer with ${long}:`,
      '{"verdict": "pass"}',
      '{"verdict": "no",',
      ' "why": ""}',
    ];
    const [doc] = classed(agentsPage([{ ...(AGENTS[0] as AgentView), instructions: instructions.join("\n") }], undefined), "doc");
    expect(all(doc ?? "").flatMap((one) => (one.tag === "p" || one.tag === "li" ? [one.children.join("")] : []))).toEqual([
      `${long} goes on.\nShort.\nNext.`,
      `${long} goes on too.`,
      long,
      "After the list.",
      `Answer with ${long}:\n{"verdict": "pass"}\n{"verdict": "no",\n "why": ""}`,
    ]);
  });

  it("start with the first, and say what is not there: a model, or the agent itself", () => {
    expect(facts(read())).toEqual(["Model none yet: set one in ~/.greenwright/config.yml", "One answer at most 1,024 tokens"]);
    expect(text(read("nobody"))).toBe("There is no agent called nobody.");
  });

  it("leave room for how many runs wait for a person, on the tab of the runs", () => {
    expect(text(waits(FULL))).toBe(String(FULL.waiting.length));
    expect(all(waits(FULL))[0]?.attributes.title).toBe(`${FULL.waiting.length}\u00a0runs wait for you`);
    expect(text(waits({ ...FULL, waiting: FULL.waiting.slice(0, 1) }))).toBe("1");
    expect(all(waits({ ...FULL, waiting: FULL.waiting.slice(0, 1) }))[0]?.attributes.title).toBe("1\u00a0run waits for you");
    expect(waits(overview())).toEqual([]);
  });
});
