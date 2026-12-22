// The page at work: which run is open, and keeping it all up to date. The
// token comes in the address, after "#", where a browser never sends it
// anywhere; it is taken out of the address at once, so it is not left in the
// history or in a screenshot, and kept for this tab alone (sessionStorage).
// The view and the theme are the person's own, kept for the next time.
import type { IssueDetailsView, Overview } from "../source.js";
import { h, render, type Content } from "./tree.js";
import { board, facts, list, notices, problemPanel, runPanel, staleNote, tokenPage } from "./views.js";

/** How often the page asks again, while it can be seen. */
export const REFRESH_MS = 5_000;
/** How often it asks what the open run says, while its agents work. */
export const LIVE_MS = 1_000;

const TOKEN_KEY = "greenwright-token";
/** What the address holds: a token, or a run as #/owner/name/number. Anything else is the board alone. */
const TOKEN = /^#([A-Za-z0-9_-]{43})$/;
const RUN = /^#\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/[1-9][0-9]{0,8})$/;
const EVERY_REPO = "All repositories";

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
  const [notice, figures, view, panel, shade, asBoard, asList, theme] = [
    part("notice"),
    part("facts"),
    part("view"),
    part("run"),
    part("shade"),
    part("as-board"),
    part("as-list"),
    part("theme"),
  ];
  const repo = part("repo") as HTMLSelectElement;

  /** What each part shows now, to leave it alone when nothing in it changed. */
  const shown = new Map<HTMLElement, string>();
  /** The last good answer about everything, and when it came. */
  let overview: Overview | undefined;
  let answeredAtMs = Date.now();
  /** The run that is open, as in its address. */
  let opened: string | undefined;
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
  repo.addEventListener("change", showRuns);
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
    // Closing needs no answer.
    if (wanted === undefined) setOpen(undefined);
    const refreshing = (newest += 1);

    let everything: Answer;
    let run: Answer | undefined;
    try {
      [everything, run] = await Promise.all([ask("/api/overview", token), wanted === undefined ? undefined : ask(`/api/issues/${wanted}`, token)]);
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
      showRuns();
    } else {
      show(notice, [h("p", { class: "stale" }, problemOf(everything))]);
    }
    let title = overview === undefined || overview.waiting.length === 0 ? "Greenwright" : `(${overview.waiting.length}) Greenwright`;
    if (run !== undefined && wanted !== undefined) {
      if (run.status === 200) {
        const details = run.body as IssueDetailsView;
        show(panel, runPanel(details, Date.now()));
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

  /** Without a token that works: how to get one, and nothing of what was there. */
  function shutOut(): void {
    overview = undefined;
    newest += 1;
    setOpen(undefined);
    for (const each of [notice, figures, panel]) show(each, []);
    show(view, tokenPage());
    document.title = "Greenwright";
  }

  function choose(choice: "board" | "list"): void {
    asked = choice;
    remember("view", choice);
    showChoice();
    showRuns();
  }

  function showChoice(): void {
    asBoard.setAttribute("aria-pressed", String(asked === "board"));
    asList.setAttribute("aria-pressed", String(asked === "list"));
    view.setAttribute("class", asked);
  }

  function showRuns(): void {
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
      focusLink(view, `#/${left}`);
    } else {
      panel.scrollTop = 0;
      panel.focus();
    }
  }

  /** Puts `content` in `place`, unless it is there already; what was scrolled or had the keyboard's focus stays so. */
  function show(place: HTMLElement, content: readonly Content[]): void {
    const next = JSON.stringify(content);
    if ((shown.get(place) ?? "[]") === next) return;
    shown.set(place, next);
    const focused = document.activeElement?.getAttribute("href");
    const scrolled = [...place.querySelectorAll("ul")].map((column) => column.scrollTop);
    const choice = place === repo ? repo.value : "";
    place.replaceChildren(...content.map((one) => render(document, one)));
    [...place.querySelectorAll("ul")].forEach((column, index) => (column.scrollTop = scrolled[index] ?? 0));
    if (choice !== "") repo.value = choice;
    if (focused !== null && focused !== undefined) focusLink(place, focused);
  }

  function focusLink(place: HTMLElement, href: string): void {
    [...place.querySelectorAll("a")].find((link) => link.getAttribute("href") === href)?.focus();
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

const problemOf = ({ status, body }: Answer): string => (body as { error?: string }).error ?? `The dashboard answered with HTTP ${status}.`;
