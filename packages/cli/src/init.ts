// `greenwright init`: create this machine's own GitHub App, save its private
// key, and write a first host config. Runs once per machine.
import { lstat } from "node:fs/promises";
import {
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_PRIVATE_KEY_PATH,
  privateKeyPathFrom,
  renderHostConfig,
  resolveHomePath,
  writeNewHostConfig,
  writeNewPrivateKey,
} from "@greenwright/config";
import {
  appName,
  buildManifest,
  createState,
  exchangeCode,
  registrationPage,
  registrationUrl,
  startCallbackServer,
} from "@greenwright/github";
import type { InitOptions } from "./args.js";

/** Everything `greenwright init` needs from the outside world. Tests replace each part. */
export interface InitDeps {
  /** The home directory "~" stands for. */
  readonly home: string;
  /** The environment variables (for GREENWRIGHT_PRIVATE_KEY_PATH). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The HTTP client for GitHub's API. */
  readonly fetch: typeof fetch;
  /** Prints one line for the user. */
  readonly print: (line: string) => void;
  /**
   * Called with the local address once the server runs. For real, the user
   * opens it; in tests, this function plays the browser and GitHub.
   */
  readonly browser: (url: string) => void | Promise<void>;
}

/**
 * Runs `greenwright init` and returns the process exit code (0 means success).
 *
 * Stub: fails straight away.
 */
export async function runInit(_options: InitOptions, deps: InitDeps): Promise<number> {
  deps.print("not implemented yet");
  return 1;
}