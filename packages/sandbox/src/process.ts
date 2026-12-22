// Running a program (the container runtime's command line) and collecting
// what it prints. No shell is involved: arguments go to the program exactly
// as given, so nothing in them can be read as shell syntax.
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

/** How a program ended. */
export interface ProcessResult {
  /** The exit code, or null when the program was killed (for example, on timeout). */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** True when the time limit ran out and the program was killed. */
  readonly timedOut: boolean;
  /** True when the program printed more than the limit; the rest was dropped. */
  readonly truncated: boolean;
}

/** Limits for one run. */
export interface ProcessOptions {
  readonly timeoutMs: number;
  /** The most output kept, per stream. */
  readonly maxOutputBytes?: number;
  /** Text to hand the program on stdin, which is closed after it. Without it, stdin is closed at once. */
  readonly input?: string;
  /**
   * Extra environment variables for the program, added to this process's own.
   * The place for a secret a program reads from its environment: unlike its
   * arguments, another user on the machine cannot read it.
   */
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Told every line the program prints, as it prints it, without the line
   * break; the lines past `maxOutputBytes` too. A line longer than 4,000
   * characters comes in pieces.
   */
  readonly onLine?: (line: string, stream: "stdout" | "stderr") => void;
  /** Kills the program when it is aborted: its work is no longer wanted. */
  readonly signal?: AbortSignal;
  /** Whether it clears up after another program: that is done even when the work is no longer wanted. */
  readonly cleanup?: boolean;
}

/** A program run, or why it could not be started. */
export type ProcessOutcome = { readonly ok: true; readonly value: ProcessResult } | { readonly ok: false; readonly error: string };

/** Runs programs; tests pass a fake one. */
export type RunProcess = (command: string, args: readonly string[], options: ProcessOptions) => Promise<ProcessOutcome>;

/** `run`, for work that can be stopped: every program is killed, or not started at all, once `signal` is aborted, but for a cleanup. */
export function stoppable(run: RunProcess, signal: AbortSignal | undefined): RunProcess {
  if (signal === undefined) return run;
  return (command, args, options) => run(command, args, options.cleanup === true ? options : { ...options, signal });
}

/** What a program that was stopped answers. */
const STOPPED = { ok: false, error: "stopped" } as const;

/** The default output limit per stream: plenty for logs, bounded for memory. */
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;

/** The longest piece of a line `onLine` is told, so a line without end is never held in memory. */
const MAX_LINE = 4_000;

/** Cuts a stream into lines for `tell`; `end` tells what came after the last line break. */
function lineTeller(tell: (line: string) => void): { readonly push: (chunk: Buffer) => void; readonly end: () => void } {
  // A character can be cut in two between two chunks; the decoder waits for the rest.
  const decoder = new StringDecoder("utf8");
  let rest = "";
  const tellSafely = (line: string) => {
    try {
      tell(line);
    } catch {
      // Whoever listens has a problem of their own; the program runs on.
    }
  };
  return {
    push(chunk) {
      const lines = (rest + decoder.write(chunk)).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        const text = line.endsWith("\r") ? line.slice(0, -1) : line;
        for (let from = 0; from === 0 || from < text.length; from += MAX_LINE) tellSafely(text.slice(from, from + MAX_LINE));
      }
      while (rest.length > MAX_LINE) {
        tellSafely(rest.slice(0, MAX_LINE));
        rest = rest.slice(MAX_LINE);
      }
    },
    end() {
      rest += decoder.end();
      if (rest !== "") tellSafely(rest);
      rest = "";
    },
  };
}

/**
 * Runs `command` with `args`, kills it when `timeoutMs` runs out, and keeps
 * at most `maxOutputBytes` of each output stream. Never throws or rejects.
 */
export const runProcess: RunProcess = (command, args, options) =>
  new Promise((resolve) => {
    if (options.signal?.aborted === true) {
      resolve(STOPPED);
      return;
    }
    const limit = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
    // shell: false (the default) is the point: no shell parses the arguments.
    // stdin carries the input, if there is any, and is closed after it:
    // nothing else can be typed into the program.
    const child = spawn(command, [...args], {
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      shell: false,
      ...(options.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
    });
    if (options.input !== undefined && child.stdin !== null) {
      // A program that exits without reading all of its input closes the
      // pipe; that is its business, not an error here.
      child.stdin.on("error", () => {});
      child.stdin.end(options.input, "utf8");
    }

    const collected = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    const sizes = { stdout: 0, stderr: 0 };
    let truncated = false;
    const keep = (stream: "stdout" | "stderr") => (chunk: Buffer) => {
      const room = limit - sizes[stream];
      if (room <= 0) {
        truncated = true;
        return;
      }
      if (chunk.length > room) {
        truncated = true;
      }
      const part = chunk.subarray(0, room);
      collected[stream].push(part);
      sizes[stream] += part.length;
    };
    // Both are pipes, so never null; with stdio chosen at run time, the types cannot know that.
    child.stdout?.on("data", keep("stdout"));
    child.stderr?.on("data", keep("stderr"));
    const { onLine } = options;
    const tellers = onLine === undefined ? [] : (["stdout", "stderr"] as const).map((stream) => ({ stream, ...lineTeller((line) => onLine(line, stream)) }));
    for (const { stream, push } of tellers) child[stream]?.on("data", push);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, options.timeoutMs);

    const stop = () => child.kill("SIGKILL");
    options.signal?.addEventListener("abort", stop, { once: true });

    child.on("error", (error) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      resolve({ ok: false, error: `could not start ${command}: ${error.message}` });
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      for (const { end } of tellers) end();
      if (options.signal?.aborted === true) {
        resolve(STOPPED);
        return;
      }
      resolve({
        ok: true,
        value: {
          exitCode,
          stdout: Buffer.concat(collected.stdout).toString("utf8"),
          stderr: Buffer.concat(collected.stderr).toString("utf8"),
          timedOut,
          truncated,
        },
      });
    });
  });
