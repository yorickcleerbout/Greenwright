// `greenwright service install | uninstall | status` (ADR-0023): sets up the
// system's service manager to run `greenwright start` as the current user.
import type { RunProcess } from "@greenwright/sandbox";

/** What the service commands need from the outside world. */
export interface ServiceDeps {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly print: (line: string) => void;
  /** The Node.js running this, as an absolute path (process.execPath). */
  readonly node: string;
  /** The script running this, as Node was given it (process.argv[1]). */
  readonly script: string | undefined;
  /** The account running this: its name (DOMAIN\name on Windows) and, elsewhere, its id. */
  readonly user: { readonly name: string; readonly uid: number };
  /** Whether this runs as root. */
  readonly isRoot: boolean;
  /** A program's absolute path, found on the PATH, or undefined. */
  readonly findProgram: (name: string) => Promise<string | undefined>;
  readonly run: RunProcess;
}

/** What to do: install (or write anew), uninstall, or say whether it runs. */
export interface ServiceCommand {
  readonly action: "install" | "uninstall" | "status";
  /** Show what would be written and run, and do nothing. */
  readonly dryRun: boolean;
  /** What start is given besides --log: its label and interval, if not the defaults. */
  readonly startArgs: readonly string[];
}

/** Runs `greenwright service <action>`; returns the exit code. */
export async function runService(deps: ServiceDeps, command: ServiceCommand): Promise<number> {
  return 1;
}
