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

/**
 * Opens the store at `path` (":memory:" for one that lives only as long as
 * the process). `now` is the clock; tests pass a fake one.
 *
 * Stub: refuses to open anything.
 */
export async function openStore(_path: string, _now: () => number = Date.now): Promise<StoreResult<Store>> {
  return { ok: false, error: "not implemented yet" };
}