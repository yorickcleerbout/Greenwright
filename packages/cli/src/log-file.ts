// `greenwright watch --log <file>`: every line watch prints, appended to a
// file with the time it was printed. A service has no terminal, and on
// Windows the Task Scheduler keeps no output at all, so the file is where
// what happened can be read afterwards.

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

/**
 * Opens the log at `path` for appending, creating it (and its folder) for
 * its owner only. Never throws.
 *
 * Stub: refuses every file.
 */
export async function openLogFile(path: string, options: LogOptions): Promise<LogResult> {
  void path;
  void options;
  return { ok: false, error: "" };
}
