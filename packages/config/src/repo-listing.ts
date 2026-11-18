// Listing a repository in the host config: the host's half of the double
// opt-in (Section 9.2). A repository is served only when the host lists it
// AND the repository has its own .greenwright/config.yml.
import { parseDocument } from "yaml";
import { PROVIDERS, hostLimitsFor, parseHostConfig } from "./host-config.js";
import type { ConfigResult } from "./result.js";

/** A model provider the host allows for a repository. */
export type Provider = (typeof PROVIDERS)[number];

/**
 * The host config `text` with `repo` added under `repos:`, keeping every
 * comment; `added` is false when the repository was listed already.
 *
 * Stub: refuses.
 */
export function listRepoInHostConfig(
  _text: string,
  _repo: string,
  _providers: readonly Provider[],
): ConfigResult<{ readonly text: string; readonly added: boolean }> {
  return { ok: false, errors: [{ path: "", message: "not implemented yet" }] };
}