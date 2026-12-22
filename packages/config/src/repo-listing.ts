// Listing a repository in the host config: the host's half of the double
// opt-in (Section 9.2). A repository is served only when the host lists it
// AND the repository has its own .greenwright/config.yml.
import { isMap, parseDocument } from "yaml";
import { PROVIDERS, hostLimitsFor, isRepoName, parseHostConfig } from "./host-config.js";
import type { ConfigResult } from "./result.js";

/** A model provider the host allows for a repository. */
export type Provider = (typeof PROVIDERS)[number];

/**
 * The host config `text` with `repo` added under `repos:`, keeping every
 * comment; `added` is false when the repository was listed already (in any
 * case: GitHub ignores case in names). Never throws.
 */
export function listRepoInHostConfig(
  text: string,
  repo: string,
  providers: readonly Provider[],
): ConfigResult<{ readonly text: string; readonly added: boolean }> {
  // Only a config that is valid now is edited, with every rule from Step 7.
  const current = parseHostConfig(text);
  if (!current.ok) {
    return current;
  }
  if (hostLimitsFor(current.value, repo) !== undefined) {
    return { ok: true, value: { text, added: false } };
  }

  // The yaml library's document model keeps comments and layout; only the
  // new entry is added. `repos: {}` is written in "flow" style ({ }), which
  // is switched to the ordinary block style so the new entry reads well.
  const document = parseDocument(text);
  const repos = document.get("repos", true);
  if (isMap(repos)) {
    repos.flow = false;
  } else {
    // A bare "repos:" (null) becomes the map the entry goes into.
    document.set("repos", document.createNode({}));
  }
  document.setIn(["repos", repo], document.createNode({ allowed_providers: [...providers] }));
  const edited = document.toString();

  // And only a config Greenwright accepts is ever returned.
  const checked = parseHostConfig(edited);
  return checked.ok ? { ok: true, value: { text: edited, added: true } } : checked;
}

/**
 * The host config `text` with `repo` taken out of `repos:`, keeping every
 * comment and every other repository; `removed` is false when it was not
 * listed (in any case). The host's half of the opt-in is withdrawn: watch
 * refuses the repository from then on, whatever it holds. Never throws.
 */
export function unlistRepoInHostConfig(text: string, repo: string): ConfigResult<{ readonly text: string; readonly removed: boolean }> {
  const current = parseHostConfig(text);
  if (!current.ok) {
    return current;
  }
  if (!isRepoName(repo)) {
    return { ok: false, errors: [{ path: "", message: `"${repo}" is not owner/name` }] };
  }
  // The key as the file spells it: listed as "Acme/Shop", asked for as "acme/shop".
  const key = Object.keys(current.value.repos).find((listed) => listed.toLowerCase() === repo.toLowerCase());
  if (key === undefined) {
    return { ok: true, value: { text, removed: false } };
  }

  const document = parseDocument(text);
  document.deleteIn(["repos", key]);
  const repos = document.get("repos", true);
  if (isMap(repos) && repos.items.length === 0) {
    // An empty block map would read as nothing at all ("repos:", null): an
    // empty map is written as {}, as init writes it.
    repos.flow = true;
  }
  const edited = document.toString();

  // And only a config Greenwright accepts is ever returned.
  const checked = parseHostConfig(edited);
  return checked.ok ? { ok: true, value: { text: edited, removed: true } } : checked;
}
