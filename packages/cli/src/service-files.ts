// What `greenwright service install` writes and runs on each system
// (ADR-0023): a systemd user unit, a launch agent, or a scheduled task, that
// runs `greenwright start` as the current user.

/** What the service is made of on this machine. */
export interface ServiceInputs {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  /** The Node.js that runs Greenwright now, as an absolute path. */
  readonly node: string;
  /** The installed bin/greenwright.mjs, as an absolute path with no links in it. */
  readonly script: string;
  /** Podman, as an absolute path, if it is on the PATH. */
  readonly podman: string | undefined;
  /** The log, as an absolute path. */
  readonly log: string;
  /** What start is given besides --log: its label and interval, if not the defaults. */
  readonly startArgs: readonly string[];
  /** The account it runs as: its name (DOMAIN\name on Windows) and, elsewhere, its id. */
  readonly user: string;
  readonly uid: number;
}

/** A program to run, with its arguments, never through a shell. */
export interface ServiceStep {
  readonly command: string;
  readonly args: readonly string[];
  /** Extra environment variables: how data reaches a script, never in its text. */
  readonly env?: Readonly<Record<string, string>>;
  /** Whether a failure is expected and harmless (unloading what may not be loaded). */
  readonly mayFail?: boolean;
}

/** The service: its file, if it has one, and the steps to install, uninstall and ask for its status. */
export interface ServiceDefinition {
  readonly file: { readonly path: string; readonly content: string } | undefined;
  readonly install: readonly ServiceStep[];
  readonly uninstall: readonly ServiceStep[];
  /** Run after the file is removed. */
  readonly afterUninstall: readonly ServiceStep[];
  readonly status: ServiceStep;
  /** What the person should know, or do once, after installing. */
  readonly notes: readonly string[];
}

/** The service for `inputs`, or why there cannot be one. Never throws. */
export function serviceDefinition(
  inputs: ServiceInputs,
): { readonly ok: true; readonly value: ServiceDefinition } | { readonly ok: false; readonly error: string } {
  return { ok: false, error: inputs.platform };
}
