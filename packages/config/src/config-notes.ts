// What each config key means, for the configuration reference. Keyed by the
// paths configFields lists; a test makes sure the two always match, so a new
// key cannot ship without a note, and a removed one leaves none behind.
// Each note is one table cell: no line breaks and no "|".
import { AGENTS } from "./host-config.js";

/** Notes on the keys of .greenwright/config.yml. */
export const REPO_NOTES: Readonly<Record<string, string>> = {
  version: "The version of this file's format. Greenwright refuses a version it does not know rather than guess.",
  budgets: "Lower budgets per issue than the machine's `limits`. A budget above the machine's is ignored, and `watch` says so.",
  "budgets.max_tokens_per_issue":
    "Tokens sent to and received from AI models for one issue, all runs together. Cached prompt tokens that are read again are not counted.",
  "budgets.max_cost_usd_per_issue": "US dollars spent on AI models for one issue, at the prices in the host config.",
  "budgets.max_runtime_minutes": "Wall-clock minutes one agent run may use the AI model; its run token expires after that.",
  gates: "Gates a human must pass.",
  "gates.spec_approval":
    "Whether a maintainer approves every spec with `/wright approve <hash>` before anything is built. Can only be turned on here; it is always on for an issue whose author cannot write to the repository.",
  tdd: "How strictly the build follows red-green-refactor.",
  "tdd.enforce":
    "`strict` refuses a change unless its test failed before it and passes after it; `advisory` reports problems without refusing; `off` checks nothing. Can only be made stricter than the machine's setting.",
  "tdd.report":
    "How test results are read. Default `junit`: the tests write a JUnit report to `/outputs/junit.xml`, so each failing test is named. `exit-code` reads only whether the test command failed.",
  "tdd.test_paths":
    "Globs for the files that are tests. A red commit must change one, and a green or refactor commit none. Default: `*.test.*`, `*.spec.*`, `**/test/**`, `**/tests/**` and `**/__tests__/**`.",
  "tdd.max_stub_lines":
    "How many lines of production code a red commit may add as declaration-only stubs, so its test can compile and fail on an assertion. Default 30; 0 allows none.",
  "tdd.refactor":
    "Whether the builder gets a refactor step after each green commit. Default true. A refactor that breaks a test is dropped after 2 attempts; the green code stands.",
  review: "Greenwright's AI reviewers.",
  "review.reviewers":
    "The reviewers, each with its own check run (`greenwright / review: <name>`) that a ruleset can require. Default: `correctness` (correctness, security) and `tests` (tests, maintainability).",
  "review.reviewers[].name": "Lower-case letters, digits and dashes, starting with a letter; at most 31 characters. Two reviewers cannot share a name.",
  "review.reviewers[].focus": "What this reviewer looks at, a few plain words each, such as `security` or `error handling`.",
  "review.max_fix_rounds": "How many times blocking review findings go back to the builder before the run fails. From 1 to 10; default 3.",
  policy: "What Greenwright may change.",
  "policy.protected_paths":
    "Paths Greenwright must never change; a change to one is refused. Added to the machine's list, never replacing it. The proposed config protects `.greenwright/` and `.github/`.",
  commands: "How Greenwright runs the repository's tools.",
  "commands.test":
    "The test command, as a list of arguments run without a shell. Default: the `test` script of package.json, run with npm. The test sandbox has Node.js, npm, npx and Yarn 1, and no network, so a command may not start with `pnpm`, `pnpx` or `corepack`, even in a pnpm repository. For Vitest with a JUnit report: `[npx, vitest, run, --reporter=default, --reporter=junit, --outputFile.junit=/outputs/junit.xml]`.",
};

/** The note on one agent's section, and on its model. */
const agentNotes = Object.fromEntries(
  AGENTS.flatMap((agent) => [
    [`agents.${agent}`, `The ${agent.replace("_", " ")} agent.`],
    [`agents.${agent}.model`, `The model the ${agent.replace("_", " ")} agent uses: one listed under \`models\`.`],
  ]),
);

/** The note on one of a model's prices, normal or long-context. */
const priceNotes = (prefix: string, which: string) => ({
  [`${prefix}.input`]: `US dollars per million input tokens${which}.`,
  [`${prefix}.output`]: `US dollars per million output tokens${which}.`,
  [`${prefix}.cache_write`]: `US dollars per million tokens written to the prompt cache${which}. Where the provider has several cache-write prices, the highest.`,
  [`${prefix}.cache_read`]: `US dollars per million tokens read from the prompt cache${which}.`,
});

/** Notes on the keys of ~/.greenwright/config.yml. */
export const HOST_NOTES: Readonly<Record<string, string>> = {
  version: "The version of this file's format.",
  github: "The GitHub App this machine acts as. `greenwright init` writes this section.",
  "github.app_id": "The App's ID, from its settings page on GitHub.",
  "github.client_id":
    "The App's client ID (`Iv…`), from its settings page on GitHub. It names the App when Greenwright signs in as it, as GitHub recommends; without it, the App ID does, which GitHub also accepts. `init` writes it.",
  "github.private_key_path":
    "The App's private key: an absolute path or one starting with `~/`, readable by its owner only. `GREENWRIGHT_PRIVATE_KEY_PATH` overrides it.",
  limits: "The ceiling for every repository this machine serves. A repository's config can only lower these.",
  "limits.max_tokens_per_issue": "Tokens sent to and received from AI models for one issue, all runs together. `init` writes 3,000,000.",
  "limits.max_cost_usd_per_issue": "US dollars spent on AI models for one issue. `init` writes 40. `watch` warns at 80% and stops the issue at 100%.",
  "limits.max_runtime_minutes":
    "Wall-clock minutes one agent run may use the AI model; its run token expires after that. `init` writes 90; a long build can need 240.",
  "limits.max_concurrent_runs":
    "How many issues' agents run at once on this machine, across every repository `start` serves. Another issue that needs its agents waits for a free slot, and its status comment says so; polls, commands and status comments go on meanwhile. Default 2. Each `watch` process counts on its own.",
  gates: "Gates a human must pass, for every repository.",
  "gates.spec_approval": "Whether a maintainer must approve every spec before anything is built. A repository can turn it on, never off.",
  tdd: "Red-green-refactor, for every repository.",
  "tdd.enforce": "`strict`, `advisory` or `off`. A repository can only make it stricter.",
  policy: "What Greenwright may change, in every repository.",
  "policy.protected_paths": "Paths Greenwright must never change in any repository. A repository can add paths, never remove these.",
  models: "The models this machine may use, by the name the provider gives them, with their prices. Without them no agent runs, only the stand-ins.",
  "models.<model>.provider": "Who serves the model. Only `anthropic` has an adapter today.",
  "models.<model>.prices": "The model's prices, from the provider's pricing page. The model proxy counts every request's cost with them.",
  ...priceNotes("models.<model>.prices", ""),
  "models.<model>.long_context":
    "Higher prices that apply to the whole request once its prompt is longer than `above_input_tokens`. None may be lower than the normal price.",
  ...priceNotes("models.<model>.long_context", " for a long prompt"),
  "models.<model>.long_context.above_input_tokens": "The prompt length, in input tokens, above which the long-context prices apply.",
  proxies: "Where the model proxy, the egress proxy and the agents run.",
  "proxies.image":
    'A Node.js 24 image pinned by digest, such as `docker.io/library/node@sha256:<64 hexadecimal digits>`. Needed once every agent has a model. Find the digest with `podman image inspect --format "{{.Digest}}" docker.io/library/node:24-alpine`.',
  agents: "Which model each agent uses. Once every agent has one, `watch` runs the real agents behind the model proxy.",
  ...agentNotes,
  dashboard:
    "The dashboard `greenwright start` serves in the browser, on this machine only (`127.0.0.1`), behind a token. `greenwright dashboard` prints its address.",
  "dashboard.enabled": "Whether `start` serves the dashboard. Default true.",
  "dashboard.port": "The port it listens on. Default 7333.",
  repos:
    "The repositories this machine serves: the machine's half of the opt-in. The other half is a merged `.greenwright/config.yml` in the repository. `greenwright repo add` adds an entry.",
  "repos.<owner/name>.allowed_providers":
    "The model providers this repository's issues may be sent to. An agent whose model is served by another provider does not run.",
};
