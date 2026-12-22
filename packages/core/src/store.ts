// Greenwright's memory: the state of every issue it tracks, kept in SQLite.
// The store is a cache (ADR-0007): GitHub stays the source of truth, and a
// deleted store can be rebuilt from it. Uses Node's built-in node:sqlite, so
// there is no native add-on to compile and no install script to run.
import { open, stat } from "node:fs/promises";
import { makePrivate } from "@greenwright/platform";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { IssueStateSchema } from "./state-schema.js";
import { isFinished, transition, type IssueEvent, type IssueState } from "./state-machine.js";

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
  /** Who holds the issue right now; absent when nobody does (or the last lease expired). */
  readonly lease?: Lease;
  /** Where reading the issue's comments continues: only later comments can hold commands. */
  readonly commentCursor: CommentCursor;
  /** Where reading the issue's label events continues: only later ones can be actions (ADR-0023). */
  readonly labelCursor: CommentCursor;
  /** What the agent runs on this issue have used so far, all runs together. */
  readonly usage: Usage;
  /** The issue's title as GitHub last gave it: written by whoever opened the issue, so untrusted text. */
  readonly title?: string;
  /** The number of its pull request, once it has one. */
  readonly pull?: number;
  /** When it was picked up, in milliseconds since 1970; absent when that is not known (restored, or tracked before 1.4). */
  readonly pickedUpAtMs?: number;
  /** When its run was over (merged, declined or cancelled); absent until then, or when that is not known. */
  readonly finishedAtMs?: number;
}

/**
 * What moved an issue: Greenwright's own work, a label, a comment, the
 * dashboard, or its pull request being merged or closed. "restored" starts the history of an
 * issue whose earlier changes are not known: rebuilt from its status
 * comment, or tracked before 1.4.
 */
export type ChangeSource = "greenwright" | "label" | "comment" | "dashboard" | "pull-request" | "restored";

/** Why an issue moves, for its history. */
export interface ChangeCause {
  readonly source: ChangeSource;
  /** The GitHub login of the person who did it. */
  readonly actor?: string;
  /** When it happened, when that was before now (a merge seen later), in milliseconds since 1970. */
  readonly atMs?: number;
}

/** One change of an issue's state. */
export interface StateChange {
  /** The state it left; absent for the first one. */
  readonly from?: IssueState["kind"];
  readonly to: IssueState["kind"];
  readonly atMs: number;
  readonly source: ChangeSource;
  readonly actor?: string;
}

/** What GitHub says of an issue that the store keeps to show: what is left out stays as it was. */
export interface IssueDetails {
  readonly title?: string;
  readonly pull?: number;
}

/** What Greenwright's record of an issue on GitHub says, for Store.restore. */
export interface RestoredIssue {
  readonly state: IssueState;
  readonly commentCursor: CommentCursor;
  /** Where reading label events continues; a record written before 1.3 has none. */
  readonly labelCursor?: CommentCursor;
  readonly usage: Usage;
}

/** Tokens and money used by AI models, as the model proxy counts them. */
export interface Usage {
  readonly tokens: number;
  readonly costUsd: number;
}

/** Where reading comments continues: after this comment id, created at or after this time (ISO 8601). */
export interface CommentCursor {
  readonly afterId: number;
  readonly since: string;
}

/** A time-limited claim on an issue: while it lasts, only its holder works on the issue. */
export interface Lease {
  /** Who holds it, e.g. "laptop:4242:9f3a" (host, process, random part). */
  readonly holder: string;
  /** When it ends unless renewed, in milliseconds since 1970. */
  readonly expiresAtMs: number;
}

export type StoreResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** The store's operations. All of them are synchronous: node:sqlite runs queries directly. */
export interface Store {
  /** The issue as stored, or undefined if Greenwright has never seen it. */
  get(key: IssueKey): StoreResult<StoredIssue | undefined>;
  /**
   * Every issue tracked in `repo`, by number, or in every repository without
   * one, whether GitHub still lists it or not. One whose row is damaged is
   * left out: get says so for it.
   */
  list(repo?: string): StoreResult<readonly StoredIssue[]>;
  /** What every agent run since `atMs` used, in every repository; runs before 1.4 were not dated, and are left out. */
  spentSince(atMs: number): StoreResult<Usage>;
  /** Starts tracking an issue in intake. An issue that is already tracked is left as it is. */
  track(key: IssueKey, cause?: ChangeCause): StoreResult<StoredIssue>;
  /**
   * Tracks an issue the store has lost, where its record on GitHub says it
   * was: its state, its comment cursor and what it has used. An issue that is
   * already tracked is left as it is: the store's own state wins.
   */
  restore(key: IssueKey, restored: RestoredIssue): StoreResult<StoredIssue>;
  /**
   * Applies an event through the state machine and saves the result, all or
   * nothing. Without a `cause`, it is Greenwright's own work, done now.
   */
  apply(key: IssueKey, event: IssueEvent, cause?: ChangeCause): StoreResult<StoredIssue>;
  /** Every change of the issue's state, oldest first; none for an issue that is not tracked. */
  history(key: IssueKey): StoreResult<readonly StateChange[]>;
  /** Takes the issue for `holder` for `ttlMs`: works if nobody else holds it, or their lease expired. */
  acquire(key: IssueKey, holder: string, ttlMs: number): StoreResult<Lease>;
  /** Extends `holder`'s lease by `ttlMs` from now (a heartbeat): only while `holder` still holds it. */
  renew(key: IssueKey, holder: string, ttlMs: number): StoreResult<Lease>;
  /** Gives the issue up: only `holder` can release its own lease. */
  release(key: IssueKey, holder: string): StoreResult<undefined>;
  /** Moves the issue's comment cursor forward, past comments that have been handled. Never backwards. */
  advanceCommentCursor(key: IssueKey, cursor: CommentCursor): StoreResult<CommentCursor>;
  /** Moves the issue's label cursor forward, past label events that have been handled. */
  advanceLabelCursor(key: IssueKey, cursor: CommentCursor): StoreResult<CommentCursor>;
  /** Remembers the issue's title or its pull request's number, as GitHub gives them. */
  setDetails(key: IssueKey, details: IssueDetails): StoreResult<undefined>;
  /** Adds what one agent run used to the issue's total, and returns the new total. */
  addUsage(key: IssueKey, usage: Usage): StoreResult<Usage>;
  /** Closes the database. */
  close(): void;
}

/**
 * How to get from each layout to the next: MIGRATIONS[n] turns layout n into
 * layout n + 1. A new store is simply an old one with nothing in it, so it
 * takes the same steps, and every step is exercised by every new store.
 * STRICT makes SQLite enforce the column types (by default it would store
 * text in an INTEGER column without complaint).
 */
const MIGRATIONS: readonly string[] = [
  // 0 → 1: the issues and their states.
  `CREATE TABLE issues (
     repo       TEXT    NOT NULL,
     number     INTEGER NOT NULL,
     state      TEXT    NOT NULL,
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (repo, number)
   ) STRICT;`,
  // 1 → 2: who holds each issue, and until when (a lease).
  `ALTER TABLE issues ADD COLUMN lease_holder TEXT;
   ALTER TABLE issues ADD COLUMN lease_expires_at INTEGER;`,
  // 2 → 3: where reading each issue's comments continues. Issues tracked
  // before this layout start at the moment of the upgrade: their older
  // comments were never read as commands, and are not read now.
  `ALTER TABLE issues ADD COLUMN comments_after_id INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE issues ADD COLUMN comments_since TEXT NOT NULL DEFAULT '';
   UPDATE issues SET comments_since = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');`,
  // 3 → 4: what the agent runs on each issue have used. Money in millionths
  // of a dollar, as a whole number, so adding many small runs never drifts.
  `ALTER TABLE issues ADD COLUMN used_tokens INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE issues ADD COLUMN used_micro_usd INTEGER NOT NULL DEFAULT 0;`,
  // 4 → 5: where reading each issue's label events continues (ADR-0023).
  // As with comments, issues tracked before start at the upgrade: a label
  // added before it was never an action, and is not one now.
  `ALTER TABLE issues ADD COLUMN labels_after_id INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE issues ADD COLUMN labels_since TEXT NOT NULL DEFAULT '';
   UPDATE issues SET labels_since = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');`,
  // 5 → 6: what the dashboard shows of an issue (ADR-0024). A finished run
  // never changes again, so it ended when its state last changed; when an
  // issue was picked up was never kept, and stays unknown. A damaged state is
  // passed over here: reading that issue reports it.
  `ALTER TABLE issues ADD COLUMN title TEXT;
   ALTER TABLE issues ADD COLUMN pull INTEGER;
   ALTER TABLE issues ADD COLUMN picked_up_at INTEGER;
   ALTER TABLE issues ADD COLUMN finished_at INTEGER;
   UPDATE issues SET finished_at = updated_at
     WHERE CASE WHEN json_valid(state) THEN json_extract(state, '$.kind') END IN ('merged', 'declined', 'cancelled');
   CREATE TABLE changes (
     id         INTEGER PRIMARY KEY,
     repo       TEXT    NOT NULL,
     number     INTEGER NOT NULL,
     from_state TEXT,
     to_state   TEXT    NOT NULL,
     at         INTEGER NOT NULL,
     source     TEXT    NOT NULL,
     actor      TEXT
   ) STRICT;
   CREATE INDEX changes_of_issue ON changes (repo, number);
   INSERT INTO changes (repo, number, to_state, at, source)
     SELECT repo, number, json_extract(state, '$.kind'), updated_at, 'restored' FROM issues
     WHERE CASE WHEN json_valid(state) THEN json_extract(state, '$.kind') END IS NOT NULL;`,
  // 6 → 7: what each agent run used, and when, for the dashboard's spend this
  // month (ADR-0024). The issues keep their totals: budgets count with those.
  `CREATE TABLE spending (
     id        INTEGER PRIMARY KEY,
     repo      TEXT    NOT NULL,
     number    INTEGER NOT NULL,
     at        INTEGER NOT NULL,
     tokens    INTEGER NOT NULL,
     micro_usd INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX spending_by_time ON spending (at);`,
];

/** The layout this code expects, kept in SQLite's user_version: one more than the last migration's start. */
const SCHEMA_VERSION = MIGRATIONS.length;

/** One row of the issues table, as node:sqlite returns it. */
const IssueRow = z.object({
  repo: z.string(),
  number: z.number(),
  state: z.string(),
  updated_at: z.number(),
  lease_holder: z.string().nullable(),
  lease_expires_at: z.number().nullable(),
  comments_after_id: z.number(),
  comments_since: z.iso.datetime(),
  labels_after_id: z.number(),
  labels_since: z.iso.datetime(),
  used_tokens: z.number(),
  used_micro_usd: z.number(),
  title: z.string().nullable(),
  pull: z.number().nullable(),
  picked_up_at: z.number().nullable(),
  finished_at: z.number().nullable(),
});

/** Every kind of state, for reading a change back; the type makes the compiler check none is missing. */
const KINDS: Readonly<Record<IssueState["kind"], true>> = {
  intake: true,
  "needs-info": true,
  declined: true,
  baseline: true,
  blocked: true,
  "spec-and-plan": true,
  "awaiting-spec-approval": true,
  build: true,
  review: true,
  "awaiting-pr-approval": true,
  merged: true,
  failed: true,
  cancelled: true,
};
const Kind = z.enum(Object.keys(KINDS) as [IssueState["kind"], ...IssueState["kind"][]]);

/** One row of the changes table. */
const ChangeRow = z.object({
  from_state: Kind.nullable(),
  to_state: Kind,
  at: z.number(),
  source: z.enum(["greenwright", "label", "comment", "dashboard", "pull-request", "restored"]),
  actor: z.string().nullable(),
});

/** A record from GitHub, checked before it becomes a row. */
const RestoredIssueSchema = z.object({
  state: IssueStateSchema,
  commentCursor: z.object({ afterId: z.number().int().nonnegative(), since: z.iso.datetime() }),
  labelCursor: z.object({ afterId: z.number().int().nonnegative(), since: z.iso.datetime() }).optional(),
  usage: z.object({ tokens: z.number().int().nonnegative(), costUsd: z.number().nonnegative().finite() }),
});

/** Millionths of a dollar in one dollar. */
const MICRO = 1_000_000;

/** A lease holder's name: short, and only characters that are safe in logs and messages. */
const HOLDER = /^[A-Za-z0-9._:-]{1,100}$/;

/** The longest lease Greenwright gives out. A worker that disappears blocks an issue at most this long. */
const MAX_LEASE_MS = 60 * 60 * 1000;

/** "owner/name" in GitHub's characters, after lower-casing. */
const REPO = /^[a-z0-9-]+\/[a-z0-9._-]+$/;
/**
 * Opens the store at `path` (":memory:" for one that lives only as long as
 * the process). `now` is the clock; tests pass a fake one. Never throws.
 */
export async function openStore(path: string, now: () => number = Date.now): Promise<StoreResult<Store>> {
  if (path !== ":memory:") {
    const created = await createPrivateFile(path);
    if (!created.ok) {
      return fail(created.private ? `cannot make the store at ${path} private: ${created.message}` : `cannot open the store at ${path}: ${created.message}`);
    }
  }

  let db: DatabaseSync;
  try {
    // defensive: SQL can then not be used to deliberately corrupt the file.
    db = new DatabaseSync(path, { defensive: true });
    const version = z.object({ user_version: z.number() }).parse(db.prepare("PRAGMA user_version").get()).user_version;
    if (version > SCHEMA_VERSION) {
      db.close();
      return fail(`the store at ${path} was written by a different version of Greenwright (layout ${version})`);
    }
    // Before an upgrade, a private copy of the store as it is: a new
    // Greenwright that goes wrong can then be rolled back, with the old
    // version and this file. A new, empty store (layout 0) has nothing to keep.
    if (path !== ":memory:" && version > 0 && version < SCHEMA_VERSION) {
      const kept = await keepCopy(db, `${path}.layout-${version}.backup`);
      if (!kept.ok) {
        db.close();
        return fail(`cannot keep a copy of the store at ${path} before upgrading it: ${kept.message}`);
      }
    }
    // Each step runs in its own transaction, together with the new version
    // number, so a store is never left half-way between two layouts.
    for (let from = version; from < SCHEMA_VERSION; from += 1) {
      db.exec(`BEGIN; ${MIGRATIONS[from]} PRAGMA user_version = ${from + 1}; COMMIT;`);
    }
  } catch (error) {
    return fail(`cannot open the store at ${path}: ${messageOf(error)}`);
  }

  return { ok: true, value: createStore(db, now) };
}

/** A file created, or why not: `private` when it exists but could not be made private. */
type Created = { readonly ok: true; readonly existed: boolean } | { readonly ok: false; readonly private: boolean; readonly message: string };

/**
 * Creates `path` for its owner only, before SQLite opens or writes it, so it
 * is never readable by others: the store names the repositories Greenwright
 * serves. "wx" creates the file only if it is missing, and says so by
 * succeeding: whether it existed is learnt from the create itself, not from a
 * look beforehand that could be out of date by the time of the create. On
 * Windows the mode means nothing, so a new file gets a private access control
 * list before anything is written to it (ADR-0015).
 */
async function createPrivateFile(path: string): Promise<Created> {
  try {
    let existed = false;
    try {
      await (await open(path, "wx", 0o600)).close();
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) {
        throw error;
      }
      existed = true;
    }
    if (!existed && process.platform === "win32") {
      const privacy = await makePrivate(path, "file");
      if (!privacy.ok) {
        return { ok: false, private: true, message: privacy.message };
      }
    }
    return { ok: true, existed };
  } catch (error) {
    return { ok: false, private: false, message: messageOf(error) };
  }
}

/**
 * Writes a consistent copy of the open store `db` to `backup`, private like
 * the store. An earlier copy there (an upgrade from the same layout that was
 * tried before) is kept as it is: it is the older of the two.
 */
async function keepCopy(db: DatabaseSync, backup: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  const earlier = await stat(backup).then(
    (found) => found.size > 0,
    () => false,
  );
  if (earlier) return { ok: true };
  const created = await createPrivateFile(backup);
  if (!created.ok) return { ok: false, message: created.message };
  try {
    // VACUUM INTO writes the whole database, as one transaction sees it, into
    // the empty file: unlike copying the file, it cannot catch a write half-way.
    db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
}

function createStore(db: DatabaseSync, now: () => number): Store {
  const select = db.prepare(
    `SELECT repo, number, state, updated_at, lease_holder, lease_expires_at, comments_after_id, comments_since, labels_after_id, labels_since, used_tokens, used_micro_usd, title, pull, picked_up_at, finished_at FROM issues WHERE repo = ? AND number = ?`,
  );
  // Without a repository (null), every one.
  const selectKeys = db.prepare("SELECT repo, number FROM issues WHERE repo = COALESCE(?, repo) ORDER BY repo, number");
  const insertSpending = db.prepare("INSERT INTO spending (repo, number, at, tokens, micro_usd) VALUES (?, ?, ?, ?, ?)");
  const sumSpending = db.prepare("SELECT COALESCE(SUM(tokens), 0) AS tokens, COALESCE(SUM(micro_usd), 0) AS micro_usd FROM spending WHERE at >= ?");
  const insert = db.prepare(
    "INSERT INTO issues (repo, number, state, updated_at, comments_since, labels_since, picked_up_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
  );
  // DO NOTHING: an issue the store still tracks keeps its own state.
  const restoreRow = db.prepare(
    "INSERT INTO issues (repo, number, state, updated_at, comments_after_id, comments_since, labels_after_id, labels_since, used_tokens, used_micro_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
  );
  const update = db.prepare("UPDATE issues SET state = ?, updated_at = ?, finished_at = ? WHERE repo = ? AND number = ?");
  const setCursor = db.prepare("UPDATE issues SET comments_after_id = ?, comments_since = ? WHERE repo = ? AND number = ?");
  const setLabelCursor = db.prepare("UPDATE issues SET labels_after_id = ?, labels_since = ? WHERE repo = ? AND number = ?");
  const setLease = db.prepare("UPDATE issues SET lease_holder = ?, lease_expires_at = ? WHERE repo = ? AND number = ?");
  const insertChange = db.prepare("INSERT INTO changes (repo, number, from_state, to_state, at, source, actor) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const selectChanges = db.prepare("SELECT from_state, to_state, at, source, actor FROM changes WHERE repo = ? AND number = ? ORDER BY id");
  // COALESCE: what is not given (null) stays as it was.
  const setShown = db.prepare("UPDATE issues SET title = COALESCE(?, title), pull = COALESCE(?, pull) WHERE repo = ? AND number = ?");
  const setUsage = db.prepare("UPDATE issues SET used_tokens = ?, used_micro_usd = ? WHERE repo = ? AND number = ?");

  const read = (key: Key): StoreResult<StoredIssue | undefined> => {
    const row = select.get(key.repo, key.number);
    if (row === undefined) {
      return { ok: true, value: undefined };
    }
    const parsed = IssueRow.safeParse(row);
    const state = parsed.success ? IssueStateSchema.safeParse(parseJson(parsed.data.state)) : undefined;
    if (!parsed.success || state === undefined || !state.success) {
      // The store is only a cache: deleting it is always safe, and Greenwright
      // rebuilds it from GitHub (ADR-0007).
      return fail(`the stored state of ${key.repo}#${key.number} is damaged; delete the store to rebuild it from GitHub`);
    }

    const { lease_holder: holder, lease_expires_at: expiresAtMs, title, pull, picked_up_at: pickedUpAtMs, finished_at: finishedAtMs } = parsed.data;
    // A lease that has run out is no lease at all: anyone may take the issue.
    const lease = holder !== null && expiresAtMs !== null && expiresAtMs > now() ? { holder, expiresAtMs } : undefined;
    return {
      ok: true,
      value: {
        repo: parsed.data.repo,
        number: parsed.data.number,
        state: state.data,
        updatedAtMs: parsed.data.updated_at,
        commentCursor: { afterId: parsed.data.comments_after_id, since: parsed.data.comments_since },
        labelCursor: { afterId: parsed.data.labels_after_id, since: parsed.data.labels_since },
        usage: { tokens: parsed.data.used_tokens, costUsd: parsed.data.used_micro_usd / MICRO },
        ...(title === null ? {} : { title }),
        ...(pull === null ? {} : { pull }),
        ...(pickedUpAtMs === null ? {} : { pickedUpAtMs }),
        ...(finishedAtMs === null ? {} : { finishedAtMs }),
        ...(lease === undefined ? {} : { lease }),
      },
    };
  };

  /** Adds a change to the issue's history, in the transaction that makes it. */
  const saveChange = (key: Key, from: IssueState | undefined, to: IssueState, atMs: number, cause: ChangeCause): void => {
    insertChange.run(key.repo, key.number, from?.kind ?? null, to.kind, atMs, cause.source, cause.actor ?? null);
  };

  /** Gives `holder` the issue until `ttlMs` from now. */
  const saveLease = (key: Key, holder: string, ttlMs: number): StoreResult<Lease> => {
    const expiresAtMs = now() + ttlMs;
    setLease.run(holder, expiresAtMs, key.repo, key.number);
    return { ok: true, value: { holder, expiresAtMs } };
  };

  /** The issue, or an error if it is not tracked (or its row is damaged). */
  const readTracked = (key: Key): StoreResult<StoredIssue> => {
    const stored = read(key);
    if (!stored.ok) {
      return stored;
    }
    return stored.value === undefined ? fail(`${key.repo}#${key.number} is not tracked`) : { ok: true, value: stored.value };
  };
  return {
    get(raw) {
      const key = normaliseKey(raw);
      return key.ok ? guarded(() => read(key.value)) : key;
    },

    list(raw) {
      const repo = raw?.toLowerCase();
      if (repo !== undefined && !REPO.test(repo)) {
        return fail(`"${raw}" is not a repository as owner/name`);
      }
      return guarded(() => {
        const keys = z.array(z.object({ repo: z.string(), number: z.number() })).parse(selectKeys.all(repo ?? null));
        // A damaged row stops only its own issue, not the ones after it.
        const issues = keys.flatMap((key) => {
          const stored = read(key);
          return stored.ok && stored.value !== undefined ? [stored.value] : [];
        });
        return { ok: true, value: issues };
      });
    },

    track(raw, cause = { source: "greenwright" }) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      return transaction(db, () => {
        const trackedAt = now();
        const since = new Date(trackedAt).toISOString();
        const added = insert.run(key.value.repo, key.value.number, JSON.stringify({ kind: "intake" }), trackedAt, since, since, trackedAt);
        const stored = read(key.value);
        if (!stored.ok) {
          return stored;
        }
        if (added.changes > 0 && stored.value !== undefined) {
          saveChange(key.value, undefined, stored.value.state, trackedAt, cause);
        }
        return stored.value === undefined ? fail("lost the issue it had just tracked") : { ok: true, value: stored.value };
      });
    },

    restore(raw, restored) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      // The record comes from GitHub: checked as strictly as the store's own rows.
      const checked = RestoredIssueSchema.safeParse(restored);
      if (!checked.success) {
        return fail(`the record of ${key.value.repo}#${key.value.number} is not one Greenwright wrote`);
      }
      const { state, commentCursor, usage } = checked.data;
      return transaction(db, () => {
        // Rounded, not up: the record holds the total as the store counted it.
        const micro = Math.round(usage.costUsd * MICRO);
        const restoredAt = now();
        // A record written before 1.3 has no label cursor: label events start
        // at the restore, so no label added before is taken as an action.
        const labels = checked.data.labelCursor ?? { afterId: 0, since: new Date(restoredAt).toISOString() };
        const added = restoreRow.run(
          key.value.repo,
          key.value.number,
          JSON.stringify(state),
          restoredAt,
          commentCursor.afterId,
          commentCursor.since,
          labels.afterId,
          labels.since,
          usage.tokens,
          micro,
        );
        const stored = read(key.value);
        if (!stored.ok) {
          return stored;
        }
        if (added.changes > 0) {
          saveChange(key.value, undefined, state, restoredAt, { source: "restored" });
        }
        return stored.value === undefined ? fail("lost the issue it had just restored") : { ok: true, value: stored.value };
      });
    },

    apply(raw, event, cause = { source: "greenwright" }) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      return transaction(db, () => {
        const stored = readTracked(key.value);
        if (!stored.ok) {
          return stored;
        }
        const next = transition(stored.value.state, event);
        if (!next.ok) {
          return fail(next.error);
        }
        // When it happened, if that is known: GitHub's clock can disagree with
        // this one, so never before the last change, and never after now.
        const seenAt = now();
        const updatedAtMs = Math.min(Math.max(cause.atMs ?? seenAt, stored.value.updatedAtMs), seenAt);
        const over = isFinished(next.state);
        update.run(JSON.stringify(next.state), updatedAtMs, over ? updatedAtMs : null, key.value.repo, key.value.number);
        saveChange(key.value, stored.value.state, next.state, updatedAtMs, cause);
        return { ok: true, value: { ...stored.value, state: next.state, updatedAtMs, ...(over ? { finishedAtMs: updatedAtMs } : {}) } };
      });
    },

    acquire(raw, holder, ttlMs) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      const checked = checkLease(holder, ttlMs);
      if (!checked.ok) {
        return checked;
      }
      return transaction(db, () => {
        const stored = readTracked(key.value);
        if (!stored.ok) {
          return stored;
        }
        const current = stored.value.lease;
        if (current !== undefined && current.holder !== holder) {
          return fail(`${key.value.repo}#${key.value.number} is held by ${current.holder} until ${new Date(current.expiresAtMs).toISOString()}`);
        }
        return saveLease(key.value, holder, ttlMs);
      });
    },

    renew(raw, holder, ttlMs) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      const checked = checkLease(holder, ttlMs);
      if (!checked.ok) {
        return checked;
      }
      return transaction(db, () => {
        const stored = readTracked(key.value);
        if (!stored.ok) {
          return stored;
        }
        // Only a lease that is still running can be renewed. Once it has
        // expired, someone else may already have taken the issue; the old
        // holder has to acquire it again, and find out.
        if (stored.value.lease?.holder !== holder) {
          return fail(`${key.value.repo}#${key.value.number} is not held by ${holder}`);
        }
        return saveLease(key.value, holder, ttlMs);
      });
    },

    release(raw, holder) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      const checked = checkLease(holder, 1);
      if (!checked.ok) {
        return checked;
      }
      return transaction(db, () => {
        const stored = readTracked(key.value);
        if (!stored.ok) {
          return stored;
        }
        // Checked, so that a holder whose lease expired cannot free an issue
        // that someone else has taken over in the meantime.
        if (stored.value.lease?.holder !== holder) {
          return fail(`${key.value.repo}#${key.value.number} is not held by ${holder}`);
        }
        setLease.run(null, null, key.value.repo, key.value.number);
        return { ok: true, value: undefined };
      });
    },

    advanceCommentCursor(raw, cursor) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      if (!Number.isSafeInteger(cursor.afterId) || Number.isNaN(Date.parse(cursor.since))) {
        return fail("a comment cursor needs a comment id and an ISO 8601 time");
      }
      return transaction(db, () => {
        const stored = readTracked(key.value);
        if (!stored.ok) {
          return stored;
        }
        // Never backwards: going back would read handled commands again, and
        // an approval or a cancel must never be carried out twice.
        const current = stored.value.commentCursor;
        if (cursor.afterId < current.afterId || Date.parse(cursor.since) < Date.parse(current.since)) {
          return fail(`the comment cursor of ${key.value.repo}#${key.value.number} only moves forward`);
        }
        setCursor.run(cursor.afterId, cursor.since, key.value.repo, key.value.number);
        return { ok: true, value: cursor };
      });
    },

    advanceLabelCursor(raw, cursor) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      if (!Number.isSafeInteger(cursor.afterId) || Number.isNaN(Date.parse(cursor.since))) {
        return fail("a label cursor needs an event id and an ISO 8601 time");
      }
      return transaction(db, () => {
        const stored = readTracked(key.value);
        if (!stored.ok) {
          return stored;
        }
        // Never backwards, like the comment cursor: an action label must
        // never be carried out twice.
        const current = stored.value.labelCursor;
        if (cursor.afterId < current.afterId || Date.parse(cursor.since) < Date.parse(current.since)) {
          return fail(`the label cursor of ${key.value.repo}#${key.value.number} only moves forward`);
        }
        setLabelCursor.run(cursor.afterId, cursor.since, key.value.repo, key.value.number);
        return { ok: true, value: cursor };
      });
    },

    spentSince(atMs) {
      return guarded(() => {
        const spent = z.object({ tokens: z.number(), micro_usd: z.number() }).parse(sumSpending.get(atMs));
        return { ok: true, value: { tokens: spent.tokens, costUsd: spent.micro_usd / MICRO } };
      });
    },

    history(raw) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      return guarded(() => {
        const rows = z.array(ChangeRow).safeParse(selectChanges.all(key.value.repo, key.value.number));
        if (!rows.success) {
          return fail(`the stored history of ${key.value.repo}#${key.value.number} is damaged; delete the store to rebuild it from GitHub`);
        }
        return {
          ok: true,
          value: rows.data.map((row) => ({
            ...(row.from_state === null ? {} : { from: row.from_state }),
            to: row.to_state,
            atMs: row.at,
            source: row.source,
            ...(row.actor === null ? {} : { actor: row.actor }),
          })),
        };
      });
    },

    setDetails(raw, { title, pull }) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      if (pull !== undefined && !(Number.isSafeInteger(pull) && pull > 0)) {
        return fail(`${pull} is not a pull request's number`);
      }
      return transaction(db, () => {
        const stored = readTracked(key.value);
        if (!stored.ok) {
          return stored;
        }
        setShown.run(title ?? null, pull ?? null, key.value.repo, key.value.number);
        return { ok: true, value: undefined };
      });
    },

    addUsage(raw, usage) {
      const key = normaliseKey(raw);
      if (!key.ok) {
        return key;
      }
      // "Not within range" on purpose, so that NaN and Infinity are refused too.
      if (!(Number.isSafeInteger(usage.tokens) && usage.tokens >= 0) || !(usage.costUsd >= 0 && usage.costUsd < Number.MAX_SAFE_INTEGER / MICRO)) {
        return fail("usage needs a whole, non-negative number of tokens and a non-negative cost");
      }
      return transaction(db, () => {
        const stored = readTracked(key.value);
        if (!stored.ok) {
          return stored;
        }
        // Each run's cost is rounded up to a whole millionth of a dollar, so
        // the total is never below what was actually spent.
        const tokens = stored.value.usage.tokens + usage.tokens;
        const spent = Math.ceil(usage.costUsd * MICRO - 1e-6);
        const microUsd = Math.round(stored.value.usage.costUsd * MICRO) + spent;
        insertSpending.run(key.value.repo, key.value.number, now(), usage.tokens, spent);
        setUsage.run(tokens, microUsd, key.value.repo, key.value.number);
        return { ok: true, value: { tokens, costUsd: microUsd / MICRO } };
      });
    },

    close() {
      db.close();
    },
  };
}

/** A key that has been checked: lower-case "owner/name" and a positive issue number. */
interface Key {
  readonly repo: string;
  readonly number: number;
}

function normaliseKey(key: IssueKey): StoreResult<Key> {
  const repo = key.repo.toLowerCase();
  if (!REPO.test(repo) || !Number.isSafeInteger(key.number) || key.number <= 0) {
    return fail(`"${key.repo}#${key.number}" is not an issue as owner/name#number`);
  }
  return { ok: true, value: { repo, number: key.number } };
}

/** A lease request that makes sense: a valid holder name, and a whole number of milliseconds up to an hour. */
function checkLease(holder: string, ttlMs: number): StoreResult<undefined> {
  if (!HOLDER.test(holder)) {
    return fail(`"${holder}" is not a valid lease holder name`);
  }
  // "Not within range" on purpose, so that NaN is refused too (Step 5).
  if (!(Number.isSafeInteger(ttlMs) && ttlMs > 0 && ttlMs <= MAX_LEASE_MS)) {
    return fail(`a lease lasts from 1 millisecond to ${MAX_LEASE_MS / 60_000} minutes, not ${ttlMs}`);
  }
  return { ok: true, value: undefined };
}

/**
 * Runs `operation` in a transaction: saved if it returns a success, undone
 * if it returns an error or throws. IMMEDIATE takes the write lock at once,
 * so nothing can change the data between the operation's reads and writes.
 * An unexpected SQLite error becomes a result, like everywhere in the store.
 */
function transaction<T>(db: DatabaseSync, operation: () => StoreResult<T>): StoreResult<T> {
  return guarded(() => {
    db.exec("BEGIN IMMEDIATE");
    let result: StoreResult<T>;
    try {
      result = operation();
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    db.exec(result.ok ? "COMMIT" : "ROLLBACK");
    return result;
  });
}

/** Runs a database operation; an unexpected SQLite error becomes a result instead of an exception. */
function guarded<T>(operation: () => StoreResult<T>): StoreResult<T> {
  try {
    return operation();
  } catch (error) {
    return fail(`the store failed: ${messageOf(error)}`);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail(error: string): { readonly ok: false; readonly error: string } {
  return { ok: false, error };
}
