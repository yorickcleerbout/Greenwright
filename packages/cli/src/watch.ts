// `greenwright watch`: polls one repository for issues with the trigger label,
// and reports issues that get the label or lose it, until stopped.
import {
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_STORE_PATH,
  privateKeyPathFrom,
  readHostConfig,
  readPrivateKey,
  resolveHomePath,
} from "@greenwright/config";
import { openStore, type StoreResult, type StoredIssue } from "@greenwright/core";
import { createAppMinter, createTokenStore, listLabelledIssues, type LabelledIssue, type RepoRef } from "@greenwright/github";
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
  // Tokens are minted on demand and reused while fresh (Step 10). Watching
  // only needs to read issues, so that is all the tokens can do.
  const tokens = createTokenStore(createAppMinter({ appId: config.value.github.app_id, privateKey: key.value }, deps.fetch));

  print(`Watching ${fullName} for issues labelled "${printable(label)}" (Ctrl+C to stop)`);

  let current: readonly LabelledIssue[] | undefined;
  let etag: string | undefined;
  let failures = 0;


  try {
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
  } finally {
    // However the loop ends, the database is closed properly.
    store.close();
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

    etag = list.value.etag;
    if (current === undefined) {
      print(`${list.value.issues.length} issue(s) labelled already`);
      for (const issue of list.value.issues) {
        print(`  ${describeIssue(issue)} ${trackingNote(track(issue))}`);
      }
    } else {
      const changes = compareIssues(current, list.value.issues);
      for (const issue of changes.added) {
        print(`+ labelled: ${describeIssue(issue)} ${trackingNote(track(issue))}`);
      }
      for (const issue of changes.removed) {
        print(`- no longer labelled: #${issue.number}`);
      }
    }
    current = list.value.issues;
    return undefined;
  }

  
  /** Starts tracking a labelled issue; one that is tracked already keeps its state. */
  function track(issue: LabelledIssue): StoreResult<StoredIssue> {
    return store.track({ repo: fullName, number: issue.number });
  }

}

/** One line about an issue; everything that came from GitHub is made safe to print. */
function describeIssue(issue: LabelledIssue): string {
  return `#${issue.number} ${printable(issue.title)} (by ${printable(issue.author)}) ${printable(issue.url)}`;
}

/** What the store knows about an issue, in brackets: its state, or why it could not be tracked. */
function trackingNote(tracked: StoreResult<StoredIssue>): string {
  return tracked.ok ? `[${tracked.value.state.kind}]` : `[✗ not tracked: ${tracked.error}]`;
}