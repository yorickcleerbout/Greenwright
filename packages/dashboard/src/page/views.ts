// What each part of the page says (ADR-0024), as descriptions for render.
// Pure: the same data always gives the same page. Links are built from
// repository names and numbers, never from text.
import type { IssueState, MergeView, KeptOutputLine, OutputStage, SpecText, StateChange } from "@greenwright/core";
import type { AgentView, IssueDetailsView, IssueView, Overview, ReadyIssue } from "../source.js";
import { markdown } from "./markdown.js";
import { h, type Content, type Tree } from "./tree.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Between a number and its unit, so a line never breaks there. */
const NBSP = "\u00a0";

/** How much of a spec hash is shown: enough to approve with (ADR-0005). */
const SHOWN_HASH_LENGTH = 12;

type Kind = IssueState["kind"];

/** The way from a label to a merge. A gate is a stage a person takes, drawn as the logo's braces. */
const STAGES = [
  { name: "Read the issue", gate: false },
  { name: "Existing tests", gate: false },
  { name: "Spec and plan", gate: false },
  { name: "Your approval", gate: true },
  { name: "Build", gate: false },
  { name: "Review", gate: false },
  { name: "Your merge", gate: true },
] as const;
const APPROVAL = 3;
const MERGE = 6;

/** The stage each state belongs to; absent for those that do not say, and STAGES.length once every stage is done. */
const STAGE_OF: Readonly<Partial<Record<Kind, number>>> = {
  intake: 0,
  "needs-info": 0,
  baseline: 1,
  blocked: 1,
  "spec-and-plan": 2,
  "awaiting-spec-approval": APPROVAL,
  build: 4,
  review: 5,
  "awaiting-pr-approval": MERGE,
  merged: STAGES.length,
};

/** The board's columns, and the last stage each holds; none for what has not begun. */
const COLUMNS = [
  { name: "Ready", upTo: -1, gate: false, empty: h("span", {}, "Add the ", h("code", {}, "wright"), " label to an issue to start a run.") },
  { name: "Plan", upTo: 2, gate: false, empty: "Nothing is being planned." },
  { name: "Approve: you", upTo: APPROVAL, gate: true, empty: "Nothing waits for you here." },
  { name: "Build", upTo: 5, gate: false, empty: "Nothing is being built." },
  { name: "Merge: you", upTo: MERGE, gate: true, empty: "Nothing waits for you here." },
  { name: "Done", upTo: STAGES.length, gate: false, empty: "No run has ended yet." },
] as const;

/** How a run stands, for its colour: a person's turn, stuck, merged, over without a merge, or on its way. */
type Tone = "yours" | "bad" | "good" | "off" | "";

/** The board: a column for each part of a run's way, and one for what is over. */
export function board(overview: Overview, repo?: string): Content[] {
  return columnsOf(overview, repo).map(({ name, gate, empty, runs, ready }) =>
    h(
      "section",
      { class: gate ? "column gate" : "column" },
      h("h2", {}, gate ? h("span", { class: "braces" }, "{ }") : undefined, name, " ", h("span", { class: "count" }, String(runs.length + ready.length))),
      runs.length + ready.length === 0
        ? h("p", { class: "empty" }, empty)
        : h("ul", { class: "cards" }, ...[...runs.map((run) => card(run, overview.nowMs)), ...ready.map(readyCard)].map((shown) => h("li", {}, shown))),
    ),
  );
}

/** The same runs, one under the other. */
export function list(overview: Overview, repo?: string): Content[] {
  const columns = columnsOf(overview, repo);
  const rows = columns.flatMap((column) => [...column.runs.map((run) => runRow(run, overview.nowMs)), ...column.ready.map(readyRow)]);
  if (rows.length === 0) {
    return [h("p", { class: "empty" }, "No runs yet. Add the ", h("code", {}, "wright"), " label to an issue to start one.")];
  }
  return [
    h(
      "table",
      {},
      h("thead", {}, h("tr", {}, ...["Run", "Where it is", "What it needs", "Since"].map((name) => h("th", { scope: "col" }, name)))),
      h("tbody", {}, ...rows),
    ),
  ];
}

/** A run in the list. */
function runRow(run: IssueView, nowMs: number): Tree {
  return h(
    "tr",
    {},
    h("td", {}, h("a", { class: "title", href: addressOf(run) }, titleOf(run)), h("span", { class: "name" }, `${nameOf(run)} `)),
    h("td", {}, wayOf(run)),
    h("td", { class: `status ${toneOf(run.state)}` }, statusOf(run)),
    h("td", { class: "since" }, since(run, nowMs)),
  );
}

const TO_COME = "Waits to be picked up";

/** An issue that waits to be picked up, in the list: there is no run to open yet, so it opens on GitHub. */
function readyRow(issue: ReadyIssue): Tree {
  return h(
    "tr",
    {},
    h("td", {}, h("a", { class: "title", href: issueAddress(issue) }, issue.title), h("span", { class: "name" }, `${nameOf(issue)} `)),
    h("td", {}),
    h("td", { class: "status" }, TO_COME),
    h("td", {}),
  );
}

/** The same, on the board. */
function readyCard(issue: ReadyIssue): Tree {
  return h(
    "a",
    { class: "card", href: issueAddress(issue) },
    h("span", { class: "top" }, h("span", {}, nameOf(issue))),
    h("span", { class: "title" }, issue.title),
    h("span", { class: "status" }, TO_COME),
  );
}

/** How a person looks at the panel, and what they are asking there. */
export interface PanelView {
  /** Which stages have output to show, and which of them a person opened or closed; the others follow the run. */
  readonly stages: ReadonlySet<number>;
  readonly chosen: ReadonlyMap<number, boolean>;
  /** The spec in the run's state, or why it cannot be shown; undefined while it is still being read. */
  readonly spec?: SpecText | { readonly problem: string } | undefined;
  /** What is open to fill in or confirm: the notes for a revision, or whether to cancel for good. */
  readonly open?: "revise" | "cancel" | "merge" | undefined;
  /** How the pull request stands on GitHub, or why that cannot be read; undefined while it is still being asked. */
  readonly merge?: MergeView | { readonly problem: string } | undefined;
  /** Whether an action is on its way: nothing else can be asked until its answer. */
  readonly sending?: boolean;
  /** Why the last action was not carried out. */
  readonly problem?: string | undefined;
}

/** The spec a run waits on or is built from, by its hash, when its panel shows it now: at the gate, or opened later. */
export function specShown(state: IssueState, chosen: ReadonlyMap<number, boolean>): string | undefined {
  return state.kind === "awaiting-spec-approval" || chosen.get(APPROVAL) === true ? specOf(state) : undefined;
}

/** The hash of the spec in a run's state; a failed run has that of the stage it failed in. */
function specOf(state: IssueState): string | undefined {
  const at = state.kind === "failed" ? state.from : state;
  return "specHash" in at ? at.specHash : undefined;
}

/** The spec and the plan to read, or what there is to say while they are not there. */
function docOf(specHash: string, { spec }: PanelView): Content[] {
  if (spec !== undefined && "problem" in spec) {
    return [
      h("p", { class: "problem", role: "alert" }, "The spec cannot be shown here: ", spec.problem, "."),
      row(h("button", { class: "quiet", type: "button", "data-key": "again-spec" }, "Try again")),
    ];
  }
  if (spec === undefined || spec.specHash !== specHash) return [h("p", { class: "empty" }, "Reading the spec from GitHub…")];
  return [h("div", { class: "doc" }, ...markdown(spec.spec)), h("div", { class: "doc" }, ...markdown(spec.plan))];
}

/** The place on the panel of a stage that has output. */
export function stageOfOutput(stage: OutputStage): number {
  return OUTPUT_AT[stage];
}
const OUTPUT_AT: Readonly<Record<OutputStage, number>> = { intake: 0, baseline: 1, spec: 2, build: 4, review: 5 };

/** How test runners mark a test that passed, and one that did not. */
const PASSED = /^\s*(?:[✓✔√]|(?:PASS|ok)\b)/;
const FAILED = /^\s*(?:[✗✘✖×]|(?:FAIL|not ok)\b)/;

/** A line of a stage's output. */
export function outputLine({ kind, text, atMs }: KeptOutputLine): Tree {
  const result = kind !== "print" ? "" : PASSED.test(text) ? " pass" : FAILED.test(text) ? " fail" : "";
  const at = new Date(atMs);
  return h("span", { class: `line ${kind}${result}` }, h("time", { datetime: at.toISOString() }, at.toLocaleTimeString("en-GB")), " ", text);
}

const AS_IT_IS: PanelView = { stages: new Set(), chosen: new Map() };

/** One run, stage by stage. A stage's output is an empty `pre` here, which the page fills as it comes. */
export function runPanel(run: IssueDetailsView, nowMs: number, view: PanelView = AS_IT_IS): Content[] {
  const { usage, history } = run;
  return [
    h(
      "div",
      { class: "head" },
      h("div", {}, h("h1", {}, titleOf(run)), h("p", { class: "meta" }, h("span", {}, nameOf(run)), github(run), used(usage))),
      h("a", { class: "close", href: "#/", "aria-label": "Close" }, "✕"),
    ),
    history[0]?.source === "restored" ? h("p", { class: "empty" }, "What happened before is not known: Greenwright found this run again partway.") : undefined,
    view.problem === undefined ? undefined : h("p", { class: "problem", role: "alert" }, view.problem),
    h("ol", { class: "stages" }, ...stagesOf(run, nowMs, view)),
    cancelOf(run, view),
  ].filter((part) => part !== undefined);
}

/** A run that cannot be shown, and why. */
export function problemPanel(problem: string): Content[] {
  return [
    h("div", { class: "head" }, h("h1", {}, "This run cannot be shown"), h("a", { class: "close", href: "#/", "aria-label": "Close" }, "✕")),
    h("p", { class: "reason" }, problem),
  ];
}

/** The figures in the page's header. */
export function facts({ agents, totals, host }: Overview): Content[] {
  const month = new Date(totals.month.sinceMs).toLocaleDateString("en-GB", { month: "long" });
  const median = totals.medianTimeToMergeMs;
  return [
    h("span", {}, agents.working === 0 ? "No agent at work" : `${agents.working} of ${agents.max} agents at work`),
    h("span", { class: "extra", title: `${count(totals.month.tokens)} tokens` }, `${money(totals.month.costUsd)} in ${month}`),
    ...(median === undefined
      ? []
      : [h("span", { class: "extra", title: `From label to merge: the median of ${plural(totals.merged, "run")}` }, `${duration(median)} to merge`)]),
    h("span", { class: "extra" }, host),
  ];
}

/** What needs saying above the board: repositories that are not watched, or none at all. */
export function notices({ repos }: Overview): Content[] {
  if (repos.length === 0) {
    return [h("p", {}, "No repository is listed on this machine yet. Add one with ", h("code", {}, "greenwright repo add <owner/name>"), ".")];
  }
  return repos
    .filter((repo) => !repo.watching)
    .map(({ name, problem }) => h("p", {}, `${name} is not watched yet${problem === undefined ? "" : `: ${problem}`}`));
}

/** What to do when the page has no token, or a wrong one. */
export function tokenPage(): Content[] {
  return [
    h(
      "div",
      { class: "enter" },
      h("h1", {}, "Open the dashboard with its token"),
      h("p", {}, "This tab does not have the dashboard's token, or has an old one. On the machine that runs Greenwright, run:"),
      h("pre", {}, "greenwright dashboard"),
      h("p", {}, "Then open the address it prints. Each new tab needs that address again."),
    ),
  ];
}

/** The agents: all of them at the side, and `chosen`, or the first, to read. */
export function agentsPage(agents: readonly AgentView[], chosen: string | undefined): Content[] {
  const agent = chosen === undefined ? agents[0] : agents.find(({ name }) => name === chosen);
  const side = h(
    "ul",
    { class: "agents" },
    ...agents.map(({ name }) =>
      h(
        "li",
        {},
        h(
          "a",
          { href: `#/agents/${name}`, ...(name === agent?.name ? { "aria-current": "true" } : {}) },
          h("span", { class: "title" }, agentTitle(name)),
          h("span", { class: "name" }, STAGES[WORKS_IN[name] ?? -1]?.name ?? ""),
        ),
      ),
    ),
  );
  if (agent === undefined) {
    return [side, h("article", { class: "agent" }, h("p", {}, chosen === undefined ? "There are no agents." : `There is no agent called ${chosen}.`))];
  }
  const { maxTurns, readBudget, model } = agent;
  const fact = (name: string, said: string): Tree => h("div", { class: "fact" }, h("dt", {}, name), h("dd", {}, said));
  return [
    side,
    h(
      "article",
      { class: "agent" },
      h("h1", {}, agentTitle(agent.name)),
      h("p", { class: "about" }, agent.description),
      h(
        "dl",
        { class: "facts" },
        fact("Model", model === undefined ? "none yet: set one in ~/.greenwright/config.yml" : `${model.name}, by ${model.provider}`),
        fact("One answer", `at most ${count(agent.maxTokens)} tokens`),
        ...(maxTurns === undefined || readBudget === undefined
          ? []
          : [fact("One run", `at most ${plural(maxTurns, "turn")}, reading at most ${count(readBudget)} characters`)]),
      ),
      h("h2", {}, "Instructions"),
      h("p", { class: "about" }, "Every run of this agent starts with these. The issue and the repository's files come after them, as data."),
      h("div", { class: "doc" }, ...markdown(unwrapped(agent.instructions))),
    ),
  ];
}

/**
 * `text` without the line breaks that only keep its file narrow: after a
 * long line, before one that goes on with words. Other breaks mean
 * something: a new item, the end of a list, a line of an answer's JSON.
 */
function unwrapped(text: string): string {
  const lines: string[] = [];
  let before = "";
  for (const line of text.split("\n")) {
    const inItem = /^(?:-|\d+\.| ) ?/.test(before);
    const goesOn = (inItem ? /^ {2}[A-Za-z0-9(`]/ : /^[A-Za-z0-9(`]/).test(line);
    if (before.length >= WRAPPED_AT && goesOn) lines.push(`${lines.pop() ?? ""} ${line.trimStart()}`);
    else lines.push(line);
    before = line;
  }
  return lines.join("\n");
}
/** A line at least this long was broken for want of room. */
const WRAPPED_AT = 80;

/** Why the agents cannot be shown. */
export function agentsProblem(problem: string): Content[] {
  return [h("p", { class: "problem", role: "alert" }, `The agents cannot be shown: ${problem}.`)];
}

/** The stage each agent works in; the existing tests are run without one. */
const WORKS_IN: Readonly<Record<string, number>> = { intake: 0, "spec-writer": 2, planner: 2, builder: 4, reviewer: 5 };

/** An agent's name as a person writes it: "spec-writer" is the Spec writer. */
const agentTitle = (name: string): string => (name.charAt(0).toUpperCase() + name.slice(1)).replaceAll("-", " ");

/** How many runs wait for a person, on the tab of the runs; nothing when none does. */
export function waits({ waiting }: Overview): Content[] {
  const { length } = waiting;
  return length === 0 ? [] : [h("span", { class: "badge", title: `${plural(length, "run")} ${length === 1 ? "waits" : "wait"} for you` }, String(length))];
}

/** Above a page that is no longer up to date, because nothing answers. */
export function staleNote(sinceMs: number): Content {
  return h(
    "p",
    { class: "stale", role: "status" },
    "Greenwright does not answer, so this shows how things were at ",
    h("time", { datetime: new Date(sinceMs).toISOString() }, new Date(sinceMs).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })),
    ". See whether it still runs with ",
    h("code", {}, "greenwright service status"),
    ".",
  );
}

/** A length of time in the words a person would use: "4 min", "3 h 20 min", "2 days". */
export function duration(ms: number): string {
  if (ms < MINUTE) return `under a${NBSP}minute`;
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}${NBSP}min`;
  if (ms >= DAY) return plural(Math.floor(ms / DAY), "day");
  const minutes = Math.floor((ms % HOUR) / MINUTE);
  return `${Math.floor(ms / HOUR)}${NBSP}h${minutes === 0 ? "" : ` ${minutes}${NBSP}min`}`;
}

/** US dollars, to the cent; a cost below a cent that is not nothing says so. */
export function money(usd: number): string {
  if (usd > 0 && usd < 0.005) return "less than $0.01";
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The runs of each column: what waits for a person first, then what is
 * stuck, then what is on its way; the server already sorted each of those. A
 * stuck run stays in the column where it stopped.
 */
function columnsOf({ ready, waiting, stuck, running, recent }: Overview, repo: string | undefined) {
  const runs = [...waiting, ...stuck, ...running, ...recent].filter((run) => repo === undefined || run.repo === repo);
  const toCome = ready.filter((issue) => repo === undefined || issue.repo === repo);
  const columnOf = ({ state, working }: IssueView): number => {
    // Picked up, and nothing done yet: it waits as those that are not.
    if (state.kind === "intake" && !working) return 0;
    // Without a stage of its own, a run is over.
    const stage = stageOf(state) ?? STAGES.length;
    return COLUMNS.findIndex(({ upTo }) => stage <= upTo);
  };
  return COLUMNS.map((column, index) => ({ ...column, runs: runs.filter((run) => columnOf(run) === index), ready: index === 0 ? toCome : [] }));
}

/** The place on the panel of the stage a run is in, or failed in; undefined when its state does not say. */
export const stageOf = (state: IssueState): number | undefined => STAGE_OF[state.kind === "failed" ? state.from.kind : state.kind];

function toneOf(state: IssueState): Tone {
  switch (state.kind) {
    case "needs-info":
    case "awaiting-spec-approval":
    case "awaiting-pr-approval":
      return "yours";
    case "failed":
    case "blocked":
      return "bad";
    case "merged":
      return "good";
    case "cancelled":
    case "declined":
      return "off";
    default:
      return "";
  }
}

/** What a run is doing, or needs, in a few words. */
function statusOf(run: IssueView): string {
  const { state } = run;
  switch (state.kind) {
    case "needs-info":
      return state.questions === undefined ? "Answer its questions" : `Answer ${plural(state.questions.length, "question")}`;
    case "awaiting-spec-approval":
      return "Read and approve the spec";
    case "awaiting-pr-approval":
      return run.pull === undefined ? "Review and merge it" : `Review and merge #${run.pull}`;
    case "blocked":
      return "The existing tests fail";
    case "failed":
      return `Failed: ${(STAGES[stageOf(state) ?? 0]?.name ?? "").toLowerCase()}`;
    case "merged":
      return run.pickedUpAtMs === undefined || run.finishedAtMs === undefined ? "Merged" : `Merged in ${duration(run.finishedAtMs - run.pickedUpAtMs)}`;
    case "cancelled":
      return state.closedPull === undefined ? "Cancelled" : `Pull request #${state.closedPull} closed`;
    case "declined":
      return "Declined";
    default:
      return run.working ? (STAGES[stageOf(state) ?? 0]?.name ?? "") : "Waits for its turn";
  }
}

function card(run: IssueView, nowMs: number): Tree {
  const tone = toneOf(run.state);
  return h(
    "a",
    { class: tone === "" ? "card" : `card ${tone}`, href: addressOf(run) },
    h("span", { class: "top" }, h("span", {}, nameOf(run)), since(run, nowMs)),
    h("span", { class: "title" }, titleOf(run)),
    h("span", { class: `status ${tone}` }, run.working ? h("span", { class: "spin" }) : undefined, statusOf(run)),
    run.latest === undefined ? undefined : h("span", { class: "latest" }, run.latest),
  );
}

/** A run's way from label to merge, drawn small; undefined when its state does not say how far it got. */
function wayOf(run: IssueView): Tree | undefined {
  const at = stageOf(run.state);
  if (at === undefined) return undefined;
  const said = STAGES[at] === undefined ? `All ${STAGES.length} stages done` : `Stage ${at + 1} of ${STAGES.length}: ${STAGES[at].name}`;
  return h(
    "span",
    { class: "way", role: "img", "aria-label": said },
    ...STAGES.map(({ name, gate }, index) => {
      const standing = index < at ? " done" : index > at ? "" : toneOf(run.state) === "bad" ? " stuck" : " here";
      return h("span", { class: `${gate ? "gate" : "step"}${standing}`, title: name }, gate ? (index < at ? "{✓}" : "{ }") : undefined);
    }),
  );
}

/** The seven stages of a run: what is done, where it is, and what is to come. */
function stagesOf(run: IssueDetailsView, nowMs: number, view: PanelView): Tree[] {
  const { state, history } = run;
  // Cancelled or declined: it stopped at the last stage it was in; between that and its end it can have failed.
  const stopped = toneOf(state) === "off";
  const at =
    stageOf(state) ??
    history.flatMap(({ from, to }) => [from === undefined ? undefined : STAGE_OF[from], STAGE_OF[to]]).findLast((stage) => stage !== undefined) ??
    0;
  return STAGES.map(({ name, gate }, index) => {
    const place = index < at ? "done" : index > at ? "todo" : stopped ? "off" : toneOf(state) === "" ? "here" : toneOf(state);
    const here = index === at;
    const took = index > at ? undefined : timeIn(history, index, nowMs);
    const note = here ? hereNote(run) : index < at ? doneNote(history, index) : undefined;
    const said = view.stages.has(index);
    // Behind an approval that was given: what was approved.
    const approved = index === APPROVAL && index < at ? specOf(state) : undefined;
    // Not where a person is asked something: that is what they should see there.
    const open = (said || approved !== undefined) && (view.chosen.get(index) ?? (said && here && (toneOf(state) === "" || toneOf(state) === "bad")));
    const body = [
      ...(here ? bodyOf(run, view) : []),
      ...(open && said ? logOf(index, here && run.working) : []),
      ...(open && approved !== undefined ? docOf(approved, view) : []),
    ];
    const bar = [
      h("span", { class: "mark" }, here && run.working ? h("span", { class: "spin" }) : markOf(place, gate)),
      h("span", { class: "label" }, h("span", { class: "stage-name" }, name), note === undefined ? undefined : h("span", { class: "note" }, note)),
      took === undefined ? undefined : h("span", { class: "took" }, duration(took)),
    ];
    return h(
      "li",
      { class: `stage ${place}${gate ? " gate" : ""}` },
      said || approved !== undefined
        ? h("button", { class: "bar", type: "button", "aria-expanded": String(open), "data-key": `stage-${index}` }, ...bar, h("span", { class: "chevron" }))
        : h("div", { class: "bar" }, ...bar),
      body.length === 0 ? undefined : h("div", { class: "body" }, ...body),
    );
  });
}

/** Where a stage's output goes, and what is under it while more is coming. */
function logOf(stage: number, live: boolean): Tree[] {
  // It scrolls, so the keyboard must be able to get there.
  const log = h("pre", { class: "log", role: "region", "aria-label": `Output: ${STAGES[stage]?.name ?? ""}`, tabindex: "0", "data-key": `log-${stage}` });
  if (!live) return [log];
  const foot = h(
    "div",
    { class: "live" },
    h("span", {}, "Live from the agent"),
    h("button", { class: "again", type: "button", "data-key": `follow-${stage}` }, "Follow again"),
  );
  return [log, foot];
}

function markOf(place: string, gate: boolean): string {
  if (gate) return place === "done" ? "{✓}" : "{ }";
  return place === "done" ? "✓" : place === "bad" ? "✗" : "○";
}

function hereNote(run: IssueView): string {
  if (run.working) return "at work";
  // The stage beside it says which.
  return run.state.kind === "failed" ? "failed" : statusOf(run);
}

/** Who let a finished stage through, where a person did. */
function doneNote(history: readonly StateChange[], stage: number): string | undefined {
  if (stage === 0) {
    const [first] = history;
    return first?.source === "label" && first.actor !== undefined ? `label added by ${first.actor}` : undefined;
  }
  if (stage === APPROVAL) {
    const approved = history.findLast((change) => change.from === "awaiting-spec-approval" && change.to === "build");
    if (approved?.source === "dashboard") return "from the dashboard";
    if (approved !== undefined) return approved.actor === undefined ? undefined : `by ${approved.actor}`;
    return history.some((change) => change.from === "spec-and-plan" && change.to === "build") ? "not asked for" : undefined;
  }
  if (stage !== MERGE) return undefined;
  return history.at(-1)?.source === "dashboard" ? "merged from the dashboard" : "merged on GitHub";
}

/** How long a run was in a stage, every time it was there added up; undefined when that is not known. */
function timeIn(history: readonly StateChange[], stage: number, nowMs: number): number | undefined {
  const spells = history.flatMap((change, index) => (STAGE_OF[change.to] === stage ? [(history[index + 1]?.atMs ?? nowMs) - change.atMs] : []));
  return spells.length === 0 ? undefined : spells.reduce((sum, spell) => sum + spell, 0);
}

/** What the stage a run is in says beyond its name: why it stopped, and what a person can do. */
function bodyOf(run: IssueView, view: PanelView): Content[] {
  const { state } = run;
  const issue = (said: string) => h("a", { class: "button", href: issueAddress(run) }, said);
  switch (state.kind) {
    case "needs-info":
      return ask(
        h("p", {}, "Greenwright needs answers from the issue's author, in a comment:"),
        state.questions === undefined ? undefined : h("ul", {}, ...state.questions.map((question) => h("li", {}, question))),
        issue("Answer on GitHub"),
      );
    case "awaiting-spec-approval": {
      const { spec } = view;
      const read = spec !== undefined && "spec" in spec && spec.specHash === state.specHash;
      const unreadable = spec !== undefined && "problem" in spec;
      // Nobody approves what they could not read; when only the page cannot show it, GitHub can.
      const asking = read || unreadable ? view : { ...view, sending: true };
      return ask(
        ...docOf(state.specHash, view),
        h("p", {}, "This is spec ", h("code", {}, state.specHash.slice(0, SHOWN_HASH_LENGTH)), ". Nothing is built until you approve."),
        ...(view.open === "revise"
          ? [
              h("textarea", { "aria-label": "What should change", rows: "5", maxlength: MAX_NOTES, "data-key": "notes" }),
              row(action("act-revise", "Send", view), h("button", { class: "quiet", type: "button", "data-key": "close" }, "Never mind")),
            ]
          : [
              row(
                ...(unreadable ? [h("a", { class: "button other", href: issueAddress(run) }, "Read the spec on GitHub")] : []),
                action("act-approve", "Approve this spec", asking),
                action("open-revise", "Ask for changes", asking, "button other"),
              ),
            ]),
      );
    }
    case "awaiting-pr-approval":
      return ask(h("p", {}, "Greenwright's reviewers passed it. Only a person merges: read the changes first."), ...mergeOf(run, view));
    case "failed":
      return [h("p", { class: "reason" }, state.reason), row(action("act-retry", "Retry", view), h("span", {}, "It goes on where it stopped."))];
    case "blocked":
      return [h("p", { class: "reason" }, state.reason), h("p", {}, "Fix this on the default branch, then retry."), row(action("act-retry", "Retry", view))];
    case "declined":
      return state.reason === undefined ? [] : [h("p", { class: "reason" }, state.reason)];
    default:
      return [];
  }
}

/** How each way of merging brings the commits onto the branch. */
const HOW: Readonly<Record<NonNullable<MergeView["method"]>, string>> = {
  merge: "with a merge commit",
  rebase: "commit by commit",
  squash: "as one commit",
};
const CHECK: Readonly<Record<MergeView["checks"][number]["state"], { readonly mark: string; readonly said: string }>> = {
  passed: { mark: "✓", said: "" },
  failed: { mark: "✗", said: " failed" },
  running: { mark: "○", said: " still runs" },
};

/** The pull request a run waits on: what it would bring, and a way to merge it, asked about twice. */
function mergeOf(run: IssueView, view: PanelView): Content[] {
  const { merge } = view;
  const pull = merge !== undefined && "headSha" in merge ? merge.pull : run.pull;
  const changes = (look: string): Tree =>
    pull === undefined
      ? h("a", { class: look, href: issueAddress(run) }, "Open the issue on GitHub")
      : h("a", { class: look, href: `${pullAddress(run, pull)}/files` }, "Read the changes on GitHub");
  if (merge === undefined) {
    return [h("p", { class: "empty" }, "Asking GitHub how the pull request stands…"), row(changes("button"))];
  }
  if (!("headSha" in merge)) {
    return [
      h("p", { class: "problem", role: "alert" }, `How the pull request stands cannot be shown here: ${merge.problem}.`),
      row(changes("button"), h("button", { class: "quiet", type: "button", "data-key": "again-merge" }, "Try again")),
    ];
  }
  const { base, headSha, checks, method, problem } = merge;
  const facts: Content[] = [
    h(
      "p",
      {},
      `${plural(merge.commits, "commit")} in ${plural(merge.files, "file")}, +${count(merge.additions)} −${count(merge.deletions)}, into `,
      h("code", {}, base),
    ),
    ...(checks.length === 0
      ? []
      : [
          h(
            "ul",
            { class: "checks" },
            ...checks.map(({ name, state }) =>
              h("li", { class: `check ${state}` }, h("span", { class: "mark" }, CHECK[state].mark), ` ${name}${CHECK[state].said}`),
            ),
          ),
        ]),
  ];
  if (problem !== undefined || method === undefined) {
    return [
      ...facts,
      h("p", {}, `It cannot be merged from here now: ${problem ?? "no way to merge it is allowed"}.`),
      row(h("a", { class: "button", href: pullAddress(run, merge.pull) }, `Open pull request #${merge.pull}`)),
    ];
  }
  if (view.open === "merge") {
    return [
      ...facts,
      h(
        "p",
        {},
        "This merges commit ",
        h("code", {}, headSha.slice(0, 7)),
        " into ",
        h("code", {}, base),
        ` ${HOW[method]}, closes the issue and deletes its branch. It cannot be undone here.`,
      ),
      row(action("act-merge", `Merge pull request #${merge.pull}`, view), action("close", "Not yet", view, "quiet")),
    ];
  }
  return [...facts, row(changes("button"), action("open-merge", "Merge", view, "button other"))];
}

/** The most the notes for a revision may hold; the server says so too. */
const MAX_NOTES = "4000";

/** A button that asks something of the run; the page's own code knows it by `key`. */
const action = (key: string, said: string, { sending }: PanelView, look = "button"): Tree =>
  h("button", { class: look, type: "button", "data-key": key, ...(sending === true ? { disabled: "" } : {}) }, said);
const row = (...content: readonly Content[]): Tree => h("div", { class: "actions" }, ...content);

/** At the end of a run that is not over: a way to stop it, asked about twice, since it cannot be undone. */
function cancelOf({ state }: IssueView, view: PanelView): Tree | undefined {
  if (state.kind === "merged" || state.kind === "cancelled" || state.kind === "declined") return undefined;
  if (view.open !== "cancel") return h("div", { class: "end" }, action("open-cancel", "Cancel this run", view, "quiet"));
  return h(
    "div",
    { class: "end" },
    h("p", {}, "This stops the run for good: to try again, open a new issue. What is on GitHub already, such as a pull request, stays there."),
    row(action("act-cancel", "Cancel the run", view, "button danger"), h("button", { class: "quiet", type: "button", "data-key": "close" }, "Keep it going")),
  );
}

const ask = (...content: readonly (Content | undefined)[]): Content[] => [h("div", { class: "ask" }, ...content)];

/** A run's issue and pull request on GitHub. */
function github(run: IssueView): Tree {
  return h(
    "span",
    {},
    h("a", { href: issueAddress(run) }, "Issue"),
    ...(run.pull === undefined ? [] : [" and ", h("a", { href: pullAddress(run, run.pull) }, `pull request #${run.pull}`)]),
    " on GitHub",
  );
}

const used = ({ tokens, costUsd }: IssueView["usage"]): Tree =>
  h("span", {}, tokens === 0 ? "Nothing spent yet" : `${money(costUsd)}, ${count(tokens)} tokens`);

/** How long a run is in its state; the exact time is in the element. */
const since = ({ sinceMs }: IssueView, nowMs: number): Tree =>
  h("time", { datetime: new Date(sinceMs).toISOString(), title: new Date(sinceMs).toLocaleString("en-GB") }, duration(nowMs - sinceMs));

const titleOf = (run: IssueView): string => run.title ?? `Issue #${run.number}`;
const nameOf = (run: Pick<IssueView, "repo" | "number">): string => `${run.repo} #${run.number}`;
const addressOf = (run: IssueView): string => `#/${run.repo}/${run.number}`;
const issueAddress = (run: Pick<IssueView, "repo" | "number">): string => `https://github.com/${run.repo}/issues/${run.number}`;
const pullAddress = (run: IssueView, pull: number): string => `https://github.com/${run.repo}/pull/${pull}`;
const count = (value: number): string => value.toLocaleString("en-US");
const plural = (value: number, unit: string): string => `${value}${NBSP}${unit}${value === 1 ? "" : "s"}`;
