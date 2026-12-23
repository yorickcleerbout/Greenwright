// `greenwright check`: is this machine set up correctly? Reads the host config
// and the private key with all their checks, then asks GitHub "which App am I?".
import { DEFAULT_HOST_CONFIG_PATH, appIssuer, privateKeyPathFrom, readHostConfig, readPrivateKey } from "@greenwright/config";
import { callGitHub, createAppJwt, createInstallationToken, getApp, getRepoInstallation, readBranchRules, type BranchRules } from "@greenwright/github";
import type { InitDeps } from "./init.js";
import type { CheckOptions } from "./args.js";

/** What `greenwright check` needs from the outside world: no browser. */
export type CheckDeps = Pick<InitDeps, "home" | "env" | "fetch" | "print">;

/** Runs `greenwright check` and returns the process exit code (0 means all good). */
export async function runCheck(deps: CheckDeps, options: CheckOptions = {}): Promise<number> {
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

  const jwt = createAppJwt(appIssuer(config.value.github), key.value);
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

  const { repo } = options;
  if (repo === undefined) {
    return 0;
  }
  const fullName = `${repo.owner}/${repo.name}`;

  const installation = await getRepoInstallation(jwt.value, repo, deps.fetch);
  if (!installation.ok) {
    print(`✗ ${installation.error}; install it from ${app.value.html_url}/installations/new`);
    return 1;
  }
  print(`✓ The App is installed on ${fullName} (installation ${installation.value.id})`);

  // The narrowest token there is: one repository, and only metadata: read.
  const token = await createInstallationToken(jwt.value, installation.value, repo, { metadata: "read" }, deps.fetch);
  if (!token.ok) {
    print(`✗ ${token.error}`);
    return 1;
  }

  // Use it once, to read the repository's basic details, then forget it.
  const read = await callGitHub(deps.fetch, { method: "GET", path: `/repos/${repo.owner}/${repo.name}`, token: token.value.token });
  if (!read.ok || read.value.status !== 200) {
    print(`✗ The token for ${fullName} did not work: ${read.ok ? `HTTP ${read.value.status}` : read.error}`);
    return 1;
  }
  print(
    `✓ A token limited to ${fullName} with metadata: read works ` + `(valid until ${new Date(token.value.expiresAtMs).toISOString()}; kept in memory only)`,
  );

  // Greenwright's checks only stop a merge when the default branch requires
  // them (ADR-0004). Advice, not a failure: the repository is the
  // maintainer's to protect, and Greenwright works either way.
  const branch = (read.value.body as { default_branch?: unknown } | undefined)?.default_branch;
  if (typeof branch !== "string") {
    print(`! GitHub did not name ${fullName}'s default branch, so its rules were not checked`);
    return 0;
  }
  const rules = await readBranchRules(token.value.token, repo, branch, deps.fetch);
  if (!rules.ok) {
    print(`! Could not read the rules of ${branch}: ${rules.error}`);
    return 0;
  }
  for (const line of describeRules(branch, rules.value, app.value.id)) print(line);
  return 0;
}

/** The check that proves a change was built test first. */
const TDD_CHECK = "greenwright / tdd";
/** The start of every reviewer's check: "greenwright / review: correctness". */
const REVIEW_CHECK = "greenwright / review: ";

/** What `branch`'s rules mean for Greenwright's pull requests, one line each: ✓ when they hold, ! when not. */
function describeRules(branch: string, rules: BranchRules, appId: number): string[] {
  if (rules.unavailable === true) {
    return [
      `! ${branch} has no rules: GitHub has none for a private repository on a free plan, so anyone with write access can merge without Greenwright's checks or a review`,
    ];
  }
  const lines: string[] = [];
  // From this App: a check whose source is not fixed can be passed by anyone
  // who can write a commit status, which defeats its purpose.
  const fromApp = (context: string) => rules.requiredChecks.some((check) => check.context === context && check.integrationId === appId);
  const fromAnywhere = (context: string) => rules.requiredChecks.some((check) => check.context === context && check.integrationId === undefined);

  if (fromApp(TDD_CHECK)) {
    lines.push(`✓ ${branch} requires ${TDD_CHECK} from this App`);
  } else if (fromAnywhere(TDD_CHECK)) {
    lines.push(`! ${branch} requires ${TDD_CHECK} from any source: choose this App as its source in the ruleset, or anyone who can write a status can pass it`);
  } else {
    lines.push(
      `! ${branch} does not require ${TDD_CHECK} from this App: a pull request whose tests were not built first could be merged. Add a ruleset (docs/setup.md, step 7)`,
    );
  }

  const reviewers = rules.requiredChecks
    .filter((check) => check.context.startsWith(REVIEW_CHECK) && check.integrationId === appId)
    .map((check) => check.context.slice(REVIEW_CHECK.length));
  lines.push(
    reviewers.length > 0
      ? `✓ ${branch} requires the reviewers' checks from this App: ${reviewers.join(", ")}`
      : `! ${branch} requires none of Greenwright's review checks (${REVIEW_CHECK}<name>)`,
  );

  lines.push(
    rules.requiredApprovals > 0
      ? `✓ ${branch} requires ${rules.requiredApprovals} approving review${rules.requiredApprovals === 1 ? "" : "s"} before a merge`
      : `! ${branch} requires no approving review: a pull request could be merged without a person reading it`,
  );
  return lines;
}
