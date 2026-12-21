// `greenwright repo add <owner/name>`: gets a repository ready for Greenwright.
// If it has a .greenwright/config.yml, the file is checked; if not, the safe
// default is proposed as a pull request for a maintainer to review and merge.
// Either way, the repository is listed in the host config: the host's half of
// the double opt-in (Section 9.2).
import {
  appIssuer,
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_REPO_CONFIG,
  addRepoToHostConfig,
  parseRepoConfig,
  privateKeyPathFrom,
  readHostConfig,
  readPrivateKey,
} from "@greenwright/config";
import { createAppMinter, createLabels, createTokenStore, getDefaultBranch, proposeFile, readRepoFile, type RepoRef } from "@greenwright/github";
import type { CheckDeps } from "./check.js";
import { GREENWRIGHT_LABELS } from "./state-labels.js";

/** Where a repository keeps its Greenwright settings (Section 9.2). */
const CONFIG_PATH = ".greenwright/config.yml";

/** The branch the proposal is made on (ADR-0010 naming). */
const ONBOARDING_BRANCH = "greenwright/onboarding";

/**
 * The model providers a newly listed repository may use. Greenwright starts
 * with one; more can be allowed per repository by editing the host config.
 */
const FIRST_PROVIDERS = ["anthropic"] as const;

/** The description of the onboarding pull request. */
const PULL_BODY = [
  "This pull request adds `.greenwright/config.yml`, the settings Greenwright uses in this repository.",
  "",
  "The proposed settings are the strictest sensible ones: every spec waits for a maintainer's approval,",
  "test-driven development is enforced, and Greenwright may never change `.greenwright/` or `.github/`.",
  "Settings in this file can only make Greenwright stricter than the limits on the machine that runs it.",
  "",
  "Nothing happens until this is merged. Review it like any other change.",
].join("\n");

/** Runs `greenwright repo add` for `repo`; returns the exit code. */
export async function runRepoAdd(deps: CheckDeps, repo: RepoRef): Promise<number> {
  const { print } = deps;
  const fullName = `${repo.owner}/${repo.name}`;

  const config = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
  if (!config.ok) {
    for (const error of config.errors) {
      print(`✗ Host config${error.path === "" ? "" : ` (${error.path})`}: ${error.message}`);
    }
    return 1;
  }
  const key = await readPrivateKey(privateKeyPathFrom(deps.env, config.value.github.private_key_path), { home: deps.home });
  if (!key.ok) {
    for (const error of key.errors) {
      print(`✗ Private key: ${error.message}`);
    }
    return 1;
  }
  const tokens = createTokenStore(createAppMinter({ appId: appIssuer(config.value.github), privateKey: key.value }, deps.fetch));

  // Look first, with a token that can only read files.
  const reader = await tokens.get(repo, { contents: "read" });
  if (!reader.ok) {
    print(`✗ ${reader.error}`);
    return 1;
  }
  print(`✓ The App is installed on ${fullName}`);
  const base = await getDefaultBranch(reader.value.token, repo, deps.fetch);
  if (!base.ok) {
    print(`✗ ${base.error}`);
    return 1;
  }
  const existing = await readRepoFile(reader.value.token, repo, CONFIG_PATH, base.value, deps.fetch);
  if (!existing.ok) {
    print(`✗ ${existing.error}`);
    return 1;
  }

  if (existing.value !== undefined) {
    const parsed = parseRepoConfig(existing.value);
    if (!parsed.ok) {
      print(`✗ ${CONFIG_PATH} on ${base.value} is not valid:`);
      for (const error of parsed.errors) {
        print(`  ${error.path === "" ? "" : `${error.path}: `}${error.message}`);
      }
      return 1;
    }
    print(`✓ ${CONFIG_PATH} on ${base.value} is valid`);
    return listOnThisHost();
  }

  // Nothing there: propose the default, with a token that may write files and
  // open pull requests, asked for only now that it is needed.
  const writer = await tokens.get(repo, { contents: "write", pull_requests: "write" });
  if (!writer.ok) {
    print(`✗ ${writer.error}`);
    return 1;
  }
  const proposed = await proposeFile(
    writer.value.token,
    repo,
    {
      path: CONFIG_PATH,
      content: DEFAULT_REPO_CONFIG,
      branch: ONBOARDING_BRANCH,
      base: base.value,
      commitMessage: "Add Greenwright configuration",
      title: "Set up Greenwright",
      body: PULL_BODY,
    },
    deps.fetch,
  );
  if (!proposed.ok) {
    print(`✗ ${proposed.error}`);
    return 1;
  }
  print(
    proposed.value.created
      ? `✓ Proposed ${CONFIG_PATH} in pull request #${proposed.value.number}: ${proposed.value.url}`
      : `✓ ${CONFIG_PATH} is already proposed in pull request #${proposed.value.number}: ${proposed.value.url}`,
  );
  print(`  Review and merge it, then run greenwright repo add ${fullName} again to check it.`);
  return listOnThisHost();

  /**
   * Creates the state labels (ADR-0023), with a token that may only write
   * issues. A refusal does not stop the opt-in: start and watch create
   * them too, at the repository's first status update.
   */
  async function createOurLabels(): Promise<void> {
    const token = await tokens.get(repo, { issues: "write" });
    const created = token.ok ? await createLabels(token.value.token, repo, GREENWRIGHT_LABELS, deps.fetch) : token;
    if (!created.ok) {
      print(`! Could not create Greenwright's labels in ${fullName}: ${created.error}; start and watch try again at the first status update`);
      return;
    }
    print(
      created.value.created.length > 0
        ? `✓ Created ${created.value.created.length} of Greenwright's labels in ${fullName}`
        : `✓ Greenwright's labels are in ${fullName}`,
    );
  }

  /**
   * Creates Greenwright's labels in the repository, then lists it in the
   * host config, unless it is listed already; returns the exit code.
   */
  async function listOnThisHost(): Promise<number> {
    await createOurLabels();
    const listed = await addRepoToHostConfig(DEFAULT_HOST_CONFIG_PATH, fullName, FIRST_PROVIDERS, { home: deps.home });
    if (!listed.ok) {
      for (const error of listed.errors) {
        print(`✗ Host config: ${error.message}`);
      }
      return 1;
    }
    print(
      listed.value.added
        ? `✓ Listed ${fullName} in ${DEFAULT_HOST_CONFIG_PATH} (allowed providers: ${FIRST_PROVIDERS.join(", ")})`
        : `✓ ${fullName} is listed in ${DEFAULT_HOST_CONFIG_PATH}`,
    );
    return 0;
  }
}
