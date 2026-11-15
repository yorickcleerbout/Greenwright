// Greenwright's memory: the state of every issue it tracks, kept in SQLite.
// The store is a cache (ADR-0007): GitHub stays the source of truth, and a
// deleted store can be rebuilt from it. Uses Node's built-in node:sqlite, so
// there is no native add-on to compile and no install script to run.
import { open } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { IssueStateSchema } from "./state-schema.js";
import { transition, type IssueEvent, type IssueState } from "./state-machine.js";

/** Which issue: "owner/name" and the issue number. */
export interface IssueKey {
  readonly repo: string;
  readonly number: number;
}

/** An issue as the store remembers it. */
export interface StoredIssue {
  /** "owner/name" in lower case: GitHub ignores case in repository names. */
  readonly repo: string;
  readonly number: number;
  readonly state: IssueState;
  /** When the state last changed, in milliseconds since 1970. */
  readonly updatedAtMs: number;
}

export type StoreResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** The store's operations. All of them are synchronous: node:sqlite runs queries directly. */
export interface Store {
  /** The issue as stored, or undefined if Greenwright has never seen it. */
  get(key: IssueKey): StoreResult<StoredIssue | undefined>;
  /** Starts tracking an issue in intake. An issue that is already tracked is left as it is. */
  track(key: IssueKey): StoreResult<StoredIssue>;
  /** Applies an event through the state machine and saves the result, all or nothing. */
  apply(key: IssueKey, event: IssueEvent): StoreResult<StoredIssue>;
  /** Closes the database. */
  close(): void;
}

/** The database layout this code expects; kept in SQLite's user_version. */
const SCHEMA_VERSION = 1;

const SCHEMA = `
  CREATE TABLE issues (
    repo       TEXT    NOT NULL,
    number     INTEGER NOT NULL,
    state      TEXT    NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (repo, number)
  ) STRICT;
  PRAGMA user_version = ${SCHEMA_VERSION};
`;

/** One row of the issues table, as node:sqlite returns it. */
const IssueRow = z.object({ repo: z.string(), number: z.number(), state: z.string(), updated_at: z.number() });

/**
 * Opens the store at `path` (":memory:" for one that lives only as long as
 * the process). `now` is the clock; tests pass a fake one.
 */
export async function openStore(path: string, now: () => number = Date.now): Promise<StoreResult<Store>> {
  const db = new DatabaseSync(path, { defensive: true });
  db.exec(SCHEMA);

  const read = (key: IssueKey): StoreResult<StoredIssue | undefined> => {
    const row = db.prepare("SELECT repo, number, state, updated_at FROM issues WHERE repo = ? AND number = ?").get(key.repo, key.number);
    if (row === undefined) {
      return { ok: true, value: undefined };
    }
    const parsed = IssueRow.parse(row);
    return {
      ok: true,
      value: { repo: parsed.repo, number: parsed.number, state: IssueStateSchema.parse(JSON.parse(parsed.state)), updatedAtMs: parsed.updated_at },
    };
  };

  return {
    ok: true,
    value: {
      get: read,
      track(key) {
        db.prepare("INSERT INTO issues (repo, number, state, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(
          key.repo,
          key.number,
          JSON.stringify({ kind: "intake" }),
          now(),
        );
        const stored = read(key);
        return stored.ok && stored.value !== undefined ? { ok: true, value: stored.value } : { ok: false, error: "not tracked" };
      },
            apply(key, event) {
        // IMMEDIATE takes the write lock at once, so nothing can change the
        // issue between reading its state and saving the new one.
        db.exec("BEGIN IMMEDIATE");
        const stored = read(key);
        if (!stored.ok || stored.value === undefined) {
          db.exec("ROLLBACK");
          return { ok: false, error: `${key.repo}#${key.number} is not tracked` };
        }
        const next = transition(stored.value.state, event);
        if (!next.ok) {
          db.exec("ROLLBACK");
          return { ok: false, error: next.error };
        }
        const updatedAtMs = now();
        db.prepare("UPDATE issues SET state = ?, updated_at = ? WHERE repo = ? AND number = ?").run(
          JSON.stringify(next.state),
          updatedAtMs,
          key.repo,
          key.number,
        );
        db.exec("COMMIT");
        return { ok: true, value: { ...stored.value, state: next.state, updatedAtMs } };
      },
      close() {
        db.close();
      },
    },
  };
}