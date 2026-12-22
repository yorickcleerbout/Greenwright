# Configuration reference

Generated from the schemas by `pnpm docs:config`; do not edit it by hand. Greenwright reads two files: the repository's, which a maintainer merges, and the host's, on the machine that runs Greenwright. Both are YAML, and both are strict: a key that is not listed here is an error, so a typo never drops a setting quietly. A key marked **Required** must be there whenever its section is. The host config is the ceiling: a repository can make every limit stricter, never looser.

## Repository config: `.greenwright/config.yml`

Read from the repository's default branch. Every key is optional except `version`; `greenwright repo add` proposes a commented one in a pull request.

| Key | Takes | Meaning |
|---|---|---|
| `version` | `1` | **Required.** The version of this file's format. Greenwright refuses a version it does not know rather than guess. |
| `budgets` | section | Lower budgets per issue than the machine's `limits`. A budget above the machine's is ignored, and `watch` says so. |
| `budgets.max_tokens_per_issue` | whole number above 0 | Tokens sent to and received from AI models for one issue, all runs together. Cached prompt tokens that are read again are not counted. |
| `budgets.max_cost_usd_per_issue` | number above 0 | US dollars spent on AI models for one issue, at the prices in the host config. |
| `budgets.max_runtime_minutes` | whole number above 0 | Wall-clock minutes one agent run may use the AI model; its run token expires after that. |
| `gates` | section | Gates a human must pass. |
| `gates.spec_approval` | true or false | Whether a maintainer approves every spec with `/wright approve <hash>` before anything is built. Can only be turned on here; it is always on for an issue whose author cannot write to the repository. |
| `tdd` | section | How strictly the build follows red-green-refactor. |
| `tdd.enforce` | `off`, `advisory` or `strict` | `strict` refuses a change unless its test failed before it and passes after it; `advisory` reports problems without refusing; `off` checks nothing. Can only be made stricter than the machine's setting. |
| `tdd.report` | `junit` or `exit-code` | How test results are read. Default `junit`: the tests write a JUnit report to `/outputs/junit.xml`, so each failing test is named. `exit-code` reads only whether the test command failed. |
| `tdd.test_paths` | list of text (1 to 50) | Globs for the files that are tests. A red commit must change one, and a green or refactor commit none. Default: `*.test.*`, `*.spec.*`, `**/test/**`, `**/tests/**` and `**/__tests__/**`. |
| `tdd.max_stub_lines` | whole number from 0 to 1000 | How many lines of production code a red commit may add as declaration-only stubs, so its test can compile and fail on an assertion. Default 30; 0 allows none. |
| `tdd.refactor` | true or false | Whether the builder gets a refactor step after each green commit. Default true. A refactor that breaks a test is dropped after 2 attempts; the green code stands. |
| `review` | section | Greenwright's AI reviewers. |
| `review.reviewers` | list of entries (1 to 4) | The reviewers, each with its own check run (`greenwright / review: <name>`) that a ruleset can require. Default: `correctness` (correctness, security) and `tests` (tests, maintainability). |
| `review.reviewers[].name` | text | **Required.** Lower-case letters, digits and dashes, starting with a letter; at most 31 characters. Two reviewers cannot share a name. |
| `review.reviewers[].focus` | list of text (1 to 8) | **Required.** What this reviewer looks at, a few plain words each, such as `security` or `error handling`. |
| `review.max_fix_rounds` | whole number from 1 to 10 | How many times blocking review findings go back to the builder before the run fails. From 1 to 10; default 3. |
| `policy` | section | What Greenwright may change. |
| `policy.protected_paths` | list of text | Paths Greenwright must never change; a change to one is refused. Added to the machine's list, never replacing it. The proposed config protects `.greenwright/` and `.github/`. |
| `commands` | section | How Greenwright runs the repository's tools. |
| `commands.test` | list of text (1 to 64) | The test command, as a list of arguments run without a shell. Default: the `test` script of package.json, run with npm. The test sandbox has Node.js, npm, npx and Yarn 1, and no network, so a command may not start with `pnpm`, `pnpx` or `corepack`, even in a pnpm repository. For Vitest with a JUnit report: `[npx, vitest, run, --reporter=default, --reporter=junit, --outputFile.junit=/outputs/junit.xml]`. |

## Host config: `~/.greenwright/config.yml`

Written by `greenwright init`, readable by its owner only. Every section is required except `models`, `proxies` and `agents`. API keys are never in this file: the Anthropic key comes from `ANTHROPIC_API_KEY` or `~/.greenwright/anthropic.key`.

| Key | Takes | Meaning |
|---|---|---|
| `version` | `1` | **Required.** The version of this file's format. |
| `github` | section | **Required.** The GitHub App this machine acts as. `greenwright init` writes this section. |
| `github.app_id` | whole number above 0 | **Required.** The App's ID, from its settings page on GitHub. |
| `github.client_id` | text | The App's client ID (`Iv…`), from its settings page on GitHub. It names the App when Greenwright signs in as it, as GitHub recommends; without it, the App ID does, which GitHub also accepts. `init` writes it. |
| `github.private_key_path` | text | **Required.** The App's private key: an absolute path or one starting with `~/`, readable by its owner only. `GREENWRIGHT_PRIVATE_KEY_PATH` overrides it. |
| `limits` | section | **Required.** The ceiling for every repository this machine serves. A repository's config can only lower these. |
| `limits.max_tokens_per_issue` | whole number above 0 | **Required.** Tokens sent to and received from AI models for one issue, all runs together. `init` writes 3,000,000. |
| `limits.max_cost_usd_per_issue` | number above 0 | **Required.** US dollars spent on AI models for one issue. `init` writes 40. `watch` warns at 80% and stops the issue at 100%. |
| `limits.max_runtime_minutes` | whole number above 0 | **Required.** Wall-clock minutes one agent run may use the AI model; its run token expires after that. `init` writes 90; a long build can need 240. |
| `limits.max_concurrent_runs` | whole number above 0, at most 16 | How many issues' agents run at once on this machine, across every repository `start` serves. Another issue that needs its agents waits for a free slot, and its status comment says so; polls, commands and status comments go on meanwhile. Default 2. Each `watch` process counts on its own. |
| `gates` | section | **Required.** Gates a human must pass, for every repository. |
| `gates.spec_approval` | true or false | **Required.** Whether a maintainer must approve every spec before anything is built. A repository can turn it on, never off. |
| `tdd` | section | **Required.** Red-green-refactor, for every repository. |
| `tdd.enforce` | `off`, `advisory` or `strict` | **Required.** `strict`, `advisory` or `off`. A repository can only make it stricter. |
| `policy` | section | **Required.** What Greenwright may change, in every repository. |
| `policy.protected_paths` | list of text | **Required.** Paths Greenwright must never change in any repository. A repository can add paths, never remove these. |
| `models` | map | The models this machine may use, by the name the provider gives them, with their prices. Without them no agent runs, only the stand-ins. |
| `models.<model>.provider` | `anthropic`, `openai`, `gemini` or `openai-compatible` | **Required.** Who serves the model. Only `anthropic` has an adapter today. |
| `models.<model>.prices` | section | **Required.** The model's prices, from the provider's pricing page. The model proxy counts every request's cost with them. |
| `models.<model>.prices.input` | number above 0 | **Required.** US dollars per million input tokens. |
| `models.<model>.prices.output` | number above 0 | **Required.** US dollars per million output tokens. |
| `models.<model>.prices.cache_write` | number above 0 | **Required.** US dollars per million tokens written to the prompt cache. Where the provider has several cache-write prices, the highest. |
| `models.<model>.prices.cache_read` | number above 0 | **Required.** US dollars per million tokens read from the prompt cache. |
| `models.<model>.long_context` | section | Higher prices that apply to the whole request once its prompt is longer than `above_input_tokens`. None may be lower than the normal price. |
| `models.<model>.long_context.input` | number above 0 | **Required.** US dollars per million input tokens for a long prompt. |
| `models.<model>.long_context.output` | number above 0 | **Required.** US dollars per million output tokens for a long prompt. |
| `models.<model>.long_context.cache_write` | number above 0 | **Required.** US dollars per million tokens written to the prompt cache for a long prompt. Where the provider has several cache-write prices, the highest. |
| `models.<model>.long_context.cache_read` | number above 0 | **Required.** US dollars per million tokens read from the prompt cache for a long prompt. |
| `models.<model>.long_context.above_input_tokens` | whole number above 0 | **Required.** The prompt length, in input tokens, above which the long-context prices apply. |
| `proxies` | section | Where the model proxy, the egress proxy and the agents run. |
| `proxies.image` | text | **Required.** A Node.js 24 image pinned by digest, such as `docker.io/library/node@sha256:<64 hexadecimal digits>`. Needed once every agent has a model. Find the digest with `podman image inspect --format "{{.Digest}}" docker.io/library/node:24-alpine`. |
| `agents` | section | Which model each agent uses. Once every agent has one, `watch` runs the real agents behind the model proxy. |
| `agents.intake` | section | The intake agent. |
| `agents.intake.model` | text | **Required.** The model the intake agent uses: one listed under `models`. |
| `agents.spec_writer` | section | The spec writer agent. |
| `agents.spec_writer.model` | text | **Required.** The model the spec writer agent uses: one listed under `models`. |
| `agents.planner` | section | The planner agent. |
| `agents.planner.model` | text | **Required.** The model the planner agent uses: one listed under `models`. |
| `agents.builder` | section | The builder agent. |
| `agents.builder.model` | text | **Required.** The model the builder agent uses: one listed under `models`. |
| `agents.reviewer` | section | The reviewer agent. |
| `agents.reviewer.model` | text | **Required.** The model the reviewer agent uses: one listed under `models`. |
| `dashboard` | section | The dashboard `greenwright start` serves in the browser, on this machine only (`127.0.0.1`), behind a token. `greenwright dashboard` prints its address. |
| `dashboard.enabled` | true or false | Whether `start` serves the dashboard. Default true. |
| `dashboard.port` | whole number from 1024 to 65535 | The port it listens on. Default 7333. |
| `repos` | map | **Required.** The repositories this machine serves: the machine's half of the opt-in. The other half is a merged `.greenwright/config.yml` in the repository. `greenwright repo add` adds an entry. |
| `repos.<owner/name>.allowed_providers` | list of `anthropic`, `openai`, `gemini` or `openai-compatible` | **Required.** The model providers this repository's issues may be sent to. An agent whose model is served by another provider does not run. |
