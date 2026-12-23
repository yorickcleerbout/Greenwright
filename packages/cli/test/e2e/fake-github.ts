// A fake GitHub for the end-to-end replays: one repository, acme/shop, with
// the parts of GitHub's REST API that Greenwright uses, holding real state.
// Git objects (blobs, trees, commits) and branches are kept as GitHub keeps
// them, comparisons are computed from them, and pull requests, check runs,
// reviews and comments are remembered. Every installation token carries the
// permissions it was minted with, and each endpoint checks them as GitHub
// does, including the rule behind a real failure: opening a pull request
// needs contents: read as well as pull_requests: write ("not all refs are
// readable"). Anything this fake does not know is recorded as unknown, so a
// replay fails when Greenwright calls something new without the fake
// learning it.
import { createHash } from "node:crypto";

export const APP = {
  id: 123456,
  slug: "greenwright-test",
  name: "Greenwright (test)",
  html_url: "https://github.com/apps/greenwright-test",
  owner: { login: "acme" },
};
export const BOT = `${APP.slug}[bot]`;
const API = "https://api.github.com";
const ROOT = `${API}/repos/acme/shop`;

/** Who may do what in the repository. */
export const PEOPLE: Record<string, { role_name: string; user: { permissions: Record<string, boolean> } }> = {
  tara: { role_name: "triage", user: { permissions: { pull: true, triage: true } } },
  wanda: { role_name: "write", user: { permissions: { pull: true, triage: true, push: true } } },
};

type Level = "read" | "write";
type Permissions = Readonly<Record<string, Level>>;

export interface Comment {
  readonly id: number;
  body: string;
  readonly user: { readonly login: string };
  readonly created_at: string;
  updated_at?: string;
}
interface CommitObject {
  readonly tree: string;
  readonly parents: readonly string[];
  readonly message: string;
}
export interface Pull {
  readonly number: number;
  readonly head: string;
  readonly base: string;
  title: string;
  body: string;
  state: "open" | "closed";
  merged_at: string | null;
  /** Who merged it. */
  merged_by?: string;
  closed_at: string | null;
  readonly reviews: { readonly commit_id: string; readonly body: string; readonly comments: readonly unknown[] }[];
}
export interface CheckRun {
  readonly id: number;
  readonly name: string;
  readonly head_sha: string;
  readonly conclusion: string;
  readonly title: string;
  readonly annotations: { path: string; start_line: number; annotation_level: string; title: string | null; message: string }[];
}

const sha = (kind: string, value: unknown) =>
  createHash("sha1")
    .update(`${kind}:${JSON.stringify(value)}`)
    .digest("hex");

/** One issue of the repository. */
export interface FakeIssue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly author: string;
  readonly labelledBy: string;
  readonly comments: Comment[];
}

export function createFakeGitHub(files: Readonly<Record<string, string>>) {
  const blobs = new Map<string, string>();
  const trees = new Map<string, ReadonlyMap<string, { mode: string; blob: string }>>();
  const commits = new Map<string, CommitObject>();
  const refs = new Map<string, string>();
  const tokens = new Map<string, Permissions>();
  const issues = new Map<number, FakeIssue>();
  const pulls: Pull[] = [];
  /** The issues that are closed: GitHub no longer lists them as open. */
  const closedIssues = new Set<number>();
  const checkRuns: CheckRun[] = [];
  /** The repository's labels, by name, and each issue's labels. */
  const repoLabels = new Map<string, { color: string; description: string }>();
  const issueLabels = new Map<number, string[]>();
  /** Each issue's label events after the trigger label, as GitHub lists them. */
  const labelEvents = new Map<number, { id: number; event: string; actor: { login: string }; label: { name: string }; created_at: string }[]>();
  /** Calls the fake does not know, and requests GitHub refused, for the replays to assert on. */
  const unknown: string[] = [];
  const refused: string[] = [];
  let nextId = 1000;

  const putBlob = (content: string) => {
    const id = sha("blob", content);
    blobs.set(id, content);
    return id;
  };
  const putTree = (entries: ReadonlyMap<string, { mode: string; blob: string }>) => {
    const id = sha(
      "tree",
      [...entries].sort(([a], [b]) => a.localeCompare(b)),
    );
    trees.set(id, entries);
    return id;
  };
  const putCommit = (commit: CommitObject) => {
    const id = sha("commit", [commit, nextId++]);
    commits.set(id, commit);
    return id;
  };

  // The base: main at one commit with `files`.
  const base = putCommit({
    tree: putTree(new Map(Object.entries(files).map(([path, content]) => [path, { mode: "100644", blob: putBlob(content) }]))),
    parents: [],
    message: "Initial commit",
  });
  refs.set("main", base);

  /** The files of a commit, or of a branch's head. */
  const filesAt = (refOrSha: string): ReadonlyMap<string, string> | undefined => {
    const commit = commits.get(refs.get(refOrSha) ?? refOrSha);
    const tree = commit === undefined ? undefined : trees.get(commit.tree);
    return tree === undefined ? undefined : new Map([...tree].map(([path, entry]) => [path, blobs.get(entry.blob) ?? ""]));
  };

  /** The commits after `from` up to `to`, oldest first, or undefined when `from` is not an ancestor. */
  const between = (from: string, to: string): string[] | undefined => {
    const chain: string[] = [];
    for (let at: string | undefined = to; at !== undefined; at = commits.get(at)?.parents[0]) {
      if (at === from) return chain.reverse();
      chain.push(at);
    }
    return undefined;
  };

  /** A file's change as GitHub's comparison shows it, with a patch of whole-file hunks. */
  const fileChange = (path: string, before: string | undefined, after: string | undefined) => {
    const lines = (text: string | undefined) => (text === undefined || text === "" ? [] : text.replace(/\n$/, "").split("\n"));
    const old = lines(before);
    const now = lines(after);
    const status = before === undefined ? "added" : after === undefined ? "removed" : "modified";
    const patch = [
      `@@ -${old.length === 0 ? 0 : 1},${old.length} +${now.length === 0 ? 0 : 1},${now.length} @@`,
      ...old.map((line) => `-${line}`),
      ...now.map((line) => `+${line}`),
    ].join("\n");
    return { filename: path, status, additions: now.length, deletions: old.length, changes: now.length + old.length, patch };
  };

  const can = (token: string, permission: string, level: Level) => {
    const granted = tokens.get(token)?.[permission];
    return granted === "write" || granted === level;
  };

  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(status === 204 || status === 304 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

  /** What happens before each poll of the issue list: a person comments, say. */
  const beforePolls: (() => void)[][] = [];
  let polls = 0;
  /** Aborted when the replay has polled as often as it should: watch then stops, as after Ctrl+C. */
  let stop = new AbortController();
  let maxPolls = 1;
  /** Whether a poll that sends the ETag of the list as it still is gets a 304: for tests in which only Greenwright changes anything. */
  let knowsUnchanged = false;
  /** How often the list was asked for, and how often it was the one the asker had: those cost nothing of GitHub's rate limit. */
  const lists = { asked: 0, unchanged: 0 };
  /** The rules on main, what a merge may be, and what GitHub says of a pull request beyond its branches: a test changes them. */
  const merging = {
    /** What GitHub refuses to list them with, when it does. */
    noRules: undefined as string | undefined,
    rules: [] as unknown[],
    settings: { allow_merge_commit: true, allow_rebase_merge: true, allow_squash_merge: true },
    state: "clean",
    /** Set to have GitHub refuse a merge, with these words. */
    refuses: undefined as string | undefined,
    /** Run while GitHub merges, before it answers. */
    meanwhile: undefined as (() => void) | undefined,
    /** Run once GitHub has merged. */
    after: undefined as (() => void) | undefined,
  };
  const mergePull = (number: number, by: string) => {
    const pull = pulls.find((one) => one.number === number);
    if (pull === undefined) throw new Error(`there is no pull request #${number}`);
    pull.state = "closed";
    pull.merged_at = new Date().toISOString();
    pull.merged_by = by;
    pull.closed_at = pull.merged_at;
    for (const closes of pull.body.matchAll(/Closes #(\d+)/g)) closedIssues.add(Number(closes[1]));
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const token = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
    const body = init?.body === undefined || init.body === null ? undefined : (JSON.parse(String(init.body)) as Record<string, unknown>);
    const path = url.pathname;
    const call = `${method} ${path}`;
    const refuse = (status: number, message: string) => {
      refused.push(`${call}: ${status} ${message}`);
      return reply(status, { message });
    };
    /** GitHub's answer when the token lacks a permission. */
    const needs = (permission: string, level: Level) =>
      can(token, permission, level) ? undefined : refuse(403, `Resource not accessible by integration (${permission}: ${level})`);

    // The App, its installation and its tokens.
    if (call === "GET /app") return reply(200, APP);
    if (call === "GET /repos/acme/shop/installation") return reply(200, { id: 4242, account: { login: "acme" } });
    if (call === "POST /app/installations/4242/access_tokens") {
      const permissions = (body?.permissions ?? {}) as Permissions;
      const minted = `ghs_e2e_${tokens.size + 1}_${Object.entries(permissions)
        .map(([name, level]) => `${name}-${level}`)
        .join("_")}`;
      tokens.set(minted, { metadata: "read", ...permissions });
      return reply(201, {
        token: minted,
        expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
        permissions: { metadata: "read", ...permissions },
        repository_selection: "selected",
        repositories: [{ name: "shop" }],
      });
    }
    if (call === "GET /repos/acme/shop") return reply(200, { default_branch: "main", ...(can(token, "contents", "write") ? merging.settings : {}) });
    if (call === "GET /repos/acme/shop/rules/branches/main")
      return merging.noRules === undefined ? reply(200, merging.rules) : reply(403, { message: merging.noRules });
    const person = /^\/repos\/acme\/shop\/collaborators\/([^/]+)\/permission$/.exec(path);
    if (person !== null && method === "GET") {
      const known = PEOPLE[person[1] ?? ""];
      return known === undefined ? reply(404, { message: "Not Found" }) : reply(200, { permission: "read", ...known });
    }

    // Issues, their events and comments.
    if (call === "GET /repos/acme/shop/issues") {
      const denied = needs("issues", "read");
      if (denied !== undefined) return denied;
      if (polls >= maxPolls) {
        stop.abort();
        return reply(304, null);
      }
      for (const write of beforePolls[polls] ?? []) write();
      polls += 1;
      const open = [...issues.values()].filter((issue) => !closedIssues.has(issue.number));
      const listed = open.map((issue) => ({
        number: issue.number,
        title: issue.title,
        html_url: `https://github.com/acme/shop/issues/${issue.number}`,
        user: { login: issue.author },
      }));
      if (knowsUnchanged) {
        const etag = `"list-${open.map((issue) => issue.number).join("-")}"`;
        const unchanged = new Headers(init?.headers).get("if-none-match") === etag;
        lists.asked += 1;
        if (unchanged) lists.unchanged += 1;
        return unchanged ? reply(304, null) : reply(200, listed, { etag });
      }
      return reply(200, listed, { etag: `"poll-${polls}"` });
    }
    // Labels: the repository's, and each issue's.
    if (call === "POST /repos/acme/shop/labels") {
      const denied = needs("issues", "write");
      if (denied !== undefined) return denied;
      const name = String(body?.name);
      if (repoLabels.has(name)) return reply(422, { message: "Validation Failed", errors: [{ resource: "Label", code: "already_exists", field: "name" }] });
      repoLabels.set(name, { color: String(body?.color), description: String(body?.description) });
      return reply(201, { name });
    }
    const labelMatch = /^\/repos\/acme\/shop\/issues\/(\d+)\/labels(?:\/([^/]+))?$/.exec(path);
    if (labelMatch !== null && issues.has(Number(labelMatch[1]))) {
      const number = Number(labelMatch[1]);
      const current = issueLabels.get(number) ?? ["wright"];
      const denied = needs("issues", method === "GET" ? "read" : "write");
      if (denied !== undefined) return denied;
      if (method === "GET" && labelMatch[2] === undefined)
        return reply(
          200,
          current.map((name) => ({ name })),
        );
      if (method === "POST" && labelMatch[2] === undefined) {
        issueLabels.set(number, [...current, ...((body?.labels ?? []) as string[]).filter((name) => !current.includes(name))]);
        return reply(200, []);
      }
      if (method === "DELETE" && labelMatch[2] !== undefined) {
        const name = decodeURIComponent(labelMatch[2]);
        if (!current.includes(name)) return reply(404, { message: "Label does not exist" });
        issueLabels.set(
          number,
          current.filter((label) => label !== name),
        );
        return reply(200, []);
      }
    }
    const issueMatch = /^\/repos\/acme\/shop\/issues\/(\d+)(\/events|\/comments)?$/.exec(path);
    if (issueMatch !== null) {
      const issue = issues.get(Number(issueMatch[1]));
      if (issue === undefined) return reply(404, { message: "Not Found" });
      if (method === "GET") {
        const denied = needs("issues", "read");
        if (denied !== undefined) return denied;
        if (issueMatch[2] === undefined)
          return reply(200, {
            number: issue.number,
            title: issue.title,
            body: issue.body,
            user: { login: issue.author },
            html_url: `https://github.com/acme/shop/issues/${issue.number}`,
          });
        if (issueMatch[2] === "/events")
          return reply(200, [
            { id: 1, event: "labeled", actor: { login: issue.labelledBy }, label: { name: "wright" }, created_at: "2020-01-01T00:00:00Z" },
            ...(labelEvents.get(issue.number) ?? []),
          ]);
        return reply(200, issue.comments);
      }
      if (method === "POST" && issueMatch[2] === "/comments") {
        const denied = needs("issues", "write");
        if (denied !== undefined) return denied;
        const at = new Date().toISOString();
        const comment = { id: nextId++, body: String(body?.body), user: { login: BOT }, created_at: at, updated_at: at };
        issue.comments.push(comment);
        return reply(201, comment);
      }
    }
    const commentMatch = /^\/repos\/acme\/shop\/issues\/comments\/(\d+)(\/reactions)?$/.exec(path);
    if (commentMatch !== null) {
      const denied = needs("issues", "write");
      if (denied !== undefined) return denied;
      const comment = [...issues.values()].flatMap((issue) => issue.comments).find((found) => found.id === Number(commentMatch[1]));
      if (comment === undefined) return reply(404, { message: "Not Found" });
      if (commentMatch[2] === "/reactions" && method === "POST") return reply(201, { id: nextId++, content: body?.content });
      if (commentMatch[2] === undefined && method === "PATCH") {
        if (comment.user.login !== BOT) return refuse(403, "the App may only edit its own comments");
        comment.body = String(body?.body);
        comment.updated_at = new Date().toISOString();
        return reply(200, comment);
      }
    }

    // Contents and Git data.
    const contents = /^\/repos\/acme\/shop\/contents\/(.+)$/.exec(path);
    if (contents !== null && method === "GET") {
      const denied = needs("contents", "read");
      if (denied !== undefined) return denied;
      const content = filesAt(url.searchParams.get("ref") ?? "main")?.get(contents[1] ?? "");
      return content === undefined
        ? reply(404, { message: "Not Found" })
        : reply(200, { type: "file", encoding: "base64", size: Buffer.byteLength(content), content: Buffer.from(content).toString("base64") });
    }
    if (path.startsWith("/repos/acme/shop/git/") || path.startsWith("/repos/acme/shop/compare/")) {
      const denied = needs("contents", method === "GET" ? "read" : "write");
      if (denied !== undefined) return denied;
    }
    const ref = /^\/repos\/acme\/shop\/git\/refs?\/heads\/(.+)$/.exec(path);
    if (ref !== null) {
      const name = ref[1] ?? "";
      const at = refs.get(name);
      if (method === "GET")
        return at === undefined ? reply(404, { message: "Not Found" }) : reply(200, { ref: `refs/heads/${name}`, object: { sha: at, type: "commit" } });
      if (method === "DELETE") {
        if (at === undefined) return reply(422, { message: "Reference does not exist" });
        refs.delete(name);
        for (const pull of pulls.filter((one) => one.head === name && one.state === "open")) pulls.splice(pulls.indexOf(pull), 1);
        return reply(204, null);
      }
      if (method === "PATCH") {
        const target = String(body?.sha);
        if (at === undefined) return reply(422, { message: "Reference does not exist" });
        if (body?.force !== true && between(at, target) === undefined) return refuse(422, "Update is not a fast forward");
        refs.set(name, target);
        return reply(200, { ref: `refs/heads/${name}`, object: { sha: target } });
      }
    }
    if (call === "POST /repos/acme/shop/git/refs") {
      const name = String(body?.ref).replace(/^refs\/heads\//, "");
      if (refs.has(name)) return refuse(422, "Reference already exists");
      if (!commits.has(String(body?.sha))) return refuse(422, "Object does not exist");
      refs.set(name, String(body?.sha));
      return reply(201, { ref: body?.ref, object: { sha: body?.sha } });
    }
    if (call === "POST /repos/acme/shop/git/blobs") return reply(201, { sha: putBlob(String(body?.content)) });
    if (call === "POST /repos/acme/shop/git/trees") {
      const entries = new Map(trees.get(String(body?.base_tree)) ?? []);
      for (const entry of (body?.tree ?? []) as { path: string; mode: string; sha: string | null }[]) {
        if (entry.sha === null) entries.delete(entry.path);
        else entries.set(entry.path, { mode: entry.mode, blob: entry.sha });
      }
      return reply(201, { sha: putTree(entries) });
    }
    if (call === "POST /repos/acme/shop/git/commits") {
      return reply(201, { sha: putCommit({ tree: String(body?.tree), parents: (body?.parents ?? []) as string[], message: String(body?.message) }) });
    }
    const commitMatch = /^\/repos\/acme\/shop\/git\/commits\/([0-9a-f]{40})$/.exec(path);
    if (commitMatch !== null && method === "GET") {
      const commit = commits.get(commitMatch[1] ?? "");
      return commit === undefined
        ? reply(404, { message: "Not Found" })
        : reply(200, { sha: commitMatch[1], message: commit.message, tree: { sha: commit.tree }, parents: commit.parents.map((parent) => ({ sha: parent })) });
    }
    const treeMatch = /^\/repos\/acme\/shop\/git\/trees\/([0-9a-f]{40})$/.exec(path);
    if (treeMatch !== null && method === "GET") {
      const tree = trees.get(treeMatch[1] ?? "");
      return tree === undefined
        ? reply(404, { message: "Not Found" })
        : reply(200, {
            sha: treeMatch[1],
            truncated: false,
            tree: [...tree].map(([entry, { mode, blob }]) => ({ path: entry, mode, type: "blob", sha: blob })),
          });
    }
    const blobMatch = /^\/repos\/acme\/shop\/git\/blobs\/([0-9a-f]{40})$/.exec(path);
    if (blobMatch !== null && method === "GET") {
      const content = blobs.get(blobMatch[1] ?? "");
      return content === undefined
        ? reply(404, { message: "Not Found" })
        : reply(200, { encoding: "base64", content: Buffer.from(content).toString("base64") });
    }
    const compare = /^\/repos\/acme\/shop\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(path);
    if (compare !== null && method === "GET") {
      const [from, to] = [compare[1] ?? "", compare[2] ?? ""];
      const chain = between(from, to);
      const before = filesAt(from);
      const after = filesAt(to);
      if (chain === undefined || before === undefined || after === undefined) return reply(404, { message: "Not Found" });
      const paths = [...new Set([...before.keys(), ...after.keys()])].sort().filter((file) => before.get(file) !== after.get(file));
      return reply(200, {
        status: chain.length === 0 ? "identical" : "ahead",
        total_commits: chain.length,
        commits: chain.map((id) => ({ sha: id, commit: { message: commits.get(id)?.message ?? "" } })),
        files: paths.map((file) => fileChange(file, before.get(file), after.get(file))),
      });
    }

    // Pull requests and their reviews.
    if (path === "/repos/acme/shop/pulls") {
      if (method === "GET") {
        const denied = needs("pull_requests", "read");
        if (denied !== undefined) return denied;
        const head = (url.searchParams.get("head") ?? "").replace(/^acme:/, "");
        return reply(
          200,
          pulls
            .filter((pull) => pull.head === head && (url.searchParams.get("state") === "all" || pull.state === "open"))
            .map((pull) => ({
              number: pull.number,
              html_url: `https://github.com/acme/shop/pull/${pull.number}`,
              state: pull.state,
              merged_at: pull.merged_at,
              closed_at: pull.closed_at,
            }))
            .reverse(),
        );
      }
      if (method === "POST") {
        const denied = needs("pull_requests", "write");
        if (denied !== undefined) return denied;
        // GitHub reads both branches with the same token: without contents: read, it cannot.
        if (!can(token, "contents", "read")) return refuse(422, "Validation Failed: not all refs are readable");
        const head = String(body?.head);
        const at = refs.get(head);
        if (at === undefined) return refuse(422, "Validation Failed: head does not exist");
        if (between(refs.get(String(body?.base)) ?? "", at)?.length === 0)
          return refuse(422, `Validation Failed: No commits between ${String(body?.base)} and ${head}`);
        const pull: Pull = {
          number: 30 + pulls.length + 1,
          head,
          base: String(body?.base),
          title: String(body?.title),
          body: String(body?.body),
          state: "open",
          merged_at: null,
          closed_at: null,
          reviews: [],
        };
        pulls.push(pull);
        return reply(201, { number: pull.number, html_url: `https://github.com/acme/shop/pull/${pull.number}` });
      }
    }
    const oneMatch = /^\/repos\/acme\/shop\/pulls\/(\d+)(\/merge)?$/.exec(path);
    if (oneMatch !== null && (method === "GET" || method === "PUT")) {
      const denied = method === "GET" ? needs("pull_requests", "read") : needs("contents", "write");
      if (denied !== undefined) return denied;
      const pull = pulls.find((one) => one.number === Number(oneMatch[1]));
      const head = refs.get(pull?.head ?? "");
      if (pull === undefined || head === undefined) return reply(404, { message: "Not Found" });
      if (method === "PUT") {
        merging.meanwhile?.();
        if (merging.refuses !== undefined) return refuse(405, merging.refuses);
        if (pull.state !== "open") return refuse(405, "Pull Request is not mergeable");
        if (body?.sha !== refs.get(pull.head)) return refuse(409, "Head branch was modified. Review and try the merge again.");
        mergePull(pull.number, `${BOT} (${String(body?.merge_method)})`);
        merging.after?.();
        return reply(200, { merged: true, sha: head });
      }
      const chain = between(refs.get(pull.base) ?? "", head) ?? [];
      const [before, after] = [filesAt(pull.base), filesAt(head)];
      const files = [...(after?.keys() ?? [])].filter((file) => before?.get(file) !== after?.get(file));
      return reply(200, {
        number: pull.number,
        state: pull.state,
        merged: pull.merged_at !== null,
        draft: false,
        head: { sha: head },
        base: { ref: pull.base },
        commits: chain.length,
        changed_files: files.length,
        additions: 12,
        deletions: 3,
        mergeable: merging.state === "unknown" ? null : merging.state !== "dirty",
        mergeable_state: merging.state,
      });
    }
    const pullMatch = /^\/repos\/acme\/shop\/pulls\/(\d+)(\/reviews)?$/.exec(path);
    if (pullMatch !== null) {
      const denied = needs("pull_requests", "write");
      if (denied !== undefined) return denied;
      const pull = pulls.find((open) => open.number === Number(pullMatch[1]));
      if (pull === undefined) return reply(404, { message: "Not Found" });
      if (pullMatch[2] === undefined && method === "PATCH") {
        pull.title = String(body?.title);
        pull.body = String(body?.body);
        return reply(200, { number: pull.number, html_url: `https://github.com/acme/shop/pull/${pull.number}` });
      }
      if (pullMatch[2] === "/reviews" && method === "POST") {
        pull.reviews.push({ commit_id: String(body?.commit_id), body: String(body?.body), comments: (body?.comments ?? []) as unknown[] });
        return reply(200, { id: nextId++ });
      }
    }

    // Check runs.
    if (call === "POST /repos/acme/shop/check-runs") {
      const denied = needs("checks", "write");
      if (denied !== undefined) return denied;
      const output = body?.output as { title: string; annotations: CheckRun["annotations"] };
      const run: CheckRun = {
        id: nextId++,
        name: String(body?.name),
        head_sha: String(body?.head_sha),
        conclusion: String(body?.conclusion),
        title: output.title,
        annotations: [...output.annotations],
      };
      checkRuns.push(run);
      return reply(201, { id: run.id, html_url: `https://github.com/acme/shop/runs/${run.id}` });
    }
    const checkMatch = /^\/repos\/acme\/shop\/check-runs\/(\d+)(\/annotations)?$/.exec(path);
    if (checkMatch !== null) {
      const run = checkRuns.find((found) => found.id === Number(checkMatch[1]));
      if (run === undefined) return reply(404, { message: "Not Found" });
      if (checkMatch[2] === "/annotations" && method === "GET") {
        const denied = needs("checks", "read");
        return denied ?? reply(200, run.annotations);
      }
      if (checkMatch[2] === undefined && method === "PATCH") {
        const denied = needs("checks", "write");
        if (denied !== undefined) return denied;
        run.annotations.push(...(body?.output as { annotations: CheckRun["annotations"] }).annotations);
        return reply(200, { id: run.id });
      }
    }
    const listedRuns = /^\/repos\/acme\/shop\/commits\/([0-9a-f]{40})\/check-runs$/.exec(path);
    if (listedRuns !== null && method === "GET") {
      const denied = needs("checks", "read");
      if (denied !== undefined) return denied;
      // filter=latest: the newest run of each name.
      const latest = new Map<string, CheckRun>();
      for (const run of checkRuns.filter((found) => found.head_sha === listedRuns[1])) latest.set(run.name, run);
      return reply(200, {
        total_count: latest.size,
        check_runs: [...latest.values()].map((run) => ({
          id: run.id,
          name: run.name,
          status: "completed",
          conclusion: run.conclusion,
          app: { slug: APP.slug },
        })),
      });
    }

    unknown.push(`${call}${url.search}`);
    return reply(404, { message: "Not Found (unknown to the fake GitHub)" });
  };

  return {
    fetch: fetchImpl,
    base,
    refs,
    pulls,
    checkRuns,
    issues,
    unknown,
    refused,
    filesAt,
    /** The labels of issue `number`: the trigger label until Greenwright sets others. */
    labelsOf: (number: number): readonly string[] => issueLabels.get(number) ?? ["wright"],
    /** The labels created in the repository. */
    repoLabels,
    /** The messages of the commits on `branch` after main's base, oldest first. */
    branchMessages(branch: string): string[] {
      const head = refs.get(branch);
      return head === undefined ? [] : (between(base, head) ?? []).map((id) => commits.get(id)?.message ?? "");
    },
    /** Opens an issue with the trigger label, added by `labelledBy`. */
    openIssue(issue: Omit<FakeIssue, "comments">): void {
      issues.set(issue.number, { ...issue, comments: [] });
    },
    /** A person's comment, written just before poll `poll` (from 1); several for one poll are written in order. */
    commentBefore(poll: number, number: number, author: string, text: () => string): void {
      (beforePolls[poll - 1] ??= []).push(() => {
        issues.get(number)?.comments.push({ id: nextId++, body: text(), user: { login: author }, created_at: new Date().toISOString() });
      });
    },
    /** Before poll `poll` (1 for the first of the replay), `by` adds the label `name` to issue `number`, a second after anything before. */
    labelBefore(poll: number, number: number, name: string, by: string): void {
      (beforePolls[poll - 1] ??= []).push(() => {
        const at = new Date(Date.now() + 1000).toISOString();
        labelEvents.set(number, [
          ...(labelEvents.get(number) ?? []),
          { id: nextId++, event: "labeled", actor: { login: by }, label: { name }, created_at: at },
        ]);
        issueLabels.set(number, [...(issueLabels.get(number) ?? ["wright"]), name]);
      });
    },
    /** A maintainer merges pull request `number`: as on GitHub, that closes the issues its body says it closes. */
    mergePull: (number: number): void => mergePull(number, "wanda"),
    merging,
    lists,
    /** Someone closes issue `number`: it is off the list. */
    closeIssue(number: number): void {
      closedIssues.add(number);
    },
    /** A maintainer closes pull request `number` without merging it: its issue stays open. */
    closePull(number: number): void {
      const pull = pulls.find((one) => one.number === number);
      if (pull === undefined) throw new Error(`there is no pull request #${number}`);
      pull.state = "closed";
      pull.closed_at = new Date().toISOString();
    },
    /** Lets a test poll as often as it likes; a list that did not change is a 304 then, as on GitHub. */
    pollFreely(): void {
      maxPolls = Number.POSITIVE_INFINITY;
      knowsUnchanged = true;
    },
    /** Lets watch poll `count` more times, then stops it: the signal to give it. */
    pollTimes(count: number): AbortSignal {
      maxPolls = polls + count;
      stop = new AbortController();
      return stop.signal;
    },
  };
}

export type FakeGitHub = ReturnType<typeof createFakeGitHub>;
