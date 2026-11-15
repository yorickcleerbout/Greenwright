# 0012. Node's built-in SQLite for the store

- Status: Accepted
- Date: 2026-11-14

## Context

The architecture planned the local store as SQLite through Drizzle ORM. The usual way to use SQLite from Node is a native add-on (such as better-sqlite3), which is compiled for each platform and Node version, and installs through an install script. Greenwright's pnpm setup deliberately refuses dependency install scripts, and every native add-on is a large piece of third-party code in a security-sensitive process. Node now ships SQLite itself, as `node:sqlite`.

## Decision

- The store uses **`node:sqlite`** (`DatabaseSync`) directly, with no ORM and no native add-on.
- The schema is a single `STRICT` table, so SQLite enforces column types. Its version lives in SQLite's `user_version`; a store with a different version is refused with a clear message, never silently migrated by an older Greenwright.
- Databases are opened with the `defensive` flag, so SQL cannot deliberately corrupt the file.
- The database file is created with mode `0600` before SQLite opens it: it names the repositories Greenwright serves.
- Issue states are stored as JSON text and checked against a zod schema (`IssueStateSchema`) whenever they are read. A damaged row is reported, never thrown; the message says the store can be deleted and rebuilt from GitHub (ADR-0007).
- State changes go through the state machine inside `BEGIN IMMEDIATE` transactions, so reading the current state and saving the next one is atomic.
- The store lives in `@greenwright/core` next to the state machine, instead of a separate `store` package.

## Consequences

- Positive: no native code to compile, no install script, no ORM dependency; works wherever Node runs.
- Positive: queries are synchronous, which keeps the store's code simple and its transactions easy to reason about.
- Negative: in Node 24, `node:sqlite` is still marked experimental and prints an `ExperimentalWarning` the first time it is loaded. Greenwright uses only its core API (open, prepare, run, get, exec), which has been stable across releases; the risk is accepted and revisited when the Node baseline moves.
- Negative: migrations are hand-written SQL. With one table this is simpler than an ORM; it is revisited if the schema grows.
- Negative: a JSON column is not queryable by state without extra SQL; listing issues by state will use SQLite's JSON functions or a dedicated column when it is needed.

## Alternatives considered

- **Drizzle ORM with better-sqlite3** (previous plan): typed queries and migrations, at the cost of a native add-on with an install script and two more dependencies.
- **Drizzle on top of node:sqlite**: avoids the native add-on, but adds an ORM layer that a one-table schema does not need.
- **A JSON file per issue**: no SQL at all, but no transactions and no protection against two writers.
