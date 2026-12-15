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


/** Runs `greenwright init` and returns the process exit code (0 means success). */
export async function runInit(options: InitOptions, deps: InitDeps): Promise<number> {
  const { print } = deps;
  const keyPath = privateKeyPathFrom(deps.env, DEFAULT_PRIVATE_KEY_PATH);
  
  // Refuse before anything is created on GitHub: an App whose key cannot be
  // saved is useless, and GitHub never shows a private key a second time.
  for (const configured of [DEFAULT_HOST_CONFIG_PATH, keyPath]) {
    const path = resolveHomePath(configured, deps.home);
    if (path === undefined) {
      print(`✗ "${configured}" must be an absolute path or start with ~/`);
      return 1;
    }
    if (await exists(path)) {
      print(`✗ ${path} already exists: greenwright init has already run on this machine.`);
      print("  Move that file away first if you really want to create a new App.");
      return 1;
    }
  }

  const state = createState();
  const address = registrationUrl(options.owner, state);
  if (!address.ok) {
    print(`✗ ${address.error}`);
    return 1;
  }
  const action = address.value;

  // The browser half: a local page with one button, and GitHub's callback.
  const server = await startCallbackServer({
    state,
    page: (port) => registrationPage(buildManifest(appName(options.login), port), action),
  });
  const local = `http://127.0.0.1:${server.port}/`;
  print(`Open ${local} in your browser and follow the steps on GitHub.`);
  print("Waiting for GitHub (at most one hour; press Ctrl+C to stop)...");
  await deps.browser(local);

  const code = await server.code;
  if (!code.ok) {
    print(`✗ ${code.error}`);
    return 1;
  }

  // The exchange: GitHub hands over the new App and its private key, once.
  const created = await exchangeCode(code.value, deps.fetch);
  if (!created.ok) {
    print(`✗ ${created.error}`);
    return 1;
  }
  const app = created.value;

  const key = await writeNewPrivateKey(keyPath, app.pem, { home: deps.home });
  if (!key.ok) {
    // The App exists, but without its key nobody can use it: say how to clean up.
    print(`✗ GitHub created ${app.name}, but its private key could not be saved: ${key.errors[0]?.message ?? ""}`);
    print("  Delete that App on GitHub (its settings page, under Advanced) and run greenwright init again.");
    return 1;
  }

  const config = await writeNewHostConfig(
    DEFAULT_HOST_CONFIG_PATH,
    renderHostConfig({ appId: app.id, clientId: app.client_id, privateKeyPath: keyPath }),
    { home: deps.home },
  );
  if (!config.ok) {
    print(`✗ ${app.name} and its key are ready, but the host config could not be written: ${config.errors[0]?.message ?? ""}`);
    return 1;
  }

  print(`✓ Created ${app.name} (App ID ${app.id})`);
  print(`✓ Saved its private key to ${key.value}`);
  print(`✓ Wrote the host config to ${config.value}`);
  print("");
  print(`Next: install the App on the repositories Greenwright may work on: ${app.html_url}/installations/new`);
  return 0;
}

/**
 * Whether anything (a file, a directory, a symbolic link) is at `path`. Only
 * a friendly early warning: the files are created with "wx", which refuses to
 * replace anything, so a file appearing after this check is still safe.
 */
async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}