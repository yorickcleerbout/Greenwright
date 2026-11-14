// `greenwright check`: is this machine set up correctly? Reads the host config
// and the private key with all their checks, then asks GitHub "which App am I?".
import { DEFAULT_HOST_CONFIG_PATH, privateKeyPathFrom, readHostConfig, readPrivateKey } from "@greenwright/config";
import { createAppJwt, getApp } from "@greenwright/github";
import type { InitDeps } from "./init.js";
import type { CheckOptions } from "./args.js";

/** What `greenwright check` needs from the outside world: no browser. */
export type CheckDeps = Pick<InitDeps, "home" | "env" | "fetch" | "print">;

/** Runs `greenwright check` and returns the process exit code (0 means all good). */
export async function runCheck(deps: CheckDeps, _options: CheckOptions = {}): Promise<number> {
  const { print } = deps;

  const config = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
  if (!config.ok) {
    for (const error of config.errors) {
      print(`✗ Host config${error.path === "" ? "" : ` (${error.path})`}: ${error.message}`);
    }
    return 1;
  }
  print("✓ Host config is valid");

  const keyPath = privateKeyPathFrom(deps.env, config.value.github.private_key_path);
  const key = await readPrivateKey(keyPath, { home: deps.home });
  if (!key.ok) {
    for (const error of key.errors) {
      print(`✗ Private key: ${error.message}`);
    }
    return 1;
  }
  print(`✓ Private key ${keyPath} is readable by its owner only`);

  const jwt = createAppJwt(config.value.github.app_id, key.value);
  if (!jwt.ok) {
    print(`✗ Private key: ${jwt.error}`);
    return 1;
  }

  // The JWT is used for this one request and then forgotten: never printed, never stored.
  const app = await getApp(jwt.value, deps.fetch);
  if (!app.ok) {
    print(`✗ ${app.error}`);
    return 1;
  }

  print(`✓ GitHub recognises ${app.value.name} (App ID ${app.value.id})`);
  if (app.value.installations_count !== undefined) {
    print(`  Installed on ${app.value.installations_count} account(s); install it from ${app.value.html_url}/installations/new`);
  }
  return 0;
}