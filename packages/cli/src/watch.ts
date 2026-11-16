// `greenwright watch`: polls one repository for issues with the trigger label.
// An issue whose label was added by someone with triage permission or more is
// tracked in the store; any other label is ignored.
import {
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_STORE_PATH,
  privateKeyPathFrom,
  readHostConfig,
  readPrivateKey,
  resolveHomePath,
} from "@greenwright/config";
import { openStore, type IssueKey } from "@greenwright/core";
import {
  checkLabelTrust,
  createAppMinter,
  createTokenStore,
  listLabelledIssues,
  type LabelledIssue,
  type RepoRef,
} from "@greenwright/github";
import { compareIssues } from "./changes.js";
import type { CheckDeps } from "./check.js";
import { printable } from "./terminal.js";

/** What `greenwright watch` needs from the outside world. */
export type WatchDeps = CheckDeps & {
  /** Waits `ms` milliseconds, or less if `signal` is aborted. Tests pass one that does not wait. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Aborted when the user presses Ctrl+C. */
  readonly signal: AbortSignal;
  /** This process's name in leases (declared now, used from the next cycle). */
  readonly leaseHolder?: string;
};

/** What `greenwright watch` was asked to do. */
export interface WatchOptions {
  readonly repo: RepoRef;
  /** The trigger label. */
  readonly label: string;
  /** Time between polls while all is well. */
  readonly intervalMs: number;
}

/**
 * After a failed poll, wait at least a minute, doubling with every further
 * failure up to 15 minutes: GitHub's own advice when it gives no retry-after.
 */
const FIRST_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;

/** Runs `greenwright watch` until `deps.signal` is aborted; returns the exit code. */
export async function runWatch(deps: WatchDeps, options: WatchOptions): Promise<number> {
  const { print, signal } = deps;
  const { repo, label } = options;
  const fullName = `${repo.owner}/${repo.name}`;

  const config = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
  if (!config.ok) {
    for (const error of config.errors) {
      print(`✗ Host config${error.path === "" ? "" : ` (${error.path})`}: ${error.message}`);
    }
    return 1;
  }
  const appId = config.value.github.app_id;
  const keyPath = privateKeyPathFrom(deps.env, config.value.github.private_key_path);
  const key = await readPrivateKey(keyPath, { home: deps.home });
  if (!key.ok) {
    for (const error of key.errors) {
      print(`✗ Private key: ${error.message}`);
    }
    return 1;
  }

  // Greenwright's memory: issues seen here are tracked, and survive a restart.
  const opened = await openStore(resolveHomePath(DEFAULT_STORE_PATH, deps.home) ?? DEFAULT_STORE_PATH);
  if (!opened.ok) {
    print(`✗ Store: ${opened.error}`);
    return 1;
  }
  const store = opened.value;

  try {
    // Tokens are minted on demand and reused while fresh (Step 10). Watching
    // and checking labels only need to read issues.
    const tokens = createTokenStore(createAppMinter({ appId, privateKey: key.value }, deps.fetch));

    print(`Watching ${fullName} for issues labelled "${printable(label)}" (Ctrl+C to stop)`);

    let current: readonly LabelledIssue[] | undefined;
    let etag: string | undefined;
    let failures = 0;
    // The last note printed about an issue that is not tracked, so it is not repeated on every change.
    const notes = new Map<number, string>();

    while (!signal.aborted) {
      const problem = await poll();
      if (problem === undefined) {
        failures = 0;
      } else {
        failures += 1;
      }
      const waitMs =
        failures === 0 ? options.intervalMs : Math.min(FIRST_BACKOFF_MS * 2 ** (failures - 1), MAX_BACKOFF_MS);
      if (problem !== undefined) {
        print(`✗ ${problem}; trying again in ${Math.round(waitMs / 1000)}s`);
      }
      await deps.sleep(waitMs, signal);
    }

    print("Stopped watching.");
    return 0;

    /** One poll: returns a problem to report, or undefined when all went well. */
    async function poll(): Promise<string | undefined> {
      const token = await tokens.get(repo, { issues: "read" });
      if (!token.ok) {
        return token.error;
      }
      const list = await listLabelledIssues(token.value.token, repo, label, etag, deps.fetch);
      if (!list.ok) {
        return list.error;
      }
      if (!list.value.changed) {
        return undefined;
      }

      const first = current === undefined;
      const changes = compareIssues(current ?? [], list.value.issues);
      if (first) {
        print(`${list.value.issues.length} issue(s) labelled`);
      }
      let unfinished = 0;
      for (const issue of list.value.issues) {
        const fresh = first || changes.added.includes(issue);
        if (!(await handle(issue, fresh, token.value.token))) {
          unfinished += 1;
        }
      }
      for (const issue of changes.removed) {
        print(`- no longer labelled: #${issue.number}`);
        notes.delete(issue.number);
      }
      current = list.value.issues;

      if (unfinished > 0) {
        // Forget the ETag, so the next poll fetches the list again and retries
        // the unfinished issues even if nothing on GitHub has changed.
        etag = undefined;
        return `${unfinished} issue(s) could not be handled`;
      }
      etag = list.value.etag;
      return undefined;
    }

    /**
     * Handles one labelled issue: checks the label of an issue that is not
     * tracked yet. Returns false when something failed that is worth retrying.
     */
    async function handle(issue: LabelledIssue, fresh: boolean, readToken: string): Promise<boolean> {
      const key: IssueKey = { repo: fullName, number: issue.number };
      const stored = store.get(key);
      if (!stored.ok) {
        print(`✗ #${issue.number}: ${stored.error}`);
        return false;
      }

      if (stored.value === undefined) {
        const trust = await checkLabelTrust(readToken, repo, issue.number, label, deps.fetch);
        if (!trust.ok) {
          note(issue, `✗ #${issue.number}: cannot tell who added the label: ${trust.error}`);
          return true;
        }
        const { actor, role } = trust.value;
        if (!trust.value.trusted) {
          note(issue, `  ignored: ${describeIssue(issue)}; label added by ${printable(actor)} (${printable(role)}), who may not start runs`);
          return true;
        }
        const tracked = store.track(key);
        if (!tracked.ok) {
          print(`✗ #${issue.number}: ${tracked.error}`);
          return false;
        }
        notes.delete(issue.number);
        print(`+ picked up: ${describeIssue(issue)} [${tracked.value.state.kind}]; label added by ${printable(actor)} (${printable(role)})`);
      } else if (fresh) {
        print(`  ${describeIssue(issue)} [${stored.value.state.kind}]`);
      }

      return true;
    }

    /** Prints a note about an issue that is not tracked, unless it is the same as last time. */
    function note(issue: LabelledIssue, text: string): void {
      if (notes.get(issue.number) !== text) {
        print(text);
        notes.set(issue.number, text);
      }
    }
  } finally {
    // However watching ends, the database is closed properly.
    store.close();
  }
}

/** One line about an issue; everything that came from GitHub is made safe to print. */
function describeIssue(issue: LabelledIssue): string {
  return `#${issue.number} ${printable(issue.title)} (by ${printable(issue.author)}) ${printable(issue.url)}`;
}