// The page at work: which run is open, and keeping it all up to date. The
// token comes in the address, after "#", where a browser never sends it
// anywhere; it is taken out of the address at once, so it is not left in the
// history or in a screenshot, and kept for this tab alone (sessionStorage).
// The view and the theme are the person's own, kept for the next time.
import type { KeptOutputLine, MergeView, OutputPart, RunAction, SpecText } from "@greenwright/core";
import type { AgentView, IssueDetailsView, Overview } from "../source.js";
import { h, render, type Content } from "./tree.js";
import {
  agentsPage,
  agentsProblem,
  board,
  facts,
  list,
  notices,
  outputLine,
  problemPanel,
  runPanel,
  specShown,
  stageOf,
  stageOfOutput,
  staleNote,
  tokenPage,
  waits,
} from "./views.js";

/** How often the page asks again, while it can be seen. */
export const REFRESH_MS = 5_000;
/** How often it asks what the open run says, while its agents work. */
export const LIVE_MS = 1_000;
/** How old what GitHub says of a pull request may get while its run is open. */
export const MERGE_MS = 15_000;

const TOKEN_KEY = "greenwright-token";
/** What the address holds: a token, a run as #/owner/name/number, or the agents, with the one to read. Anything else is the runs alone. */
const TOKEN = /^#([A-Za-z0-9_-]{43})$/;
const RUN = /^#\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/[1-9][0-9]{0,8})$/;
const AGENTS = /^#\/agents(?:\/([a-z-]{1,40}))?$/;
const EVERY_REPO = "All repositories";

/** The most lines the page holds of a run; the server keeps fewer, but a page can stay open for a day. */
const MAX_LINES = 5_000;
/** The name of the field for the notes of a revision. */
const NOTES = "notes";
/** How close to its end a log counts as being at its end. */
const NEAR_END_PX = 30;

/** What the page knows of what the open run said, and how a person looks at it. */
interface Said {
  readonly run: string;
  details: IssueDetailsView | undefined;
  lines: KeptOutputLine[];
  /** The last line the server gave. */
  last: number;
  /** The stages a person opened or closed. */
  readonly chosen: Map<number, boolean>;
  /** Where a person left each log they scrolled away from its end. */
  readonly scrolled: Map<string, number>;
  /** The spec that was asked for, by its hash, and what came: the text, why there is none, or nothing yet. */
  spec: { readonly hash: string; readonly came: SpecText | { readonly problem: string } | undefined } | undefined;
  /** How its pull request stands, or why that is not known, and when it was asked last. */
  merge: { readonly came: MergeView | { readonly problem: string } | undefined; readonly askedAtMs: number } | undefined;
  /** What a person is asking of it, and the notes they wrote for that so far. */
  open: "revise" | "cancel" | "merge" | undefined;
  notes: string;
  sending: boolean;
  problem: string | undefined;
}

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

/** Shows the page in `window` and keeps it up to date; resolves once the first answer is shown. */
export async function startApp(window: Window & typeof globalThis): Promise<void> {
  const { document } = window;
  const part = (id: string): HTMLElement => {
    const found = document.getElementById(id);
    if (found === null) throw new Error(`the page has no #${id}`);
    return found;
  };
  const [notice, figures, view, panel, shade, asBoard, asList, theme, toRuns, toAgents, waiting] = [
    part("notice"),
    part("facts"),
    part("view"),
    part("run"),
    part("shade"),
    part("as-board"),
    part("as-list"),
    part("theme"),
    part("to-runs"),
    part("to-agents"),
    part("waits"),
  ];
  const repo = part("repo") as HTMLSelectElement;

  /** What each part shows now, to leave it alone when nothing in it changed. */
  const shown = new Map<HTMLElement, string>();
  /** The last good answer about everything, and when it came. */
  let overview: Overview | undefined;
  let answeredAtMs = Date.now();
  /** The agents, once someone looked at them, or why there are none. */
  let agents: readonly AgentView[] | { readonly problem: string } | undefined;
  /** The tab that is open: the runs, or the agents and which of them. */
  let tab: { readonly agents: false } | { readonly agents: true; readonly chosen: string | undefined } = { agents: false };
  /** The run that is open, as in its address. */
  let opened: string | undefined;
  /** What the open run said; gone when it is closed. */
  let said: Said | undefined;
  /** The last line in each log that is in the page. */
  const filled = new WeakMap<Element, number>();
  /** Counts the refreshes: only the newest one's answers are shown. */
  let newest = 0;

  const dark = setting("theme") ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  if (setting("theme") !== undefined) document.documentElement.setAttribute("data-theme", dark);
  let themed = dark;
  let asked: "board" | "list" = setting("view") === "list" ? "list" : "board";
  showChoice();

  theme.addEventListener("click", () => {
    themed = themed === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", themed);
    remember("theme", themed);
  });
  asBoard.addEventListener("click", () => choose("board"));
  asList.addEventListener("click", () => choose("list"));
  repo.addEventListener("change", showView);
  shade.addEventListener("click", closeRun);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && opened !== undefined) closeRun();
  });
  window.addEventListener("hashchange", () => void refresh());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refresh();
  });
  window.setInterval(() => {
    if (!document.hidden) void refresh();
  }, REFRESH_MS);
  window.setInterval(() => {
    if (!document.hidden) void listen();
  }, LIVE_MS);
  await refresh();

  /** Asks for everything the page shows now, and shows it. */
  async function refresh(): Promise<void> {
    const given = TOKEN.exec(window.location.hash)?.[1];
    if (given !== undefined) {
      window.sessionStorage.setItem(TOKEN_KEY, given);
      window.history.replaceState(null, "", "#/");
    }
    const token = window.sessionStorage.getItem(TOKEN_KEY);
    if (token === null) {
      shutOut();
      return;
    }
    const wanted = RUN.exec(window.location.hash)?.[1];
    openTab(window.location.hash);
    // Closing needs no answer.
    if (wanted === undefined) setOpen(undefined);
    if (said?.run !== wanted) {
      said =
        wanted === undefined
          ? undefined
          : {
              run: wanted,
              details: undefined,
              lines: [],
              last: 0,
              chosen: new Map(),
              scrolled: new Map(),
              spec: undefined,
              merge: undefined,
              open: undefined,
              notes: "",
              sending: false,
              problem: undefined,
            };
    }
    const asking = said;
    const refreshing = (newest += 1);

    let everything: Answer;
    let run: Answer | undefined;
    let output: Answer | undefined;
    let who: Answer | undefined;
    try {
      [everything, who, run, output] = await Promise.all([
        ask("/api/overview", token),
        tab.agents ? ask("/api/agents", token) : undefined,
        wanted === undefined ? undefined : ask(`/api/issues/${wanted}`, token),
        asking === undefined ? undefined : askOutput(asking, token),
      ]);
    } catch {
      // Not running, or stopping: what is shown stays, marked as old.
      if (refreshing === newest) show(notice, [staleNote(answeredAtMs)]);
      return;
    }
    if (refreshing !== newest) return;
    if (everything.status === 401 || run?.status === 401) {
      // Replaced since, or never right: a new address brings the new one.
      window.sessionStorage.removeItem(TOKEN_KEY);
      shutOut();
      return;
    }

    if (everything.status === 200) {
      overview = everything.body as Overview;
      answeredAtMs = Date.now();
      show(notice, notices(overview));
      show(figures, facts(overview));
      show(
        repo,
        [EVERY_REPO, ...overview.repos.map(({ name }) => name)].map((name) => h("option", {}, name)),
      );
      show(waiting, waits(overview));
      showView();
    } else {
      show(notice, [h("p", { class: "stale" }, problemOf(everything))]);
    }
    if (who !== undefined) {
      // What was read once stays: the agents only change with a restart.
      if (who.status === 200) agents = who.body as readonly AgentView[];
      else if (!Array.isArray(agents)) agents = { problem: problemOf(who) };
      showView();
    }
    const page = tab.agents ? "Agents | Greenwright" : "Greenwright";
    let title = overview === undefined || overview.waiting.length === 0 ? page : `(${overview.waiting.length}) ${page}`;
    if (run !== undefined && wanted !== undefined) {
      if (run.status === 200 && asking !== undefined) {
        const details = run.body as IssueDetailsView;
        asking.details = details;
        take(asking, output);
        showRun();
        title = `${details.title ?? `Issue #${details.number}`} | Greenwright`;
      } else {
        show(panel, problemPanel(problemOf(run)));
      }
      setOpen(wanted);
    }
    if (document.title !== title) document.title = title;
  }

  async function ask(path: string, token: string): Promise<Answer> {
    const response = await window.fetch(path, { headers: { authorization: `Bearer ${token}` } });
    return { status: response.status, body: await response.json() };
  }

  /** What `run` said since the last line the page has; undefined when that cannot be asked now. */
  async function askOutput(run: Said, token: string): Promise<Answer | undefined> {
    try {
      return await ask(`/api/issues/${run.run}/output?after=${run.last}`, token);
    } catch {
      // The rest of the page says so when nothing answers.
      return undefined;
    }
  }

  /** Asks what the open run says, while its agents work, and adds it. */
  async function listen(): Promise<void> {
    const run = said;
    const token = window.sessionStorage.getItem(TOKEN_KEY);
    if (run?.details?.working !== true || token === null) return;
    const added = take(run, await askOutput(run, token));
    if (added.length === 0 || said !== run) return;
    showRun();
    // The first line of another stage: the run moved on, and the page should too, without waiting for its turn.
    const { state } = run.details;
    if (added.some(({ stage }) => stageOfOutput(stage) !== stageOf(state))) await refresh();
  }

  /** Adds the lines of an answer that are new; two answers can overlap. Returns them. */
  function take(run: Said, answer: Answer | undefined): readonly KeptOutputLine[] {
    if (answer?.status !== 200) return [];
    const { lines, last } = answer.body as OutputPart;
    if (last < run.last) {
      // The server's output started over: so does this, with the next answer.
      run.lines = [];
      run.last = 0;
      showRun();
      return [];
    }
    const added = lines.filter(({ seq }) => seq > run.last);
    run.lines.push(...added);
    if (run.lines.length > MAX_LINES) run.lines = run.lines.slice(-MAX_LINES / 2);
    run.last = last;
    return added;
  }

  /** Shows the open run, with what it said. */
  function showRun(): void {
    const run = said;
    if (run?.details === undefined) return;
    const stages = new Set(run.lines.map(({ stage }) => stageOfOutput(stage)));
    if (show(panel, runPanel(run.details, Date.now(), { ...run, stages, spec: run.spec?.came, merge: run.merge?.came }))) {
      for (const button of panel.querySelectorAll("button")) button.addEventListener("click", () => press(run, button));
      for (const log of panel.querySelectorAll("pre")) {
        log.addEventListener("scroll", () => {
          if (log.scrollHeight - log.scrollTop - log.clientHeight < NEAR_END_PX) run.scrolled.delete(keyOf(log));
          else run.scrolled.set(keyOf(log), log.scrollTop);
          markFollowing(run, log);
        });
      }
      for (const field of panel.querySelectorAll("textarea")) field.addEventListener("input", () => (run.notes = field.value));
    }
    for (const log of panel.querySelectorAll("pre")) fill(run, log);
    void readSpec(run);
    void readMerge(run);
  }

  /** Asks how the pull request the run waits on stands, when what is known of it is MERGE_MS old: checks finish, and people push. */
  async function readMerge(run: Said): Promise<void> {
    const token = window.sessionStorage.getItem(TOKEN_KEY);
    const known = run.merge;
    if (run.details?.state.kind !== "awaiting-pr-approval" || token === null || run.sending) return;
    if (known !== undefined && Date.now() - known.askedAtMs < MERGE_MS) return;
    const asking = (run.merge = { came: known?.came, askedAtMs: Date.now() });
    let came: MergeView | { readonly problem: string };
    try {
      const answer = await ask(`/api/issues/${run.run}/merge`, token);
      came =
        answer.status === 200
          ? (answer.body as MergeView)
          : { problem: answer.status === 404 ? "the issue has no open pull request any more" : problemOf(answer) };
    } catch {
      came = { problem: "Greenwright did not answer" };
    }
    // Closed, or asked again, in the meantime.
    if (said !== run || run.merge !== asking) return;
    const before = asking.came;
    run.merge = { ...asking, came };
    // A person agreed to merge what they saw, not what was pushed since.
    if (run.open === "merge" && before !== undefined && "headSha" in before && "headSha" in came && before.headSha !== came.headSha) {
      run.open = undefined;
      run.problem = "Someone pushed to the pull request: look at it again.";
    }
    showRun();
  }

  /** Reads the spec the panel shows now, unless it was asked for already: it comes from GitHub, and its hash says it cannot change. */
  async function readSpec(run: Said): Promise<void> {
    const hash = run.details === undefined ? undefined : specShown(run.details.state, run.chosen);
    const token = window.sessionStorage.getItem(TOKEN_KEY);
    if (hash === undefined || token === null || run.spec?.hash === hash) return;
    run.spec = { hash, came: undefined };
    let came: SpecText | { readonly problem: string };
    try {
      const answer = await ask(`/api/issues/${run.run}/spec`, token);
      came = answer.status === 200 ? (answer.body as SpecText) : { problem: problemOf(answer) };
    } catch {
      came = { problem: "Greenwright did not answer" };
    }
    // Closed, or revised, in the meantime: this is not what the panel shows any more.
    if (said !== run || run.spec.hash !== hash) return;
    run.spec = { hash, came };
    showRun();
  }

  /** Adds to `log` the lines it does not have, and nothing else: a selection in it stays, and so does the place a person reads. */
  function fill(run: Said, log: HTMLPreElement): void {
    const at = Number(keyOf(log).replace("log-", ""));
    const before = filled.get(log);
    const added = run.lines.filter(({ seq, stage }) => seq > (before ?? 0) && stageOfOutput(stage) === at);
    log.append(...added.map((line) => render(document, outputLine(line))));
    filled.set(log, added.at(-1)?.seq ?? before ?? 0);
    // Where the agents are, or stopped, the news is at the end; a stage that is done is read from its start.
    if (markFollowing(run, log) && run.details !== undefined && stageOf(run.details.state) === at) log.scrollTop = log.scrollHeight;
    else if (before === undefined) log.scrollTop = run.scrolled.get(keyOf(log)) ?? 0;
  }

  /** Says on `log` whether it stays at its end, for its looks, and returns it: until a person scrolls away from there. */
  function markFollowing(run: Said, log: HTMLPreElement): boolean {
    const following = !run.scrolled.has(keyOf(log));
    log.setAttribute("data-following", String(following));
    return following;
  }

  /** What a click on one of the panel's buttons does. */
  function press(run: Said, button: HTMLButtonElement): void {
    const key = keyOf(button);
    const [what, stage] = key.split("-");
    const state = run.details?.state;
    // The spec as it is on the page now: the server refuses the action when it is another by then.
    const specHash = state?.kind === "awaiting-spec-approval" ? state.specHash : undefined;
    switch (key) {
      case "act-approve":
        if (specHash !== undefined) void act(run, { kind: "approve", specHash });
        return;
      case "act-revise":
        if (specHash !== undefined) void act(run, { kind: "revise", specHash, notes: run.notes });
        return;
      case "act-retry":
        void act(run, { kind: "retry" });
        return;
      case "act-merge": {
        const pull = run.merge?.came;
        // The commit the page shows; the server refuses when it is another by then.
        if (pull !== undefined && "headSha" in pull) void act(run, { kind: "merge", headSha: pull.headSha });
        return;
      }
      case "act-cancel":
        void act(run, { kind: "cancel" });
        return;
      case "open-revise":
      case "open-cancel":
      case "open-merge":
        run.open = key === "open-revise" ? "revise" : key === "open-merge" ? "merge" : "cancel";
        run.problem = undefined;
        showRun();
        focusOn(panel, key === "open-revise" ? NOTES : "close");
        return;
      case "close":
        run.open = undefined;
        break;
      case "again-merge":
        run.merge = undefined;
        break;
      case "again-spec":
        run.spec = undefined;
        break;
      default:
        // A stage's bar opens or closes its output; "Follow again" goes to the end.
        if (what === "stage") run.chosen.set(Number(stage), button.getAttribute("aria-expanded") !== "true");
        else run.scrolled.delete(`log-${stage}`);
    }
    showRun();
  }

  /** Asks `action` of the run, once, and shows how that went and where the run is then. */
  async function act(run: Said, action: RunAction): Promise<void> {
    const token = window.sessionStorage.getItem(TOKEN_KEY);
    if (run.sending || token === null) return;
    run.sending = true;
    run.problem = undefined;
    showRun();
    try {
      const response = await window.fetch(`/api/issues/${run.run}/actions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(action),
      });
      if (response.status === 200) {
        run.open = undefined;
        run.notes = "";
      } else {
        run.problem = problemOf({ status: response.status, body: await response.json() });
      }
    } catch {
      run.problem = "Greenwright did not answer, so it is not known whether this was done. See where the run is before you try again.";
    }
    run.sending = false;
    // What kept it from being merged shows in how it stands now.
    if (action.kind === "merge" && run.merge !== undefined) run.merge = { ...run.merge, askedAtMs: 0 };
    showRun();
    await refresh();
  }

  /** Without a token that works: how to get one, and nothing of what was there. */
  function shutOut(): void {
    overview = undefined;
    agents = undefined;
    newest += 1;
    setOpen(undefined);
    for (const each of [notice, figures, panel, waiting]) show(each, []);
    show(view, tokenPage());
    document.title = "Greenwright";
  }

  function choose(choice: "board" | "list"): void {
    asked = choice;
    remember("view", choice);
    showChoice();
    showView();
  }

  /** Turns to the tab that `address` is in. */
  function openTab(address: string): void {
    const found = AGENTS.exec(address);
    const next: typeof tab = found === null ? { agents: false } : { agents: true, chosen: found[1] };
    const moved = next.agents !== tab.agents || (next.agents && tab.agents && next.chosen !== tab.chosen);
    tab = next;
    for (const [link, open] of [
      [toRuns, !tab.agents],
      [toAgents, tab.agents],
    ] as const) {
      if (open) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    document.documentElement.setAttribute("data-tab", tab.agents ? "agents" : "runs");
    showChoice();
    if (moved) {
      showView();
      view.scrollTop = 0;
    }
  }

  function showChoice(): void {
    asBoard.setAttribute("aria-pressed", String(asked === "board"));
    asList.setAttribute("aria-pressed", String(asked === "list"));
    view.setAttribute("class", tab.agents ? "agents-page" : asked);
  }

  /** Shows what the open tab has to show, as far as it is known. */
  function showView(): void {
    if (tab.agents) {
      if (agents !== undefined) show(view, "problem" in agents ? agentsProblem(agents.problem) : agentsPage(agents, tab.chosen));
      return;
    }
    if (overview === undefined) return;
    // The name for all of them has no "/", which every repository's has.
    const only = repo.value.includes("/") ? repo.value : undefined;
    show(view, asked === "board" ? board(overview, only) : list(overview, only));
  }

  function closeRun(): void {
    window.location.hash = "#/";
  }

  /** Opens the panel for `run`, or closes it, and takes the keyboard along: into the run, and back to its card. */
  function setOpen(run: string | undefined): void {
    if (run === opened) {
      panel.setAttribute("data-open", String(run !== undefined));
      return;
    }
    const left = opened;
    opened = run;
    panel.setAttribute("data-open", String(run !== undefined));
    panel.inert = run === undefined;
    view.inert = run !== undefined;
    if (run === undefined) {
      focusOn(view, `#/${left}`);
    } else {
      panel.scrollTop = 0;
      panel.focus();
    }
  }

  /** Puts `content` in `place`, unless it is there already; what was scrolled or had the keyboard's focus stays so. Returns whether it did. */
  function show(place: HTMLElement, content: readonly Content[]): boolean {
    const next = JSON.stringify(content);
    if ((shown.get(place) ?? "[]") === next) return false;
    shown.set(place, next);
    const { activeElement } = document;
    const field = activeElement?.getAttribute("data-key") === NOTES ? (activeElement as HTMLTextAreaElement) : undefined;
    const cursor = [field?.selectionStart ?? 0, field?.selectionEnd ?? 0] as const;
    const focused = activeElement?.getAttribute("href") ?? activeElement?.getAttribute("data-key");
    const scrolled = [...place.querySelectorAll("ul")].map((column) => column.scrollTop);
    const choice = place === repo ? repo.value : "";
    place.replaceChildren(...content.map((one) => render(document, one)));
    [...place.querySelectorAll("ul")].forEach((column, index) => (column.scrollTop = scrolled[index] ?? 0));
    if (choice !== "") repo.value = choice;
    for (const notes of place.querySelectorAll("textarea")) {
      notes.value = said?.notes ?? "";
      notes.setSelectionRange(...cursor);
    }
    const target = focused === null || focused === undefined ? undefined : focusOn(place, focused);
    // A button that was pressed can be gone, or not usable now: the keyboard stays with the run.
    const wasHere = place === panel && (activeElement?.getAttribute("data-key") ?? undefined) !== undefined;
    if (wasHere && (target === undefined || document.activeElement !== target)) panel.focus();
    return true;
  }

  /** Gives the keyboard's focus to the link to `key`, or the button, field or log of that name, and returns it. */
  function focusOn(place: HTMLElement, key: string): HTMLElement | undefined {
    const all: HTMLElement[] = ["a", "button", "pre", "textarea"].flatMap((tag) => [...place.querySelectorAll<HTMLElement>(tag)]);
    const found = all.find((one) => (one.getAttribute("href") ?? keyOf(one)) === key);
    found?.focus();
    return found;
  }

  /** A setting kept from another time; undefined in a browser that keeps nothing for the page. */
  function setting(name: string): string | undefined {
    try {
      return window.localStorage.getItem(`greenwright-${name}`) ?? undefined;
    } catch {
      return undefined;
    }
  }

  function remember(name: string, value: string): void {
    try {
      window.localStorage.setItem(`greenwright-${name}`, value);
    } catch {
      // Not kept: it holds until the page is closed.
    }
  }
}

const keyOf = (element: Element): string => element.getAttribute("data-key") ?? "";
const problemOf = ({ status, body }: Answer): string => (body as { error?: string }).error ?? `The dashboard answered with HTTP ${status}.`;
