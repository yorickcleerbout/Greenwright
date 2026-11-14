// The parts of the host config that touch files and the environment: writing
// the first config during `greenwright init`, and finding the private key.
import { homedir } from "node:os";
import { createNewFile, resolveHomePath } from "./files.js";
import { parseHostConfig } from "./host-config.js";
import type { ConfigResult } from "./result.js";

/** Where `greenwright init` puts the host config, and the key unless told otherwise. */
export const DEFAULT_HOST_CONFIG_PATH = "~/.greenwright/config.yml";
export const DEFAULT_PRIVATE_KEY_PATH = "~/.greenwright/app.pem";

/**
 * The text of a first host config, with Greenwright's starting values.
 *
 * Stub: an empty file.
 */
export function renderHostConfig(_settings: { readonly appId: number; readonly privateKeyPath: string }): string {
  return "";
}