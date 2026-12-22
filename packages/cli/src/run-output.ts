// What every run said while it worked (ADR-0024), kept for the dashboard: in
// memory for the page that follows along, and in a file per issue, so it can
// still be read after a restart. Both have a limit: the last lines of each
// stage, of the issues that said something last. The files are for their
// owner only: they hold a repository's paths and what its tests print.
import { appendFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { OUTPUT_KINDS, OUTPUT_STAGES, type KeptOutputLine, type OutputLine, type OutputPart, type OutputStage } from "@greenwright/core";
import { makePrivate, readRegularFile } from "@greenwright/platform";

/** The output of every issue. */
export interface RunOutput {
  /** Keeps a line; it is in the file a moment later. Never throws. */
  add(repo: string, number: number, stage: OutputStage, line: OutputLine): void;
  /** The lines after the one at `after`; 0 for all that are kept. */
  read(repo: string, number: number, after: number): OutputPart;
  /** The last line an issue said, if it said any. */
  latest(repo: string, number: number): string | undefined;
  /** Writes what is not in the files yet. */
  close(): void;
}

export interface RunOutputOptions {
  /** The home folder: the files are in ~/.greenwright/output. */
  readonly home: string;
  /** The clock; tests pass a fake one. */
  readonly now?: () => number;
  /** The most lines kept of each stage of an issue. */
  readonly maxLines?: number;
  /** The most issues whose output is kept. */
  readonly maxIssues?: number;
}

/** As many as a long build says in an hour or so; a line has at most 300 characters. */
const DEFAULT_MAX_LINES = 500;
/** As many as the dashboard lists of the runs that are over. */
const DEFAULT_MAX_ISSUES = 50;
/** A file larger than any this writes: not one of ours, whatever its name says. */
const MAX_FILE_BYTES = 16 * 1024 * 1024;
/** How long lines wait for others, to be written together. */
const WRITE_AFTER_MS = 500;
/** owner_name_number: an owner's name has no underscore, so no two issues share a file. */
const FILE_NAME = /^[a-z0-9-]+_[a-z0-9._-]+_[1-9][0-9]*\.jsonl$/;

/** The output of one issue. */
interface Kept {
  lines: KeptOutputLine[];
  /** The place of the last line ever added. */
  last: number;
  /** How many of the last lines are not in the file yet. */
  unwritten: number;
  /** How many lines the file has. */
  written: number;
  /** Whether the file must be written anew: it holds something it should not. */
  stale: boolean;
}

/** Opens the output kept in `options.home`. Never throws. */
export async function openRunOutput(
  options: RunOutputOptions,
): Promise<{ readonly ok: true; readonly value: RunOutput } | { readonly ok: false; readonly error: string }> {
  const { home, now = Date.now, maxLines = DEFAULT_MAX_LINES, maxIssues = DEFAULT_MAX_ISSUES } = options;
  const folder = join(home, ".greenwright", "output");
  /** By file name; the issue that said something last is last. */
  const issues = new Map<string, Kept>();
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    // The files in it get its access control list on Windows, and their own mode elsewhere.
    const privacy = await makePrivate(folder, "directory");
    if (!privacy.ok) throw new Error(privacy.message);
    const names = (await readdir(folder)).filter((name) => FILE_NAME.test(name));
    const files = await Promise.all(names.map(async (name) => ({ name, changedAtMs: (await stat(join(folder, name))).mtimeMs })));
    const loaded: { readonly name: string; readonly kept: Kept }[] = [];
    for (const { name } of files.sort((a, b) => a.changedAtMs - b.changedAtMs)) {
      const read = await readRegularFile(join(folder, name), MAX_FILE_BYTES);
      loaded.push({ name, kept: parse(read.kind === "read" ? read.text : "") });
    }
    // Two files can have the same time; their last lines rarely do.
    loaded.sort((a, b) => (a.kept.lines.at(-1)?.atMs ?? 0) - (b.kept.lines.at(-1)?.atMs ?? 0));
    for (const { name, kept } of loaded) issues.set(name, kept);
  } catch (error) {
    return { ok: false, error: `cannot keep the output of the runs in ${folder}: ${error instanceof Error ? error.message : String(error)}` };
  }
  forgetOldest();

  let timer: NodeJS.Timeout | undefined;
  return {
    ok: true,
    value: {
      add(repo, number, stage, { kind, text }) {
        const name = nameOf(repo, number);
        const kept = issues.get(name) ?? { lines: [], last: 0, unwritten: 0, written: 0, stale: true };
        // Taken out and put back: now it is the one that said something last.
        issues.delete(name);
        issues.set(name, kept);
        forgetOldest();
        kept.last += 1;
        kept.unwritten += 1;
        kept.lines.push({ seq: kept.last, atMs: now(), stage, kind, text });
        // Not at every line: that would look at all of them each time.
        if (kept.lines.length > 2 * maxLines * OUTPUT_STAGES.length) kept.lines = lastOfEach(kept.lines, maxLines);
        timer ??= setTimeout(write, WRITE_AFTER_MS).unref();
      },
      read(repo, number, after) {
        const kept = issues.get(nameOf(repo, number));
        if (kept === undefined) return { lines: [], last: 0 };
        return { lines: lastOfEach(kept.lines, maxLines).filter(({ seq }) => seq > after), last: kept.last };
      },
      latest: (repo, number) => issues.get(nameOf(repo, number))?.lines.at(-1)?.text,
      close: write,
    },
  };

  /** Drops the issues that said nothing for the longest time, and their files. */
  function forgetOldest(): void {
    for (const name of [...issues.keys()].slice(0, Math.max(0, issues.size - maxIssues))) {
      issues.delete(name);
      try {
        rmSync(join(folder, name), { force: true });
      } catch {
        // In use by another program: it goes the next time this starts.
      }
    }
  }

  /** Writes what is new to the files; a file that grew too long, or holds something else, is written anew. */
  function write(): void {
    clearTimeout(timer);
    timer = undefined;
    for (const [name, kept] of issues) {
      if (kept.unwritten === 0) continue;
      const path = join(folder, name);
      const shown = lastOfEach(kept.lines, maxLines);
      try {
        if (kept.stale || kept.unwritten > maxLines || kept.written + kept.unwritten > 2 * shown.length) {
          // Beside it first, so a crash halfway leaves the old one whole.
          writeFileSync(`${path}.new`, textOf(shown), { mode: 0o600 });
          renameSync(`${path}.new`, path);
          kept.written = shown.length;
        } else {
          appendFileSync(path, textOf(kept.lines.slice(-kept.unwritten)), { mode: 0o600 });
          kept.written += kept.unwritten;
        }
        kept.lines = shown;
        kept.stale = false;
        kept.unwritten = 0;
      } catch {
        // A full disk must not stop a run. The page still has the lines, and the next write tries again.
        kept.stale = true;
      }
    }
  }
}

const nameOf = (repo: string, number: number): string => `${repo.replace("/", "_").toLowerCase()}_${number}.jsonl`;
const textOf = (lines: readonly KeptOutputLine[]): string => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

/** The last `max` lines of each stage, in the order they came. */
function lastOfEach(lines: readonly KeptOutputLine[], max: number): KeptOutputLine[] {
  const seen = new Map<OutputStage, number>();
  return lines
    .toReversed()
    .filter(({ stage }) => {
      const count = (seen.get(stage) ?? 0) + 1;
      seen.set(stage, count);
      return count <= max;
    })
    .reverse();
}

/** Reads a file, line by line; a line that is not whole, or not as this writes them, is left out. */
function parse(text: string): Kept {
  const lines: KeptOutputLine[] = [];
  const given = text.split("\n");
  for (const one of given) {
    const line = parseLine(one);
    if (line !== undefined && line.seq > (lines.at(-1)?.seq ?? 0)) lines.push(line);
  }
  // Every line ends in a line break, so one empty piece is left at the end.
  return { lines, last: lines.at(-1)?.seq ?? 0, unwritten: 0, written: lines.length, stale: lines.length !== given.length - 1 };
}

function parseLine(text: string): KeptOutputLine | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { seq, atMs, stage, kind, text: said } = value as Record<string, unknown>;
  const knownStage = OUTPUT_STAGES.find((known) => known === stage);
  const knownKind = OUTPUT_KINDS.find((known) => known === kind);
  if (!Number.isSafeInteger(seq) || !Number.isSafeInteger(atMs) || knownStage === undefined || knownKind === undefined || typeof said !== "string") {
    return undefined;
  }
  return { seq: seq as number, atMs: atMs as number, stage: knownStage, kind: knownKind, text: said };
}
