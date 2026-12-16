// `greenwright watch --log <file>`: every line watch prints, appended to a
// file with the time it was printed. A service has no terminal, and on
// Windows the Task Scheduler keeps no output at all, so the file is where
// what happened can be read afterwards.
import { chmodSync, closeSync, fstatSync, openSync, renameSync, writeSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { resolveHomePath } from "@greenwright/config";
import { makePrivate } from "@greenwright/platform";

/** An open log. */
export interface LogFile {
  /** Appends `line` (each of its lines) with the time; a failed write is dropped, never thrown. */
  write(line: string): void;
  close(): void;
}

/** Where the log is, and how it is kept. */
export interface LogOptions {
  /** The home folder, for a path starting with `~/`. */
  readonly home: string;
  /** The clock; tests pass a fake one. */
  readonly now?: () => Date;
  /** The size at which the log is set aside as `<file>.1` when opened. */
  readonly maxBytes?: number;
}

/** The log, or why it cannot be opened. */
export type LogResult = { readonly ok: true; readonly value: LogFile } | { readonly ok: false; readonly error: string };

/** 10 MB: weeks of polling, and small enough to open in any editor. */
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Opens the log at `path` for appending, creating it (and its folder) for
 * its owner only: the log names repositories, issues and people. A log of
 * `maxBytes` or more is set aside as `<file>.1` first, replacing an older
 * one, so at most two files are ever kept. Never throws.
 */
export async function openLogFile(path: string, options: LogOptions): Promise<LogResult> {
  const now = options.now ?? (() => new Date());
  const file = resolveHomePath(path, options.home) ?? path;
  let descriptor: number;
  try {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    // Opened first, and everything decided on what was opened, never on a
    // look at the path beforehand that could be out of date by the open: a
    // new file is one this call created ("wx"), and an existing one is
    // measured through its own descriptor.
    const limit = options.maxBytes ?? DEFAULT_MAX_BYTES;
    let isNew = true;
    descriptor = openNew(file);
    if (descriptor < 0) {
      descriptor = openSync(file, "a", 0o600);
      isNew = false;
      if (fstatSync(descriptor).size >= limit) {
        // Full: set aside as <file>.1, replacing an older one, and start anew.
        closeSync(descriptor);
        renameSync(file, `${file}.1`);
        descriptor = openSync(file, "wx", 0o600);
        isNew = true;
      }
    }
    if (process.platform === "win32") {
      // On Windows the mode means nothing: a new file gets a private access
      // control list before anything is written to it (ADR-0015).
      if (isNew) {
        const privacy = await makePrivate(file, "file");
        if (!privacy.ok) {
          closeSync(descriptor);
          return { ok: false, error: `cannot make the log at ${file} private: ${privacy.message}` };
        }
      }
    } else {
      // An existing log someone loosened is made private again; ours to change.
      chmodSync(file, 0o600);
    }
  } catch (error) {
    return { ok: false, error: `cannot open the log at ${file}: ${error instanceof Error ? error.message : String(error)}` };
  }

  let open = true;
  return {
    ok: true,
    value: {
      write(line) {
        if (!open) return;
        const time = now().toISOString();
        const text = line
          .split("\n")
          .map((part) => `${time} ${part}\n`)
          .join("");
        try {
          // Synchronous: a line is in the file before watch goes on, even if
          // the service is stopped a moment later.
          writeSync(descriptor, text);
        } catch {
          // A full disk must not stop watch: the terminal still has the line.
        }
      },
      close() {
        if (!open) return;
        open = false;
        closeSync(descriptor);
      },
    },
  };
}

/** A descriptor of `file`, created for its owner only; -1 when it exists already. */
function openNew(file: string): number {
  try {
    return openSync(file, "wx", 0o600);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      return -1;
    }
    throw error;
  }
}
