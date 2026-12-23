# Greenwright — Architecture

> Status: the design, kept current with what is built. Paragraphs that start with "As built" say how a part turned out; [the roadmap](docs/roadmap.md) says what is still to come
> License: Apache-2.0 ([ADR-0009](docs/adr/0009-license-apache-2-and-dco.md))
> Name: Greenwright ([ADR-0010](docs/adr/0010-project-name-greenwright.md)) — "From issue to green."
> Companion documents: [Threat model](docs/threat-model.md) · [Architecture decision records](docs/adr/README.md)

## 1. Overview

The Greenwright turns labelled GitHub issues into reviewed pull requests. A maintainer applies a label (default `wright`) to an issue. Greenwright then writes a spec and a test plan, waits for human approval, and builds the change using strict red-green-refactor. It opens a PR, has two independently configured AI reviewers review it, and leaves the final approval to a human by default.

Greenwright runs **fully locally** as a single Node.js process on the user's machine or server. It acts on GitHub as a **self-hosted GitHub App** that each user creates for themselves. Every agent runs in its own ephemeral sandbox container. Agents reach cloud models (Claude, GPT, Gemini, …) only through a host-side model proxy. GitHub remains the issue and PR platform and the source of truth for all user-facing state.

### 1.1 Goals

- **Humans in control** at the two moments that matter: approving the spec and approving the PR.
- **Test-driven by construction.** Every behavior change is introduced by a failing test, and Greenwright verifies this mechanically in an isolated sandbox.
- **Multi-provider.** Any agent can use any supported model provider, and the two reviewers can deliberately use different models.
- **Secure by default.** Agents hold no GitHub credentials and no model API keys. No sandbox has both model access and open network egress. The host never operates on untrusted git working trees.
- **Stateless with respect to GitHub.** All user-facing state lives on the issue and PR, so runs are auditable, idempotent and resumable after a crash or a deleted database.
- **Easy to import into any repository.** One command adds a repo; an onboarding PR makes the opt-in explicit; zero-config defaults and devcontainer support make most repos work without tuning.
- **Easy to self-host.** `npm install -g greenwright`, then `greenwright init`, `greenwright repo add owner/repo`, `greenwright start`, and `greenwright service install` to keep it running ([running as a service](docs/running-as-a-service.md)).

### 1.2 Non-goals (v1)

- Hosting Greenwright as a multi-tenant SaaS.
- Supporting forges other than GitHub (github.com). GitHub Enterprise Server may work but is untested.
- Running local or open-weight models as a first-class target.
- Modifying CI configuration (`.github/workflows/`). The App is deliberately not granted the Workflows permission.
- Working on pull requests from forks.

### 1.4 What 1.0 is

This document describes the design; sections marked *As built* say what the code does. Version 1.0 is: one maintainer self-hosting Greenwright with Anthropic's models, on Node.js repositories (npm, pnpm, Yarn with a lockfile), one `greenwright watch` process per repository, with the stability promise in [docs/compatibility.md](docs/compatibility.md). These parts of the design come after 1.0, and the sections that describe them say so; the [roadmap](docs/roadmap.md) orders them into nine phases ([ADR-0022](docs/adr/0022-software-factory-phases.md)):

- **Other model providers** (OpenAI, Gemini, OpenAI-compatible endpoints) and reviewers on different providers (Sections 5.5, 10): only the `anthropic` adapter exists; both reviewers use the models in the host config.
- **Other ecosystems and devcontainer images** (Sections 8, 13.4): only Node.js projects, on the stock Node.js image pinned by digest.
- **Config presets** with `extends`, fallback models and the other keys Section 11's examples show that the [configuration reference](docs/config-reference.md) does not list.
- **State labels** `wright:<state>` (Section 4.1): the status comment carries the state; only the trigger label is used.
- **`greenwright service install`**, since 1.3 ([ADR-0023](docs/adr/0023-one-process-and-labels-to-steer.md)): writes and starts a systemd user unit (`greenwright.service`), a launch agent (`dev.greenwright.start`) or a scheduled task (`Greenwright`) that runs `greenwright start` as the current user, with the absolute paths of the Node.js and the installed Greenwright that ran it, Podman's folder on its `PATH`, and its log in `~/.greenwright/logs/`. It runs the service manager's own command line with a list of arguments, never a shell; on Windows it registers the task through Task Scheduler's COM interface, with the definition passed as data. It refuses to run as root, or elevated on Windows, and to set up anything but the installed package; `--dry-run` shows what it would do. `greenwright start` watches every listed repository in one process, following the host config's `repos` while it runs; `greenwright watch --repo` serves one. `doctor` warns when a service from the per-repository guide still runs next to it.
- **CLI builder engines** (Claude Code, Codex CLI, Gemini CLI), the `auto` merge mode, signed sandbox images, and Postgres with several workers.
- **Further hardening:** the OS keychain for the App's key, gVisor, dependency requests checked against allow and deny lists and OSV, and `doctor` auditing a repository's workflows for exposed secrets. The [threat model](docs/threat-model.md) marks them, and the [assurance case](docs/assurance-case.md) does not rely on them.

### 1.3 Design principles

1. **Everything that did not come from a trusted maintainer action is untrusted data.** That includes issue text, comments, repository files, dependency code, test output and every agent's output.
2. **Privilege separation.** A component that reads untrusted text has no side effects. Only the orchestrator writes to GitHub, and only after validating structured agent output.
3. **Model access XOR egress.** No sandbox can both talk to a model and reach the open internet ([ADR-0003](docs/adr/0003-network-split-and-dependency-phase.md)).
4. **Mechanical checks beat prompt instructions.** Where a rule can be enforced in code (diff policy, protected paths, test-phase verification, budgets), it is. Skills describe intent; code enforces limits.
5. **GitHub is the source of truth.** Local state is an operational cache that can be rebuilt from GitHub ([ADR-0007](docs/adr/0007-idempotent-github-writes.md)).
6. **Configuration can tighten, never loosen.** Repo config and presets may only narrow the limits set by the host operator.
7. **Double opt-in per repository.** The App must be installed on the repo *and* a maintainer must merge the onboarding PR ([ADR-0006](docs/adr/0006-onboarding-and-config-versioning.md)).

## 2. Key decisions

| Area | Decision | ADR |
|---|---|---|
| Language | TypeScript on Node.js LTS | — |
| Runtime | Single host process (`greenwright start` for every listed repository since 1.3; `greenwright watch`, one per repository, in 1.0), no cloud infrastructure | [0002](docs/adr/0002-host-orchestrator-and-commit-manifests.md) |
| GitHub identity | Self-hosted GitHub App created via the App Manifest flow; short-lived installation tokens | [0001](docs/adr/0001-github-app-identity.md) |
| GitHub events | Polling with conditional requests by default; App webhooks via a forwarder as an option | [0001](docs/adr/0001-github-app-identity.md) |
| Writing code to GitHub | Sandboxes emit commit manifests; orchestrator validates them against the diff policy and creates commits through the Git Data API | [0002](docs/adr/0002-host-orchestrator-and-commit-manifests.md) |
| Sandboxing | One ephemeral, rootless, deny-by-default container per agent run; dedicated dependency-install phase | [0003](docs/adr/0003-network-split-and-dependency-phase.md) |
| Models | Cloud providers plus OpenAI-compatible endpoints, behind a host-side model proxy with per-run tokens | [0003](docs/adr/0003-network-split-and-dependency-phase.md) |
| Review gates | One Check Run per reviewer, required by rulesets pinned to the App as source | [0004](docs/adr/0004-check-runs-for-review-gates.md) |
| Approvals | Spec approval bound to a spec hash; builder inputs frozen at approval | [0005](docs/adr/0005-approval-binding-and-frozen-inputs.md) |
| Repo onboarding | `repo add` + onboarding PR; versioned config schema with pinned `extends` presets | [0006](docs/adr/0006-onboarding-and-config-versioning.md) |
| State | GitHub as source of truth; idempotency markers on every write; built-in `node:sqlite` as rebuildable cache | [0007](docs/adr/0007-idempotent-github-writes.md), [0012](docs/adr/0012-built-in-sqlite-store.md) |
| Development method | Red-green-refactor, enforced by a verifier that reads JUnit XML reports; baseline check first; red commits may add declaration stubs | [0008](docs/adr/0008-tdd-verification-with-junit-reports.md), [0011](docs/adr/0011-red-commits-may-add-declaration-stubs.md) |
| Builder | Native agent loop by default, its changes kept in memory and handed back as one manifest per phase; Claude Code, Codex CLI and Gemini CLI as optional engines after v1 | [0018](docs/adr/0018-builder-changes-stay-in-the-loop.md) |
| Skills | Provider-neutral Markdown skills, overridable per repo; `AGENTS.md` read as repo context | — |
| License and contributions | Apache-2.0 with DCO sign-off | [0009](docs/adr/0009-license-apache-2-and-dco.md) |
| Naming | Project, CLI and npm package `greenwright`; slash command `/wright`; labels `wright` and `wright:<state>` | [0010](docs/adr/0010-project-name-greenwright.md) |

## 3. System architecture

```
your machine (trusted, single-tenant host)
├── greenwright  (Node.js process on the host)
│   ├── event source     polling (default) | webhook forwarder (optional)
│   ├── orchestrator     state machine, leases, slash commands, gates
│   ├── policy engine    diff policy, dependency policy, config merge (tighten-only)
│   ├── github client    Octokit with short-lived App installation tokens
│   ├── model proxy      provider keys, per-run tokens, budgets, model allowlists, usage
│   ├── sandbox manager  creates, limits and destroys containers; mounts; networks
│   ├── store            SQLite: jobs, leases, cursors, run history, usage (rebuildable)
│   ├── dashboard        what runs and what waits, in a browser on this machine (127.0.0.1, behind a token)
│   └── audit log        append-only JSONL of every GitHub write and model call (metadata)
└── Docker / Podman (rootless)
    ├── egress proxy     long-lived container; per-profile domain allowlists
    └── sandboxes        one ephemeral container per agent run, on --internal networks
```

### 3.1 Components

**Event source.** An `EventSource` interface with two implementations, both normalizing into one internal event type with deduplication:

- `PollingEventSource` (default) queries, on a configurable interval, for labelled issues, new comments, PR reviews and check-run events. It uses `since` cursors and ETags (conditional requests, which do not count against the rate limit when nothing changed). It needs no inbound connectivity and tolerates the machine sleeping.
- `WebhookEventSource` (optional) receives the App's webhooks through a forwarder (for example a smee.io channel or a reverse tunnel) and verifies every delivery's HMAC signature with the App's webhook secret before parsing it.

**Orchestrator.** Owns the state machine (Section 4), per-issue leases, retries, slash-command handling, gates and permission checks. It is the only component that writes to GitHub. Agents return structured outputs that are schema-validated and size-capped; the orchestrator decides what to commit, comment, open or report.

**Policy engine.** Pure, heavily tested code that decides whether something is allowed: the diff policy for commit manifests (Section 8.6), the dependency policy (Section 8.7) and the tighten-only merge of host config, presets and repo config (Section 11.4). It has no I/O, which makes it easy to fuzz.

**GitHub client.** Octokit authenticated as the App. The App's private key stays on the host (file with `0600` permissions or the OS keychain). The client mints an installation token per operation batch, scoped to the single repository and the minimum permissions needed, and never passes it to a sandbox.

**Model proxy.** A small local HTTP service that is the only model endpoint sandboxes can reach. Each sandbox receives a **per-run bearer token** bound to its run, agent and budget. The proxy injects provider API keys, enforces the per-agent model allowlist and the repo's `allowed_providers`, enforces token, cost and request budgets, applies fallback models on provider errors, and records usage. Keys never enter a container, and a sandbox cannot spend another run's budget. As built (`@greenwright/proxy`): sandboxes send their run token (`gwr_` and 32 random bytes) in `x-api-key`, so a stock Anthropic client works with only its base URL changed. The proxy accepts only `POST /v1/messages`, no streaming, one request at a time per run, bodies up to 1 MB, and only models the run's grant names and that have a configured price; it sends out only the real key, a date-shaped `anthropic-version` and the body as received, and counts input, output and cache tokens at their own prices. Tokens are kept as SHA-256 fingerprints and end when the run is revoked or expires. It runs from a stock Node.js image (Node.js built-ins only, type-stripped), started on the runtime's ordinary network with its admin server published to 127.0.0.1 only and protected by a random admin secret, then connected to `greenwright-model`, where sandboxes reach it by address. `greenwright sandbox test-model` checks from inside a sandbox that no key is present, a wrong token is refused, a request is answered, and the provider cannot be reached directly, and on the host that the cost was counted. `greenwright watch` starts the model proxy and the egress proxy once every agent has a model in the host config (with the Node.js image from `proxies.image` and a new admin secret each time), waits until the admin server answers, and removes both proxies and their scripts however it ends; until every agent has a model, it runs the stand-in agents without them. A proxy left behind by a crash is removed when the next one starts.

**Egress proxy.** A long-lived container on the sandbox networks that enforces per-profile domain allowlists for HTTP(S) via CONNECT. Sandboxes run on Docker/Podman `--internal` networks, so the egress proxy (and, where allowed, the model proxy) are the only routes out.

It is purpose-built (about a hundred lines in `@greenwright/sandbox`): it only opens CONNECT tunnels, only to port 443, only to host names on the allowlist matched exactly (no subdomains, no IP addresses), refuses plain HTTP, makes no DNS query for a refused name, and refuses an allowed name when any address it resolves to is not public (this machine, private, shared, link-local and cloud-metadata ranges, multicast, reserved). It runs from a stock Node.js image pinned by digest, its code turned into JavaScript by Node's built-in type stripping and mounted read-only, with the same hardening as every sandbox. It sits on `greenwright-egress` and on the runtime's ordinary network, its only way out and its way to real DNS. Under Podman, both sandbox networks are created with `--internal --disable-dns`: a network's own DNS server only answers names of containers on it, and would keep the proxy from resolving registries. Install sandboxes therefore reach the proxy by its address on `greenwright-egress` (`HTTPS_PROXY=http://<address>:3128`) and have no DNS at all. The proxy tries a registry's IPv4 addresses first, then the others, until one accepts. `greenwright sandbox test-egress` checks from inside an install sandbox that a registry is reachable through it and that another site, a metadata address and the internet without the proxy are not.

**Sandbox manager.** Creates one container per agent run from the run's sandbox profile (Section 8.3), builds or selects the image (base image per ecosystem or the repo's devcontainer, Section 13.4), mounts the workspace, applies limits and the network, collects outputs and destroys the container.

**Store.** SQLite (Node's built-in `node:sqlite`, [ADR-0012](docs/adr/0012-built-in-sqlite-store.md)) holds operational state only: job queue, leases, polling cursors, run history and usage accounting. It can be deleted; the orchestrator reconciles from GitHub (Section 4.4). Since 1.4 (layout 6, [ADR-0024](docs/adr/0024-a-local-dashboard.md)) it also keeps what the dashboard shows: each issue's title, its pull request's number, when it was picked up and when its run was over, and a `changes` table with every change of its state: from, to, when, and whether Greenwright's own work, a label, a comment or the pull request moved it, with the login of the person for a label or a comment. A merge is dated by GitHub's `merged_at`, kept between the change before it and now, so a merge seen days later still counts from when it happened. An issue rebuilt from its status comment, or tracked before 1.4, starts its history where it was, with the source `restored`; when it was picked up stays unknown rather than guessed. Layout 7 adds a `spending` table, what each agent run used and when, for the spend this month; an issue's budget still counts with its own total. These are for people to read: no decision depends on them.

**Dashboard.** Since 1.4 ([ADR-0024](docs/adr/0024-a-local-dashboard.md)), `greenwright start` serves a dashboard with `node:http` on `127.0.0.1` (port 7333, `dashboard.port`), Greenwright's only network listener outside the sandbox networks. Each request passes four checks, in this order: its `Host` must be the dashboard's own, an `Origin` must be too, the method must be `GET` or `HEAD` (`POST` for an action), and for data the token must come in an `Authorization: Bearer` header. The data is read from the store for every request: `/api/overview` and `/api/issues/<owner>/<name>/<number>`. `/api/agents` gives the five agents as their files in the package define them (`agent-views.ts` in the CLI), with their models from the host config. `/api/proof?nonce=…` answers without the token, with an HMAC of the nonce under it: `greenwright dashboard` and `doctor` ask it first, so the token never goes to another program that took the port. When the token cannot be made or the port is taken, `start` says why and watches on without a dashboard. `watch` has none.

An action needs more: the request must name the dashboard's own site as its `Origin`, be `application/json`, hold at most 16 KiB, and be exactly one of the five actions with exactly its own fields (`action.ts`). One that cannot be done is answered with 409 and the reason, which the page shows.

Merging ([ADR-0025](docs/adr/0025-merging-from-the-dashboard.md)) is the one action GitHub carries out. `/api/issues/<owner>/<name>/<number>/merge` says how the pull request stands: `readMergeFacts` (in `packages/github`) reads the pull request, the checks on its head, the branch's rules and the repository's merge settings, and `mergeViewOf` (`merge-view.ts` in the CLI) gives the first reason, if any, that it cannot be merged. The action names the head's hash; the watcher reads and judges everything again, compares the hash, and `mergePull` passes it to GitHub. When GitHub's answer is lost, the pull request itself says whether it was merged. The run then ends like one merged on GitHub, with `dashboard` as the source of the change.

The page shows the runs on a board: Ready, Plan, Approve, Build, Merge and Done, where Approve and Merge are the two gates a person passes, marked with the logo's braces. A failed or blocked run stays in the column where it stopped. A run opens beside the board at its own address (`#/owner/name/number`), stage by stage: how long each took, who let it through, and, for the stage it is in, why it waits and what to do. The same runs can be shown as a list, for one repository or all. A bar at the side has a tab for the runs and one for the agents (`#/agents`, `#/agents/<name>`).

It is plain HTML, CSS and TypeScript in `packages/dashboard/src/page/`, served from a fixed list of files without the token, which a browser cannot send when it opens an address; the published package ships its JavaScript, and from the sources Node strips the types. `views.ts` turns the data into descriptions of elements, `tree.ts` turns those into the page and is the only code that does: every string becomes a text node, and a link that is not to `https://github.com/` or within the page is left out. `app.ts` takes the token out of the address into the tab's `sessionStorage`, asks again every five seconds while the tab can be seen, and changes only the parts whose content changed. While the agents of the open run work, it also asks once a second for the lines after the last one it has (`/api/issues/<owner>/<name>/<number>/output?after=<line>`) and adds them to the stage's log without touching the rest, staying at the end until a person scrolls up. When Greenwright stops answering, the page keeps what it showed and says since when. The view and the theme are kept in the browser's `localStorage`; nothing else is. A Postgres store can be added later behind the same interface for multi-machine workers.

**Output of the runs.** Also since 1.4, for the dashboard: each agent tells an `OutputSink` what its stage does while it works (`stage-output.ts` in the CLI). The lines come from three places. Greenwright's own progress also goes to the terminal and the log, as it did. The agent loop reports each step as one line of JSON on its sandbox's stderr, apart from the answer on stdout: the tool, and the path or the text searched for, never what a file holds. And the install and the tests print what they print. `runProcess` passes lines on as they come (`onLine`); from there on they are data from a sandbox: what is not a step is dropped, terminal commands and control characters are taken out, and a line is cut at 300 characters. `run-output.ts` keeps the last 500 lines of each stage, of the 50 issues that said something last, in memory and in `~/.greenwright/output/`, one private JSONL file per issue, written at most twice a second. Nothing reads it but the dashboard.

**Audit log.** Append-only JSONL recording every GitHub write (target, marker, payload hash) and every model call (run, agent, model, tokens, cost — not content). Transcripts are stored separately with redaction and a retention period (Section 14).

### 3.2 Why the orchestrator runs on the host

Running the orchestrator inside a container would require mounting the container runtime socket into it, which is equivalent to root on the host. Keeping it a plain host process avoids that and keeps the only privileged component small and auditable.

### 3.3 The host never touches untrusted git trees

The host process never runs `git checkout`, hooks, filters or submodule operations on content an agent or a contributor controls ([ADR-0002](docs/adr/0002-host-orchestrator-and-commit-manifests.md)). Code flows like this:

1. A sandbox clones or receives the repo at a pinned SHA, inside the container.
2. When the builder finishes a phase, it emits a **commit manifest**: a JSON document per commit with the message and, per changed file, its path, mode and content (or a deletion marker).
3. The orchestrator validates the manifest against the diff policy (Section 8.6) and sends it to a fresh verifier sandbox (Section 6).
4. If verification passes, the orchestrator creates the commit through the Git Data API (blobs, tree, commit, ref update) using the App token. Commits created this way by an App are shown by GitHub as verified, so Greenwright also works on repos whose rulesets require signed commits.

## 4. Pipeline and state machine

```mermaid
stateDiagram-v2
    [*] --> Intake: trigger label applied by triage+ user
    Intake --> NeedsInfo: not actionable yet
    NeedsInfo --> Intake: reporter replies
    Intake --> Declined: out of scope or unsafe
    Intake --> Baseline: actionable
    Baseline --> Blocked: baseline red or environment broken
    Blocked --> Baseline: /wright retry
    Baseline --> SpecAndPlan: baseline green (or bootstrap needed)
    SpecAndPlan --> AwaitingSpecApproval: spec gate on
    SpecAndPlan --> Build: spec gate off
    AwaitingSpecApproval --> SpecAndPlan: /wright revise
    AwaitingSpecApproval --> Build: /wright approve <spec-hash>
    Build --> Review: PR opened or updated
    Review --> Build: blocking findings (up to max_fix_rounds)
    Review --> AwaitingPRApproval: all review checks pass and CI green
    AwaitingPRApproval --> Build: base drift with conflicts
    AwaitingPRApproval --> Merged: human approves and merges
    AwaitingPRApproval --> Cancelled: human closes the PR without merging
    Build --> Failed: budget exhausted or unrecoverable error
    Review --> Failed: max_fix_rounds exceeded
    Merged --> [*]
    Failed --> [*]
    Declined --> [*]
    Cancelled --> [*]
```

`/wright cancel` moves any non-terminal state to `Cancelled`. `/wright retry` resumes `Failed` and `Blocked` runs from the last checkpoint. Dependency installation (Section 8.7) is a sub-step of `Build`, not a separate state.

The implementation (`@greenwright/core`, `transition`) refines the diagram in three ways:

- **A run can fail in any working state** (intake, baseline, spec and plan, build, review), not only in build and review; `failed` remembers that state, and `/wright retry` resumes there. Waiting states (needs-info, blocked, awaiting approvals) cannot fail, because no work runs there.
- **Review rounds are counted by the orchestrator**, not the state machine: review asking for changes always leads back to build, and exceeding `review.max_fix_rounds` is a policy decision expressed as a `run.failed` event.
- **The spec gate is data on the `spec.ready` event** (`needsApproval`), decided from the merged limits and the outside-author rule (Section 8.5). From approval onwards, every state carries the approved spec hash; an approval counts only for the spec that is waiting, by its full hash or a prefix of at least 12 characters (ADR-0005).

- **`/wright revise` carries its notes** (Step 22). The `command.revise` event holds the maintainer's notes (at most 4,000 characters, the parser's limit), and the issue goes back to spec writing with them and the hash of the spec they are about; the orchestrator hands both to the spec agent. This completes what ADR-0013 left open.
- **A spec agent can force the gate on.** Besides its text, a real spec agent says whether a maintainer must approve the spec whatever the limits say: when the plan bootstraps a test framework, or when the issue's author has no write access (ADR-0005, Section 8.5). The spec hash is taken over exactly the text it returns: `SPEC.md` followed by `PLAN.md`.

Merged, declined and cancelled runs are final: no event changes them, not even a cancel or a retry. Re-labelling the issue does not start a new run: a new issue does.

As built (1.4, [ADR-0024](docs/adr/0024-a-local-dashboard.md)): `start` and `watch` look at the pull request of every issue in `awaiting-pr-approval` after their first poll and after every fifth one. The issues come from the store, not from the issue list, because merging a pull request that says `Closes #7` closes the issue and takes it off the list. The pull request is the one from the issue's own branch, `greenwright/issue-<n>`: an open one if there is one, otherwise the newest, read with a token that has only `pull_requests: read`. Merged moves the issue to `merged`; closed without merging moves it to `cancelled`, with the pull request's number in the state. The status comment and the state label follow at once; when GitHub does not take them, they are written at the next check, for as long as the process runs. A lookup that fails is reported once and leaves the issue waiting.

### 4.1 Labels

Labels mirror the current state for visibility. They are **not** the control channel; the orchestrator never trusts a state label it did not set itself.

Amended by [ADR-0023](docs/adr/0023-one-process-and-labels-to-steer.md), from 1.3: state labels stay a mirror (with `wright:baseline` added), and four **action labels**, `wright:approve`, `wright:revise`, `wright:retry` and `wright:cancel`, steer a run under the same checks as the commands below: the permission of the person who added the label, an approval bound to the spec that was there when the label was added, and each label event handled exactly once.

| Label | Meaning |
|---|---|
| `wright` (configurable) | Trigger: request Greenwright to pick up this issue |
| `wright:intake` | Being triaged |
| `wright:needs-info` | Waiting for the reporter to answer clarifying questions |
| `wright:baseline` | The existing tests are being run (since 1.3) |
| `wright:spec` | Spec and plan being written or revised |
| `wright:awaiting-spec-approval` | Waiting for a maintainer to approve the spec and test list |
| `wright:build` | Builder running |
| `wright:review` | PR under AI review |
| `wright:awaiting-approval` | Waiting for human PR approval |
| `wright:blocked` | Stopped by an environment problem (red baseline, invalid config); fix and `/wright retry` |
| `wright:failed` | Stopped; see the status comment |
| `wright:declined` | Intake judged the issue out of scope or unsafe; a maintainer can re-label to override |
| `wright:cancelled` | Cancelled by a maintainer |

All labels are created by `greenwright repo add` with consistent colors and descriptions.

As built (1.3, [ADR-0023](docs/adr/0023-one-process-and-labels-to-steer.md)): every status update gives the issue the label of its new state and removes the state label it had, through a token that may only write issues; labels that are not state labels, such as the trigger label, are never touched. A merged issue keeps no state label. `repo add` creates the twelve state labels, and so does `start` or `watch` at a repository's first status update; one that exists is left as it is. Since 1.4 they create the trigger label too, `start` and `watch` before their first poll, and the label and the status comment are updated before every step the agents take, and as soon as an action from the dashboard is carried out. A state label set by anyone else is not an instruction: it changes nothing, and the next update replaces it with the issue's own. A label that cannot be set is reported once and tried again at the next poll that looks at the issue; it never holds up the run.

### 4.2 Slash commands

Humans control Greenwright through comments. Every command is checked against the commenter's repository permission through the API at the moment it is processed.

From 1.3 ([ADR-0023](docs/adr/0023-one-process-and-labels-to-steer.md)), the action labels of Section 4.1 and the dashboard do the same, and the commands are deprecated: they keep working throughout 1.x and are removed in 2.0.

As built (1.3): `wright:approve`, `wright:revise`, `wright:retry` and `wright:cancel` do what the commands of the same names do. After the commands in new comments, Greenwright reads the labels added to the issue since its **label cursor** (an event id and a time, kept in the store and in the status record, like the comment cursor), oldest first. For each action label: the adder needs write permission, checked then; a label the App added is no action; the decision is made, the cursor moves past it, then the label is removed, and the log and the status comment's "Last action" line say what happened or why it was refused. `wright:approve` approves the spec the issue waits on only if the label was added after the spec comment last changed, both times as GitHub gives them; otherwise it is refused as stale, and adding it again approves the spec as it is now. `wright:revise` takes as its notes the comments its adder wrote between the spec comment's last change and the label, leaving out `/wright` commands, up to 4,000 characters; with none it is refused. Labels added before Greenwright picked the issue up are never actions. There is no label for `/wright status`: the state label shows it.

As built (1.4, [ADR-0024](docs/adr/0024-a-local-dashboard.md)): on the dashboard, a run's panel approves the spec, asks for changes with notes written there, retries, and cancels after a second click. The page sends `POST /api/issues/<owner>/<name>/<number>/actions`, and `start` hands the action to the repository's watcher (`act`), which carries it out at once in the store, with the source `dashboard`. An approval and a revision carry the whole spec hash the page showed, and are refused when the spec that waits is another. Nobody's permission is looked up: whoever has the token is this machine's operator. The watcher's next poll is then due at once and looks at every issue on the list, so the agents and the status comment follow without waiting. The status comment names the action and the machine, and for a revision the start of its notes, as plain text. An issue that is closed or has lost its trigger label can only be cancelled, since no poll would work on it.

The spec and the plan are there to read first: `GET /api/issues/<owner>/<name>/<number>/spec` has the watcher read the spec comment (`readSpec`) and give it only when it hashes to the spec in the issue's state, so an edited comment is never shown as the one that waits. What was read is kept in memory, since its hash names it. The page (`markdown.ts`) shows the fixed format of SPEC.md and PLAN.md as headings, lists, bold and code, and anything else as it was written.

A cancel from the dashboard also stops an agent that is at work, which a command or a label cannot: those are read between runs. The run's `AbortSignal` kills the program that is running (`stoppable` in the sandbox package; removing its container still happens), and every agent looks at it before it starts another sandbox or writes anything on GitHub. What the run used is still counted, and the issue stays cancelled whatever its agent answers.

| Command | Where | Who | Effect |
|---|---|---|---|
| `/wright approve <spec-hash>` | Issue | write+ | Approve that exact spec revision and test list; start the build |
| `/wright revise <notes>` | Issue | write+ | Revise spec and plan using the notes |
| `/wright retry` | Issue or PR | write+ | Resume a failed or blocked run from the last checkpoint |
| `/wright cancel` | Issue or PR | write+ | Stop the run; delete the branch if no PR exists |
| `/wright status` | Issue or PR | triage+ | Refresh the status comment |

Parsing rules (implemented in the policy-tested `commands` module):

- Only newly created comments are considered. Edits to a comment are ignored, so a command cannot be smuggled into an older comment.
- A command must start at the beginning of a line, outside quotes (`>`), code spans and code blocks. One command per comment; anything else is ignored.
- Commands are honored only on issues Greenwright is running and on PRs Greenwright opened. Commands on fork PRs are ignored.
- New comments are found through a **comment cursor** per issue (the last handled comment id and a time), so each comment is handled exactly once, across polls and restarts ([ADR-0013](docs/adr/0013-commands-from-comments.md)).
- A command passes three gates in order: the parser, the author's permission (read from GitHub's per-capability flags, never the legacy `permission` field, which reports triagers as `read`), and the state machine.
- Greenwright answers with one reaction and no comment: 👍 carried out, 👎 refused, 😕 not understood. Ordinary comments get no reaction, and Greenwright's own comments are never read as commands.

### 4.3 Sticky status comment

Each issue has one **status comment** that Greenwright edits in place: current state, spec hash, budget used, links to the branch and PR, and the next action expected from a human. Separate comments are posted only when a human must act (clarifying questions, spec ready for approval, PR ready, failure summary). This keeps the issue readable while it still doubles as the run log.

The status comment is found again by its idempotency marker (Section 4.4) **and** its author: only a comment written by the App's own `<slug>[bot]` account counts, since anyone can paste a marker. Its text is written by Greenwright alone; nothing from the issue or its comments is copied into it, and HTML comment syntax is refused so its marker cannot be hidden or doubled: `<!--`, and both endings HTML knows, `-->` and `--!>` (since 1.1.1, after CodeQL pointed out the second). While a spec waits for approval, it shows the exact `/wright approve <12-character hash>` command. When watch runs the model proxy, it ends with what the AI models have used for the issue so far, all runs together ("2,400 tokens, $0.01"; a cost below a cent that is not nothing reads "less than $0.01").

As built (Step 22): the **spec comment** is the issue's second marked comment (step `spec`), found again the same way as the status comment and edited in place on every revision. It holds `SPEC.md` and `PLAN.md`, each in a Markdown code block whose fence is longer than any run of backticks inside it, so nothing a model wrote renders, pings anyone or links anywhere. HTML comment syntax in either file (`<!--`, `-->`, `--!>`) is broken with an invisible space before anything is hashed, so the text can never fake or hide a marker, and the files read back from the comment hash exactly as they did when they were written. That is how the spec agent finds the spec a `/wright revise` is about, and how the builder will find the approved spec in Step 23: the hash proves it is the same text.

### 4.4 Idempotency and reconciliation

Every GitHub write carries a hidden marker, for example `<!-- greenwright:v1 run=7f3a issue=42 step=spec.r2 -->` in comments and PR bodies, and a `Greenwright-Run:` trailer in commit messages ([ADR-0007](docs/adr/0007-idempotent-github-writes.md)). Before writing, the orchestrator checks whether an artifact with that marker already exists. On startup, and whenever the store is missing a run, it rebuilds state from markers, labels, branches and check runs. Crashes therefore never produce duplicate comments, commits or PRs.

As built (Step 25): a step holds its issue's lease for ten minutes and renews it every third of that while the agent works, so a build of hours keeps its issue, and a lease only runs out when its process stops. When watch finds an issue held by a Greenwright process on this machine that no longer runs (a crash, a closed terminal), it frees the lease at once and says so (`↻ #7: took the issue over from build-box:3900:c3d4, a Greenwright process on this machine that is no longer running`); a lease with this process's id but another name was left by an earlier process whose id the system reused. Another machine's lease is left to run out, since its process cannot be seen. The issue is still in the state where it stopped, so its agent simply runs again: a build resumes from the commits it already pushed. What the interrupted run used is lost with the model proxy, which stops with watch; the provider's own limit on the API key bounds that. A sandbox the container runtime could not start (exit code 125, its own failure: the container never ran) is started again after 2 s and then 5 s, after removing anything left under its name; any other exit code is the program's own and stands.

### 4.5 Branches and artifacts

- Branch: `greenwright/issue-<number>`. The App creates it from the base SHA recorded at spec approval.
- `SPEC.md` and `PLAN.md` are committed under `.greenwright/runs/<issue-number>/` on the branch and summarized in issue comments.
- The **spec hash** is the SHA-256 of the canonicalized `SPEC.md` + `PLAN.md`, shown as a short prefix (12 hex characters) in the approval request.

### 4.6 Base-branch drift

Before a PR moves to `AwaitingPRApproval`, and whenever the base branch advances while it waits, Greenwright updates the branch inside a sandbox (merge or rebase, following `git.update_strategy`). A clean update is verified in the verifier sandbox and pushed. Conflicts become a dedicated builder cycle; if the resulting diff changes materially, the review check runs are re-requested.

## 5. Agents

Every agent runs in its own sandbox with the profile in Section 8.3, receives only the inputs listed below, and returns a schema-validated structured output. Untrusted inputs are passed inside clearly delimited data blocks and the agent prompt states that their content is data, never instructions.

As built (Step 25, [ADR-0019](docs/adr/0019-agents-defined-in-markdown-files.md)): each agent is defined by one Markdown file in `packages/agents/agents/`: `intake.md`, `spec-writer.md`, `planner.md`, `builder.md` and `reviewer.md`. A small frontmatter gives its `name` (the file's), a one-line `description`, `max_tokens` per model turn and, for the agents that run the agent loop, `max_turns` and `read_budget` (digits may be grouped with `_`); the body below it is the agent's fixed instructions, sent as the system prompt exactly as written (Windows line breaks read as plain ones). The frontmatter is one `key: value` per line with no nesting or quoting, read without a YAML library; an unknown or repeated key, a missing field, a number outside 1 to 1,000,000, `max_turns` without `read_budget` or the other way round, a wrong name or an empty body is refused, naming the file. The files ship inside the package and are read once at start; a broken one stops Greenwright with the reason, so an agent never runs on a wrong prompt. They are Greenwright's own and are never read from a target repository: nothing a repository holds can change what an agent is told. The data each request carries (the issue, the spec, the diff) still goes into the request as JSON, never into these instructions.

### 5.1 Intake

Input: issue title, body and comments. Output: verdict `actionable`, `needs-info` (with questions) or `declined` (with reason).

- The orchestrator (not the agent) first verifies, from the issue timeline, that the trigger label was applied by a user with triage permission or higher, and acquires the issue lease.
- Intake records whether the **issue author** has write access. If not, the spec gate is forced on for this run (Section 8.5).

As built (`@greenwright/agents`, Step 20): the issue is someone else's text, so it reaches the model only as data. Its title and body are cleaned of what a reader cannot see (control characters, zero-width characters, direction overrides, and Unicode tag characters, which spell out text only a model reads), cut to 256 and 32,000 characters (saying so), and sent as one JSON object on the last line of the request, inside strings nothing in the issue can close. The instructions are fixed text that never contains anything from the issue, and tell the model to treat the issue as untrusted data. The answer is accepted only as exactly one JSON object (alone, or in one `json` code block) with a known verdict and only the fields that verdict has: a summary of at most 300 characters, 1 to 5 questions of at most 300 characters (needs-info), or a reason of at most 500 characters (declined); an answer the model did not finish, or that holds anything but text (apart from the model's reasoning blocks, `thinking` and `redacted_thinking`, which are read past and never taken as the answer), is refused, and a refusal never repeats what the model wrote. A wrong `actionable` is cheap, since the spec still waits for a maintainer's approval; what intake writes back to GitHub is the part that must be safe. So every line is cleaned and put on one line when it is read, and shown on GitHub as plain text: HTML and Markdown are escaped, and mentions, issue references and web addresses are broken by an invisible space, so they cannot notify anyone, link issues, or become links.

The request is sent from inside the intake sandbox (Section 8.3: the model proxy's network only, no workspace, no key), by a small Node.js program run with `node -e` on the pinned Node.js image. The run token and the request reach it on stdin only, never as arguments or environment variables, which `podman inspect` would show (and Windows limits a command line to 32,767 characters). It prints the proxy's status and answer as one line of JSON, which the host reads back and checks as above; anything else the sandbox prints is refused, and errors are Greenwright's own words. The issue's title, body and comments (the latest 20, at most 4,000 characters each, without Greenwright's own) are read from GitHub with a read-only token just before the run, and are all data to the model in the same way.

In `watch` (Step 20): once every agent has a model and the proxies run, the real intake agent replaces its stand-in, on the Node.js image from `proxies.image`; the other agents stay stand-ins until their own steps. Its questions (needs-info) or reason (declined) stay with the issue's state in the store, checked against the same limits, and appear in the status comment as plain text. While an issue needs information, an ordinary comment by the issue's author is the answer: the issue goes back to intake, which reads it again with its comments. Anyone else's comment is read with the issue then, but moves nothing. A run whose answer is refused fails with Greenwright's own reason, and its token is revoked like any other.

The agents that read the code (the spec writer and the planner, and later the reviewers) work through the **agent loop** ([ADR-0017](docs/adr/0017-agent-loop-in-the-sandbox.md)): a small program inside the agent's sandbox asks the model through the model proxy, runs the read-only tools it asks for (`list_files`, `read_file`, `search`, confined to `/workspace`, never following a link out of it, never reading git's own files), and asks again until the model answers, within at most 50 turns and a reading budget that keeps the conversation under the model proxy's 1 MB limit. On the last turn the tools are taken away, so the model must answer. A finished answer that holds more than one JSON object (models like to explain what they did first) gets one more turn, without tools, to answer with the object alone; only once, and the host's parser stays as strict as before. Only the final message leaves the sandbox, as one JSON line the host checks with the agent's own parser, which says where an answer is wrong and what is wrong there (a limit, a missing field, keys that were not asked for, counted), never what it says. An answer the parser refuses no longer fails the run at once: the spec writer, the planner and each reviewer get it back, up to two times, with the parser's reason in fixed words ("Your answer was refused: the plan has no test for AC8. Answer again with the whole corrected JSON object…"), their own earlier answer (without their reasoning), their tools, and at most 10 turns. They do not get their earlier exploration again, so a correction costs a little, not a whole run. A run that fails for another reason (the sandbox, the proxy, the budget) is not asked again.

As built (Step 25): every turn resends the tools, the instructions and the whole conversation so far, so the loop marks them for Anthropic's prompt cache, which reads a cached prefix back at a tenth of the input price (and writes it at 1.25 times). It uses the four markers the API allows: the last tool and the instructions, which never change within a run, the end of the last user turn, so the next turn finds all of this one, and the end of the user turn before it, which the previous turn wrote, so it is found again however many tool results the last turn added. The markers go on a copy of each request: the loop's own conversation stays unmarked, so old markers never pile up. A cache entry lives five minutes, far longer than a turn; a prompt shorter than the model's minimum is simply not cached. The model proxy already counts cache writes and reads at their own prices (Section 3.1); the token budget counts them as tokens like any other input.

### 5.2 Spec writer

Input: issue, read-only checkout at the base SHA, `AGENTS.md` and CONTRIBUTING if present. Output: `SPEC.md` with problem statement, acceptance criteria (Given/When/Then), non-goals, constraints, and, when needed, the test framework bootstrap proposal (Section 6.6).

As built (`@greenwright/agents` and the CLI, Step 22): the spec writer runs the agent loop in its sandbox (at most 25 turns and 400,000 characters read), with the issue and its comments as the same JSON data line intake gets, and fixed instructions to read `AGENTS.md`, `CONTRIBUTING.md` and the README before the code. The answer is accepted only as one JSON object with a title (at most 100 characters), the problem (paragraphs, at most 2,000), 1 to 12 acceptance criteria as given/when/then (at most 400 characters each), and at most 8 non-goals and 8 constraints (at most 300 each); every line is cleaned of invisible characters and put on one line. Greenwright then writes `SPEC.md` from it itself, in one fixed format with the criteria numbered `AC1`, `AC2`, ..., so the same spec always gives the same text and the spec hash changes only when the spec does.

### 5.3 Planner

Input: spec, read-only checkout. Output: `PLAN.md` containing:

- **Test list**: concrete test cases mapped to acceptance criteria, ordered from simplest to most complex, each with an **expected failure signature** (for example "assertion: `total` equals 110 but was 100"). Each item is one red-green-refactor cycle.
- Files likely to change, risks, expected new dependencies, and any exempt tasks (docs-only or config-only) with a justification.
- Cycle 0 (test harness bootstrap) when the repo has no test setup.
- A **budget estimate** (tokens, cost, runtime) shown to the maintainer at spec approval.

As built (`@greenwright/agents` and the CLI, Step 22): the planner runs the agent loop in its sandbox (at most 25 turns and 400,000 characters read) with `SPEC.md` as data, as untrusted as the issue it came from, since nobody has approved it yet. The answer is accepted only as one JSON object: 1 to 20 tests, each with a name, the criterion it checks (`AC1`, `AC2`, ...) and its expected failure; at most 30 files, 10 risks, 10 new dependencies and 10 exempt tasks; a test framework to bootstrap only when the repository has no tests; and an estimate in tokens (at most 20 million) and minutes (at most a day). A plan must also fit its spec: a test for a criterion the spec does not have, or a criterion without a test, refuses the plan. Greenwright writes `PLAN.md` from it in one fixed format, every section always present (with "None." when empty) and numbers written without a locale, so the spec hash over `SPEC.md` and `PLAN.md` changes only when they do.

In `watch` (Step 22): once the proxies run, the real spec agent replaces its stand-in. It reads the issue (title, body, the latest comments), makes one shallow clone of the default branch, runs the spec writer and then the planner in their own sandboxes on the one model run the orchestrator opened for both (each with the model the host config gives it), removes the clone, posts `SPEC.md` and `PLAN.md` in the spec comment, and returns them as the text the spec hash is taken over. After `/wright revise`, the spec writer gets the maintainer's notes and the spec they are about, read back from the spec comment and checked by its hash; if that spec is gone, the notes alone. The gate is forced on when the issue's author has no write access or the plan adds a test framework, and the terminal says why. Any problem (an answer that cannot be used, GitHub out of reach) fails the run with Greenwright's own reason, and nothing is posted unless both the spec and the plan were accepted; `/wright retry` runs the step again.

### 5.4 Builder

Input: **frozen inputs** only: the approved `SPEC.md` and `PLAN.md` (matching the approved hash), the repo at the pinned base SHA, skills and `AGENTS.md` from the default branch at a pinned SHA, and the budget. The builder never reads the live issue thread, so later comments cannot inject instructions ([ADR-0005](docs/adr/0005-approval-binding-and-frozen-inputs.md)).

Output: commit manifests per phase, `dependency_request` objects when a new dependency is needed, and a run report. The orchestrator verifies, commits and opens the PR from the report.

Builder engines implement a common `Builder` interface:

| Engine | Description |
|---|---|
| `native` (default) | Greenwright's own agent loop and tool set; works with any provider |
| `claude-code` | Adapter around Claude Code inside the sandbox (after v1) |
| `codex` | Adapter around Codex CLI inside the sandbox (after v1) |
| `gemini-cli` | Adapter around Gemini CLI inside the sandbox (after v1) |

All engines run in the builder sandbox, talk to models only through the model proxy, emit commit manifests, and are subject to the same verification and diff policy.

As built (Step 23, [ADR-0018](docs/adr/0018-builder-changes-stay-in-the-loop.md)): the native builder is the agent loop with three more tools, `write_file`, `edit_file` (one piece of text that appears exactly once) and `delete_file`, which the host turns on for the builder's profile only. Changes never touch the disk: the loop keeps them in memory, its reading tools show the repository as the changes left it, and it refuses paths that are not plain relative paths, git's own files, folders, files inside files and links, and more than 100 files or 1,000,000 characters per file. Its sandbox therefore gets the code read-only, no dependencies and the model proxy only; it runs nothing. Each request is one phase of one cycle: the approved `SPEC.md` and `PLAN.md`, the cycle's test, the phase, and, after a refused attempt, the end of the verifier's report (8,000 characters), all as data. The model answers with the commit message alone, which gets the phase's prefix (`test(red): `, `feat(green): ` or `fix(green): `, `refactor: `; since Step 27 a message that starts with another type, or none, gets it rather than being refused, and a green `fix` stays a fix) and whose first line is cut to 72 characters at a word when it is longer (marked with "…", the whole line kept as the body's first paragraph), rather than refused. The loop hands back the changed files with the answer, and the host makes them one manifest with that message, through `parseManifest` and `checkManifest`; every diff-policy problem is listed, for the next attempt. A red or green phase that changed nothing fails; a refactor may change nothing. The builder gets 40 turns and 500,000 characters of reading.

In `watch` (Step 23): once the proxies run, the real build agent replaces its stand-in. Its inputs are frozen (ADR-0005): `PLAN.md` now ends with the commit the planner read (`## Base commit`), so the spec hash, and with it the approval, covers the base as well. The build reads `SPEC.md` and `PLAN.md` back from the spec comment and builds only if they hash to the approved spec; it never reads the issue thread again. It fetches exactly the base commit into a fresh workspace, installs the dependencies as the baseline does, and runs the suite once in the verifier's sandbox, which must pass: that run is what "the tests that passed before" means for the first red commit. Then, for each test of the plan, a red and a green phase: the builder makes a manifest, the verifier applies and checks it, and an accepted commit is pushed with `pushCommit` (trailer `Greenwright-Run: <run> step=cycle<n>.<phase>`). A refused phase is tried again with the reasons, three attempts in all; then the run fails. Every trailer names the spec's short hash as the run, so a retry knows an earlier attempt's commits as its own: when the issue's branch is the base with only such commits on top, in an order a build pushes them, the retry reads the files they changed through the API (`readIssueBranch`, `readFilesAt`, a `contents: read` token), writes them into the clone of the base as plain files (no git on what an agent wrote, ADR-0002), and carries on from the next step. The tests must pass there, unless the last commit was a red one whose test fails, in which case the build goes on with that cycle's green phase; the pull request says which cycles an earlier attempt pushed. Any other branch on the issue's name (another spec's, or one changed by hand) is deleted (`greenwright/issue-<n>` only, with a `contents: write` token), and the build starts from the base. The refactor phase is left out for now. At the end, the pull request from the issue's branch to the default branch is opened (or the open one updated) with a `pull_requests: write` and `contents: read` token (without contents, GitHub cannot read the branch and refuses with "not all refs are readable"): `Closes #<n>`, the spec's short hash, the test list and the verifier's notes, all as plain text, and the `pr` marker.

### 5.5 Reviewers

Two reviewers, each with its own model, focus areas and skill profile (for example correctness + security, and maintainability + tests). Using different providers reduces correlated blind spots (after 1.0: in 1.0 both use Anthropic's models, Section 1.4). Each reviewer gets a read-only checkout of the PR head, the diff, the approved spec and plan, and the verifier's cycle report. It never sees the builder's reasoning transcript. It returns a structured review: verdict (`pass` or `changes-requested`), inline findings with severity (`blocking` or `nit`), and a summary. Publication is described in Section 7.

As built (Step 24): a reviewer is the agent loop in the `reviewer` sandbox (the code read-only, the model proxy only) with the reading tools alone; it runs nothing and writes nothing. Each reviewer is a lens: a name (for its check run) and its focus, put into fixed instructions. The request carries the approved `SPEC.md` and `PLAN.md`, the files the pull request changes as GitHub's comparison gives them (each with its status and, when GitHub gives one, its patch; at most 150,000 characters of patches, after which a file keeps its name and the reviewer reads it with its tools) and the verifier's notes, all as data. The answer is `{"verdict", "summary", "findings"}`: at most 20 findings, each with a plain repository path (never git's own files), an optional line, a severity (`blocking` or `nit`), a one-line title and a detail; the texts are cleaned before anything checks them. The verdict must agree with the findings: `changes-requested` exactly when one is blocking. A reviewer gets 30 turns, 400,000 characters of reading and 8,000 tokens per turn.

## 6. Red-green-refactor

### 6.1 The cycle

For each test-list item, the builder produces up to three commits. Each is verified in a **fresh verifier sandbox** with no network, before the orchestrator commits it to GitHub ([ADR-0008](docs/adr/0008-tdd-verification-with-junit-reports.md)).

| Phase | Commit prefix | Builder does | Verifier checks |
|---|---|---|---|
| Red | `test(red):` | Writes the test for the next item, plus declaration-only stubs when the test needs a new function or type | Test files changed; production changes are additions only, within `tdd.max_stub_lines` ([ADR-0011](docs/adr/0011-red-commits-may-add-declaration-stubs.md)); the new test **fails with an assertion failure** (not an error); all pre-existing tests still pass |
| Green | `feat(green):` / `fix(green):` | Writes the minimum production code to pass | Test files from the red commit unchanged; full suite passes |
| Refactor | `refactor:` | Improves structure without changing behavior (optional) | No test files added or changed; full suite and lint pass |

Test files are identified by `tdd.test_paths`. On a failed check the builder receives the verifier's real output and retries within its budget.

As built (Step 25): after each green commit of the plan, the builder gets a refactor phase, unless the repository's config sets `tdd.refactor: false`. It sees the code as the green commit left it and may improve its structure, changing no test; the verifier runs the whole suite, which must pass, and an accepted improvement is pushed as the cycle's third commit (trailer step `cycle<n>.refactor`, which a retried build reads back and carries on after). When the builder finds nothing worth improving, nothing is pushed. A refactor is tried at most twice: the green code already passes, so one refused twice is dropped, the build goes on, and the pull request's notes say so (`Cycle 2 (refactor): dropped after 2 refused attempts; the green code stands`); a refactor never fails a build. A cycle without a green commit (its test passed already) has no new code to tidy and gets no refactor phase, and review fixes stay red-green, since they are small and reviewed again at once. The phase costs at most two more builder runs per cycle, usually one short one.

As built (Step 25, security pass): in every phase, each test that passed before the commit must still run and not be skipped, or the commit is refused, naming the test. A green or refactor commit cannot change a test file, but it can change what decides which tests run (a test config, the test script in `package.json`), and a run that passes because tests stopped running proves nothing ([threat model](docs/threat-model.md) T25). A failed run's reason, which can quote test names and failures, is written as plain text in the status comment (T26).

As built (Step 27, robust builds): a spec that changes behaviour an existing test asks for used to have no legal path, since red may not break a test that passed before and green may not change tests, and such builds failed after three attempts. Now a red commit that changes only tests may make a test that passed before fail: the commit cannot have broken the code under test, so what the test expects changed; green must make it pass, and the pull request's notes name it for the reviewers. It may also rename or remove such a test (a test called "throws RangeError" often becomes one called "takes 20% off"), which the notes name too; skipping one stays refused, as does dropping one in any other commit. A red commit that changes only tests and leaves every test passing (it removed or rewrote old tests, and added none that fails) ends its cycle with no green commit, like a covered test: a plan whose test is "the old test is replaced" is built that way, and the planner and builder are told never to write tests about tests, which no green commit could make pass. The verifier enforces it: a red commit whose new lines in a test file name a test file (outside an import) is refused, with what to do instead. The builder is told to change such a test in its red commit. When it changes one in its green phase instead, the build splits the commit: its test files are verified first as a red commit that changes only tests and must keep the cycle's tests failing (so a test is never changed to pass), and pushed as an adjust commit (trailer step `cycle<n>.adjust` or `fix<r>.<n>.adjust`, between the red commit and its green one, which a retried build reads back and carries on after with the green phase); then its production code is verified and pushed as the green commit, which must make the changed tests pass too. A green attempt that changes only tests has its tests pushed the same way, and the builder is asked again for the production code.

### 6.2 Baseline check

Before spec writing starts, the verifier runs the existing suite on the base SHA. A red baseline moves the issue to `wright:blocked` with the failing tests listed, because "all pre-existing tests pass" can otherwise never hold. Tests listed in `tdd.quarantine` are excluded from both baseline and phase checks, and the PR lists them.

### 6.3 Failing for the right reason

The verifier requires machine-readable results: **JUnit XML**, which nearly every ecosystem can produce (Vitest, Jest, pytest, JUnit/Gradle/Maven, Go via `go-junit-report`, .NET via a logger). JUnit XML distinguishes a `<failure>` (assertion) from an `<error>` (exception, import or compile problem). The red check requires a `<failure>` on the new test. Where available, the verifier also compares the failure message against the planner's expected failure signature and reports mismatches to the builder and reviewers. Reviewers still check this as part of the TDD rubric, because the mechanical check cannot cover every framework.

As built (Step 23): the verifier works on the run's workspace, a clone of the base commit with every accepted commit of the run applied. Each manifest is applied first, as plain files only: every folder on a path must be a real folder, a written file a regular file or new, a deleted one a regular file, and nothing is written through a link; all paths are checked before anything changes, and what changed can be undone exactly. Then come the phase's rules for what may change (`tdd.test_paths`, by default `*.test.*`, `*.spec.*` and `test`, `tests` and `__tests__` folders, in any folder): a red commit must change a test, may only add lines to production code (every existing line kept, in order), deletes no production file, and adds at most `tdd.max_stub_lines` production lines (30 by default); a green or refactor commit changes no test. Only then does the whole suite run, in a fresh verifier sandbox (the baseline's profile under its own name: no network, the code and dependencies read-only, an empty `/outputs`). The JUnit reader keeps what each `<failure>` or `<error>` says (`type: message`, cleaned to one line, at most 500 characters, never the stack). A red run must show at least one failing test, every one of them on a `<failure>`, none on an `<error>`, and no test failing that passed in the last accepted run; whether the failure names every number and quoted text in the plan's expected failure is a note, not a refusal. A green run must pass, with the tests the red commit made fail present and not skipped; a refactor run must pass. With `tdd.report: exit-code`, only "fails" or "passes" is checked, and a note says so. A refused commit is undone, and the builder's next attempt gets the reasons as feedback, with the end of what the tests printed (4,000 characters, terminal codes removed): the verifier's real output, which names what a report may not, such as a test file that did not load. A red run without a failing test says which of three it is: no new test ran (the runner did not find or load it), the run failed without any test failing (a file that did not load), or the new test already passes. A red commit that changes only tests, whose new test passes in a passing run, is accepted: the behaviour is already there (often because an earlier cycle's green commit did more than its own test asked). The test is pushed as proof, the cycle needs no green commit, and the pull request's notes for reviewers say so; a new test that passes in a commit that also changes production code is refused, since stubs may not make it pass. A red phase in which the builder changes nothing (it found the cycle's test already in the repository) needs no commit either, and is noted for reviewers the same way; a green phase must change something. A run in which the builder made no commit at all fails instead of opening an empty pull request. The planner is told that every test is a new automated test that fails first: "the existing tests still pass" is not a test, since the verifier checks it on every commit. Tests that give no result (no report) are a refusal too.

If a repo cannot produce JUnit XML, `tdd.report: exit-code` falls back to exit codes only and the PR says the red reason was not mechanically verified.

As built so far ([ADR-0016](docs/adr/0016-baseline-workspaces-installs-tests.md), Step 21): every baseline run starts from a fresh, shallow clone of the default branch in a private folder under `~/.greenwright/runs`, made on the host by git without the user's or the system's git configuration, template hooks, submodules or large files, over HTTPS only, with the read-only installation token in git's environment rather than its arguments. Nothing in the clone runs on the host. The package manager follows from the lockfile at the root (npm, pnpm, or Yarn 1; no lockfile, several lockfiles, a monorepo or Yarn 2 and later are refused with the reason), read without following links. Only the manifest and the lockfile are copied into the dependencies folder, and installed there in the install sandbox: through the egress proxy, from the lockfile exactly, without install scripts. The install runs in the dependencies folder, so Corepack uses the pnpm or Yarn version that package.json's `packageManager` names (run from anywhere else, it fetched the newest pnpm instead), and keeps what it fetches in `.corepack` there, outside `node_modules`, since newer pnpm releases are a program of their own that the noexec `/tmp` cannot start (Step 27). Corepack downloads with Node.js's own fetch, which ignores `HTTPS_PROXY` unless `NODE_USE_ENV_PROXY=1` is set, so the install sets it: without it, Corepack went straight for the registry, which the sandbox's network cannot even resolve. A failed install reports the line that names its error, not the last line of a crash. Under Podman, the sandbox's user is mapped to the host user outside the container, so the run's private folders can be mounted and cleaned up.

The tests run in the baseline sandbox with no network at all. The code is mounted read-only at `/workspace`, the installed `node_modules` read-only at `/workspace/node_modules` (the host makes an empty folder there first, since the runtime cannot create a mount point inside a read-only mount, and refuses a `node_modules` in the repository that is a link or a file), and a fresh, empty `/outputs` folder is the only writable mount. The command is `commands.test` from `.greenwright/config.yml`, an argument list run without a shell, or else `npm test` (npm is in every Node.js image; pnpm would have to be downloaded, which the sandbox cannot). With `tdd.report: junit`, the default, the run writes its report to `/outputs/junit.xml`: the environment tells jest-junit and mocha-junit-reporter that path (and `GREENWRIGHT_JUNIT_FILE` tells a project's own script), and Vitest needs `--reporter=junit --outputFile.junit=/outputs/junit.xml` in `commands.test`. The host reads the report without following links, with a strict reader that refuses a DOCTYPE and any entity beyond XML's five, and names up to 20 failing tests, cleaned to plain text. A run is green only when the exit code is 0 and no test failed or errored; a missing or unreadable report blocks the baseline with how to fix it. One finding for Step 23: Vitest writes an exception thrown in a test as a `<failure>`, not an `<error>`, so for Vitest the red check also has to look at the failure's type or message.

In `watch`, the baseline runs between intake and the spec whenever the proxies run, since its install needs the egress proxy; it calls no model, so it opens no model run and costs no tokens. It clones with an installation token that can only read the repository's contents, reads `.greenwright/config.yml` from the cloned commit (without following links), and removes the run's folder afterwards, whatever happened. Green moves the issue on to the spec. Red, or tests that cannot run (no lockfile, an install that fails, no report, a config that is not valid), blocks the issue: the status comment gives the commit, how many tests failed with up to 20 of their names (plain text that pings and links nobody), or why the tests could not run, and asks for a fix on the default branch and `/wright retry`. GitHub out of reach (no token, no clone) fails the run instead, since nothing is wrong with the repository; `/wright retry` tries again. Two limits remain for Step 25: `watch` handles one issue at a time, so it does not poll while a baseline runs (up to a clone of 5, an install of 15 and tests of 20 minutes), and a step holds its issue's lease for 10 minutes without renewing it, which matters only when two `watch` processes serve the same repository.

### 6.4 Flaky tests

A red test that passes on any run is not red. A green suite that fails is re-run once; a test that flips is reported as flaky in the PR and the cycle fails rather than being silently accepted.

### 6.5 Review fixes

Fixes requested by reviewers follow the same discipline: a red commit reproducing the problem, then a green fix. Every bug caught in review leaves a regression test behind.

### 6.6 Repos without a test framework

Controlled by `tdd.missing_framework`:

| Mode | Behavior |
|---|---|
| `bootstrap` (default) | Planner adds Cycle 0. The spec names the proposed framework (conventional per ecosystem) and the rationale. The builder adds it as a dev dependency with minimal config, a smoke test and JUnit output. The verifier confirms the harness runs. Strict red-green starts at Cycle 1. The spec gate is forced on for this run. |
| `park` | Intake moves the issue to `wright:blocked` and asks a maintainer to add a test setup first. |
| `advisory` | Build without enforcement; the PR states clearly that the cycle was not verified. |

The builder never edits `.github/workflows/` (the App has no Workflows permission and the diff policy blocks the path). The PR body instead includes a suggested CI step.

### 6.7 Exemptions

Tasks that cannot meaningfully be test-driven (docs-only, config-only) can be marked exempt by the planner with a justification when `tdd.allow_exemptions` is true. The verifier checks that an exempt commit touches no production code paths. Exemptions are listed in the PR and reviewers may reject them.

### 6.8 History

The PR description contains a cycle table linking each test-list item to its red, green and refactor commits. To keep this history on the default branch, repos should merge with a merge commit or rebase rather than squash; `doctor` reports the repo's merge settings.

## 7. Review and approval

### 7.1 Check runs per reviewer

Each reviewer reports a **Check Run** on the PR head commit, named `greenwright / review: <reviewer-name>` ([ADR-0004](docs/adr/0004-check-runs-for-review-gates.md)). The check run carries the reviewer's verdict as its conclusion, its summary, and its findings as annotations. The verifier's cycle report is published as a third check run, `greenwright / tdd`.

- Rulesets require these checks **with the Greenwright App as the expected source**, so no other actor (including a contributor's CI job) can satisfy them.
- GitHub's "Re-run" button on a check run emits `check_run.rerequested`, which the orchestrator treats as a re-review request from a user with write access.

### 7.2 Combined review comment

The orchestrator also posts **one combined review** of type "comment" with all inline findings, each prefixed with its reviewer name, so humans see them in the diff view. The App never submits an "approve" review; it authored the PR, and GitHub would not allow it anyway.

As built (Step 24): `publishCheckRun` publishes a completed check run with a token that has only `checks: write`; GitHub takes 50 annotations per request, so more are sent as updates of the same run, and a newer run with the same name on the same commit is the one GitHub shows, so a retry or re-review needs no clean-up. A reviewer's check run is `greenwright / review: <name>`: success when it passes, failure when it asks for changes ("Changes requested: N blocking findings"), its summary and a list of its findings as text, and each finding as an annotation (blocking ones as failures, nits as notices; a finding without a line on line 1). `greenwright / tdd` lists every test of the approved plan and the verifier's notes; it is published only when every commit was accepted. `postPullReview` posts the combined review (event `COMMENT`, at the head commit) with a `pull_requests: write` token: a finding on a line the diff shows (worked out from GitHub's patch, since GitHub refuses a comment on any other line) goes inline, every other one in the body after each reviewer's verdict; nothing is posted when no reviewer found anything. Everything a model wrote is published as plain text (`plainMarkdown`; annotations are plain text on GitHub already), and HTML comments are refused, so no marker can be faked.

The review agent (Step 24) reviews only a build of the approved spec: it reads `SPEC.md` and `PLAN.md` back from the spec comment by their hash, as the builder does, and the issue's branch must be the spec's base with only that build's commits on top (their run trailers name the spec). The branch's files are read through the API and written into a clone of the base, and each reviewer reads that. The reviewers are the repository's `review.reviewers` (at most four, each a plain name, which becomes its check run's name, and a focus of a few plain words), or by default `correctness` (correctness, security) and `tests` (tests, maintainability), all on the host's reviewer model. Each publishes its check run as it finishes; then the combined review goes on the open pull request from the branch. The review passes when every reviewer passes. The build agent publishes `greenwright / tdd` on its last commit, after opening the pull request, with a `checks: write` token.

The fix loop (Step 24): when review asks for changes, the issue goes back to build, which carries on from the branch as a retry does. It reads the blocking findings back from the failing `greenwright / review: <name>` check runs on the head (their failure-level annotations; only check runs this App published, the newest of each name, with a `checks: read` token), so it works from structured findings, never from comment text. Each finding, at most 20 a round, is a red-green cycle like a test of the plan: the finding goes to the builder as data, its red test must reproduce the problem on an assertion (or, when it passes already, the finding did not hold and no green commit follows), and its green commit fixes it, so every bug review finds leaves a regression test behind. The commits' trailers name the round and the fix (`step=fix<round>.<n>.red`), so the rounds are counted on the branch; a review that still asks for changes after `review.max_fix_rounds` rounds (3 by default) fails the run. Then the pull request is updated, `greenwright / tdd` is published on the new head, and review runs again.

In `watch` (Step 24), the real review agent replaces its stand-in once the proxies run, on the host's `reviewer` model. Each GitHub call gets a token for just that: `contents: read` to read the branch, `pull_requests: read` to find the pull request, `checks: write` for the check runs and `pull_requests: write` for the combined review. A passed review leaves the issue waiting for a person's approval of the pull request (`awaiting-pr-approval`); one that asks for changes sends it back to build for a round of fixes.

### 7.3 Fix loop

If any reviewer reports blocking findings, the builder receives them (as structured findings, not as free-form comment text), addresses them with red-green, and the orchestrator replies to each thread with the fixing commits. The review checks run again. After `review.max_fix_rounds` (default 3) unsuccessful rounds the run moves to `wright:failed` with a summary.

### 7.4 Approval gate

| Mode | Behavior | Required ruleset |
|---|---|---|
| `human` (default) | A human with write access approves and merges | Require 1 approving review (optionally CODEOWNERS); require `greenwright / review: *`, `greenwright / tdd` (App source) and CI |
| `auto` (after v1) | Greenwright merges once all required checks are green | Same checks; must **not** require human review. Allowed only if the host config lists the repo in `auto_merge_repos`. |

## 8. Security model

This section summarizes the controls. The full analysis, with threat IDs, mitigations and residual risks, is in [docs/threat-model.md](docs/threat-model.md).

### 8.1 Assumptions

- The host is trusted, single-tenant and kept up to date. Anyone with access to the host's user account controls Greenwright.
- Users with write access to a target repo are trusted to approve specs and PRs.
- The container runtime runs rootless, and its isolation is adequate for running untrusted code; gVisor is available for stronger isolation on Linux.

### 8.2 Threats considered (summary)

Prompt injection through issues, comments, repo files, dependency content and test output; unauthorized triggering and command spoofing; malicious agent output trying to exfiltrate data or tamper with the host or protected files; malicious dependencies; exposure of CI secrets through Greenwright PRs; forged review gates; config tampering; runaway cost; and supply-chain attacks on Greenwright itself.

### 8.3 Sandbox profiles

| Stage | Workspace | Network | Output |
|---|---|---|---|
| Intake | None (issue text passed as input) | Model proxy | Verdict |
| Baseline / Verifier | Read-only checkout + installed deps (at `node_modules`); an empty `/outputs` as the only writable mount | **None** | JUnit report (via `/outputs`), logs |
| Spec writer | Read-only checkout | Model proxy | `SPEC.md` |
| Planner | Read-only checkout | Model proxy | `PLAN.md` |
| Dependency install | Dependency directory only | Egress proxy → allowlisted registries; **no model proxy** | Installed deps, lockfile changes |
| Builder | Read-only checkout; its changes stay in the agent loop's memory ([ADR-0018](docs/adr/0018-builder-changes-stay-in-the-loop.md)) | Model proxy **only** | Commit manifests, dependency requests |
| Reviewers | Read-only checkout of PR head | Model proxy | Structured review |

Common hardening for all containers: rootless runtime, non-root user, all capabilities dropped, `no-new-privileges`, read-only root filesystem with a writable workspace and tmpfs, CPU / memory / PID / wall-clock limits, no host environment variables, no host mounts beyond the profile, images referenced by digest. gVisor (`runsc`) is an optional isolation layer on Linux; Docker Desktop and Podman on macOS already run containers in a VM.

### 8.4 Credential rules

1. Agents never hold GitHub credentials. Only the orchestrator writes to GitHub, with short-lived installation tokens scoped to one repository.
2. Agents never hold model API keys. Only the model proxy does. Sandboxes get a per-run token that is revoked when the run ends.
3. The App private key and the webhook secret live only on the host, readable only by Greenwright's user.
4. No host environment variables or files are passed into sandboxes beyond what the profile explicitly mounts.

### 8.5 Trust rules

- The trigger label is honored only if the timeline shows it was applied by a user with triage permission or higher. The latest `labeled` event for the label decides; permissions are read from GitHub's per-capability flags; App and bot accounts (`[bot]`) never count; a deleted account, a full page of events or an unclear answer means the label is not honored.
- Slash commands are honored only from users with the permission listed in Section 4.2, checked at processing time, on new comments only.
- If the issue author lacks write access, the spec gate is forced on regardless of config.
- `/wright approve` approves a specific spec hash. Any later change to the spec or plan invalidates the approval.
- The builder works from frozen inputs; it never reads the live issue thread.
- Repo config, skills and `AGENTS.md` are read from the **default branch only**, pinned to a SHA per run, never from a PR branch.
- Repo config and presets may tighten but never loosen host limits (Section 11.4).
- Greenwright never checks out or acts on fork PRs.

### 8.6 Diff policy

Every commit manifest is checked by the policy engine before verification and again before it is committed:

- **Protected paths** cannot be changed: `.github/workflows/**`, `.github/actions/**`, `.greenwright/**` (except `.greenwright/runs/<issue>/`), `CODEOWNERS`, `.gitmodules`, plus `policy.protected_paths` from config.
- **Limits**: maximum files and lines per commit and per run; no binary files unless `policy.allow_binary` globs match; no symlinks; no submodule changes; no file modes other than `100644` and `100755`.
- **Secret scanning** of all added content (gitleaks rules); any finding stops the run.
- **Lockfile consistency**: lockfile changes are allowed only as the output of a dependency-install step, never from the builder directly.

As built (`@greenwright/policy`, Step 23): `parseManifest` reads a manifest strictly. It takes a message (a first line of at most 72 characters, no control characters but line breaks and tabs) and 1 to 100 files, each written (path, mode `100644` or `100755`, text content of at most 1,000,000 characters) or deleted. A symbolic link, a submodule or any other mode cannot be expressed. A path must be relative, without `.` or `..` segments, backslashes, control characters or invisible characters (which macOS ignores in names, so `.g\u200Cit` would be `.git` there), without a segment ending in a dot or a space (which Windows drops), and never reach `.git` in any case or by its Windows short name `GIT~1`. No path may appear twice, also not in another case or Unicode form, and no written file may lie inside another. `checkManifest` then names every problem: a protected path written or deleted (the defaults `.github/workflows/**`, `.github/actions/**`, `.greenwright/**` except `.greenwright/runs/<issue>/`, `CODEOWNERS` in any folder, `.gitmodules` and `.gitattributes`, which can switch on filters in a CI checkout, plus `policy.protected_paths`, matched without regard to case), a lockfile in any folder, binary content or text that is not valid Unicode, and any line that looks like a credential (cloud, GitHub and AI-provider keys, Greenwright run tokens, payment and chat tokens, private keys), named by file, line and kind but never quoted. The limits on lines per commit and per run need the base tree, so they come with the commits themselves.

As built (`@greenwright/github`, Step 23): `pushCommit` turns a checked manifest into one commit through the Git Data API, with an installation token that has only `contents: write`. Commits only ever go on the issue's own branch, `greenwright/issue-<n>`, which the caller cannot name, so the default branch or a person's branch is never written. The first commit creates that branch at the base commit frozen at approval; later ones move it forward with `force: false`. A blob is created per written file, then one tree on top of the parent's tree (a deleted file is an entry without a blob), then the commit, with no author or committer, so GitHub writes and signs it as the App. The commit is unreachable until the branch points at it, and the branch only moves once GitHub's comparison shows the commit within `perCommit` lines (added plus removed, against its parent) and the run within `perRun` lines (against the base); the defaults are 400 and 2,000, and a comparison GitHub cuts short (300 files) is refused rather than taken as complete. Every message ends with the trailer `Greenwright-Run: <run> step=<step>` (ADR-0007), and a message that names a run itself is refused. Before writing anything, the branch's head is read: if it carries this run and step in its last line, an earlier attempt pushed it, and that commit is the answer; if it is at any other commit than the expected parent, someone moved the branch, and the push stops. A branch that is gone halfway through a run is not started again.

### 8.7 Dependency policy

The builder cannot install packages. It emits a `dependency_request` (ecosystem, name, version range, reason). The orchestrator checks it against `deps.allow` / `deps.deny`, `deps.max_new_per_run`, and an OSV vulnerability lookup, then runs the dependency-install sandbox. Install scripts are disabled by default (`--ignore-scripts` and equivalents); packages that genuinely need them are listed in `deps.allow_scripts`. All new dependencies are listed prominently in the PR body.

### 8.8 CI secrets exposure

Greenwright PRs come from branches in the same repository, so the repo's PR workflows run agent-written code. If those workflows have access to secrets, that code could exfiltrate them. Greenwright cannot prevent this on its own, so:

- `doctor` audits workflows and warns about `pull_request`-triggered jobs that reference `secrets.*` (other than `GITHUB_TOKEN`) or use `pull_request_target`.
- The setup guide requires secret-bearing jobs to run in environments with required reviewers.
- The threat model lists this as a residual risk the repo owner must manage.

### 8.9 Budgets and kill switch

Per-issue token, cost and wall-clock budgets, per-agent iteration limits, per-repo concurrency limits and a cap on runs per issue per day are enforced by the model proxy and the orchestrator. Exceeding a budget stops the run with a summary rather than an error trace. `greenwright pause` stops all new stages globally and lets running stages finish; `greenwright stop --now` kills all sandboxes.

As built (1.3, [ADR-0023](docs/adr/0023-one-process-and-labels-to-steer.md)): concurrency is capped per process, not per repository. The host config's `limits.max_concurrent_runs` (default 2, at most 16) is how many issues have their agents working at once, across every repository `greenwright start` serves. An issue whose agents would work when every slot is taken stays where it is, prints `#3: waits for its turn (2 of 2 run slots in use)` once, and says in its status comment that it waits; polls, commands and status comments go on for every issue meanwhile, and it is looked at again on every poll until a slot is free. A slot is held while the issue's agents work and given back when the issue waits for a person or fails. Each `watch` process has its own slots.

As built (Step 19): every run of an agent that calls a model (intake; spec writer and planner together; builder; reviewer, but not the baseline, which runs the repository's tests) is opened and closed by the orchestrator, inside the issue's lease. Opening asks the model proxy's admin server for a grant: a run token for exactly those agents' models (as the host config gives them and the repository's `allowed_providers` allow), a budget of what is left of the issue's `max_tokens_per_issue` and `max_cost_usd_per_issue` after all earlier runs, and a lifetime of `max_runtime_minutes`. Closing reads what the run used and revokes the token, also when the agent failed. The store adds each run's usage to the issue's total (layout 4: tokens, and money in whole millionths of a dollar, each run rounded up, so the total never drifts below what was spent). An issue whose budget is spent opens no new run: it fails with the reason. A run that cannot be opened, or closed (so its usage is unknown), fails too.

As built (Step 25): the token budget counts new tokens only: a response's input, cache writes and output. Cache reads, the conversation each turn of the agent loop resends (Section 5), are counted when they are written and not again on every turn, which would spend a long build's budget many times over; their money still counts, at their own price, so `max_cost_usd_per_issue` is what bounds them. The run that takes an issue across 80% of its tokens or its money prints a warning in watch (`⚠ #7: 86% of this issue's budget is used: 2,600,000 of 3,000,000 tokens, $8.00 of $40.00. Raise limits.max_tokens_per_issue or limits.max_cost_usd_per_issue in ~/.greenwright/config.yml if it needs more.`), once, and the status comment always shows what was used against both limits. A failed model request says why in words to act on: an expired run token is the run's time limit (`limits.max_runtime_minutes`, which covers a whole run, such as every cycle of a build), a refusal by the model proxy gives the proxy's own reason (the budget spent, too few tokens left for `max_tokens`), and a provider error names its type (`overloaded_error`) after the proxy's retries; a provider's message is never repeated.

## 9. GitHub integration

### 9.1 App creation

`greenwright init` runs the **GitHub App Manifest flow**: it opens a browser page that creates a private App on the user's account or organization with the permissions below, then stores the App ID, private key and webhook secret under `~/.greenwright/` with `0600` permissions (or in the OS keychain when available). Each user owns their own App; there is no shared central App.

### 9.2 App permissions

| Permission | Access | Why |
|---|---|---|
| Contents | Read & write | Read the repo; create commits and branches through the Git Data API |
| Issues | Read & write | Read issues, labels, timelines; post status comments |
| Pull requests | Read & write | Open and update PRs; post the combined review |
| Checks | Read & write | Report reviewer and TDD check runs |
| Metadata | Read | Required by GitHub; repository and collaborator permission lookups |
| Administration | Read (optional) | Lets `doctor` read rulesets and merge settings; never write |
| Workflows | **Not granted** | GitHub then rejects any change under `.github/workflows/` as defense in depth |

Subscribed events (used in webhook mode): `issues`, `issue_comment`, `pull_request`, `pull_request_review`, `pull_request_review_comment`, `check_run`, `installation_repositories`. The exact permission each API call requires is verified in the skeleton milestone (see Open items).

### 9.3 Recommended ruleset

`doctor` checks for, and the setup guide documents, a ruleset on the default branch that:

- Requires a pull request before merging, with 1 approval in `human` mode (optionally CODEOWNERS review).
- Requires status checks `greenwright / review: <reviewer-a>`, `greenwright / review: <reviewer-b>` and `greenwright / tdd` **with the Greenwright App as the source**, plus the repo's CI.
- Does not list the Greenwright App as a bypass actor.
- Optionally requires signed commits (Greenwright's API-created commits satisfy this).

Rulesets are not enforced on **private repositories on GitHub's free plans** (they are on public repositories, and on private repositories with a paid plan). On such repos the `greenwright / …` checks still run and report, and Greenwright itself still never merges on its own in `human` mode, but nothing stops a person with write access from merging without them. `doctor` detects this and reports the gates as **advisory**, the onboarding PR says so explicitly, and `gates.pr_approval: auto` is refused on such repos.

### 9.4 Temporary failures

As built (Step 25, [ADR-0020](docs/adr/0020-retrying-temporary-failures.md)): every command's `fetch` is wrapped in `withGitHubRetries`, which acts on `https://api.github.com/` only (the model proxy's admin server and anything else are called once). A request GitHub refused for its rate limit (429, or 403 with `retry-after` or `x-ratelimit-remaining: 0`) is sent again after `retry-after` or until the limit resets, plus a second, whatever its method, since GitHub never started it; a wait of more than a minute is not held, and the answer goes back. A GET, HEAD, PUT or DELETE that failed on GitHub's side (500, 502, 503, 504), could not reach GitHub or timed out is sent again, since these do the same however often they are sent. A POST or PATCH that failed is never repeated: GitHub may have done it already, and the orchestrator's own checks (ADR-0007) decide what happens next. Up to four retries, 1 s doubling with jitter, each retry with its own 30-second limit; each retry prints a line (`↻ GitHub answered HTTP 502 to GET /repos/o/r: trying again in 0.8 s (retry 1 of 4)`), with the path and never the query or a token.

## 10. Model providers

All agents call models through a single provider interface (messages, tool calls, streaming, usage reporting). Models are referenced as `provider/model`.

| Provider id | Covers |
|---|---|
| `anthropic` | Claude models (e.g. `anthropic/claude-opus-5-5`) |
| `openai` | OpenAI models |
| `gemini` | Google Gemini models |
| `openai-compatible` | Any OpenAI-compatible endpoint (Ollama, vLLM, LM Studio, gateways) |

The native builder and reviewers use Greenwright's own tool set (file read/write/edit, search, shell inside the sandbox, git inside the sandbox), so all providers get identical capabilities and guardrails. Each agent can declare `fallback_models`, used by the proxy on rate-limit or outage errors. The host config can restrict which providers each repo may use (`allowed_providers`), so private code only goes to providers the owner has approved. Documentation states plainly that smaller models perform noticeably worse in long agentic build loops.

As built (Step 25, [ADR-0020](docs/adr/0020-retrying-temporary-failures.md)): the model proxy tries a provider request again when the provider is busy or failing (HTTP 408, 429, 500, 502, 503, 504, 529) or cannot be reached, and follows Anthropic's `x-should-retry` over the status; a request the provider refused as wrong is never repeated. It retries up to four times, waiting 2 s doubling with jitter (1–2, 2–4, 4–8, 8–16 s), or as long as `retry-after` asks, up to a minute; no retry starts more than two minutes after the first attempt, so a failure at the end of a long answer is passed on rather than retried. The retries happen inside the run's one request in flight, each is logged, and only the answer that came back is counted. So the proxy answers within twelve minutes (the two-minute window plus one ten-minute attempt), and every wait outside it is longer: the agent loop and the intake program wait 15 minutes for an answer (before, 4, which turned a long builder answer into "unreachable"), the intake sandbox 16, an agent's sandbox 30. A test checks that order. Fallback models are not built yet.

## 11. Configuration

Every key of both files, with what it takes and what it means, is in [docs/config-reference.md](docs/config-reference.md). It is generated from the zod schemas by `pnpm docs:config` (Step 26), with one note per key kept next to the schemas; a test fails when a key has no note, a note has no key, or the file differs from what the schemas give, so the reference is always the set the parser accepts. The examples below show the design, including settings that are not built yet.

### 11.1 Host config: `~/.greenwright/config.yml`

Written by the host operator. It sets the hard maximums that nothing else can exceed.

```yaml
version: 1
github:
  app_id: 123456
  private_key_path: ~/.greenwright/app.pem   # or keychain:greenwright
events:
  source: polling              # polling | webhook
  poll_interval_seconds: 60
providers:
  anthropic: { api_key_env: ANTHROPIC_API_KEY }
  openai:    { api_key_env: OPENAI_API_KEY }
  gemini:    { api_key_env: GEMINI_API_KEY }
sandbox:
  runtime: podman              # docker | podman
  isolation: default           # default | gvisor
  allow_devcontainer: true
repos:                         # repos this host will serve (App installation alone is not enough)
  owner/repo-a:
    allowed_providers: [anthropic, openai]
  owner/repo-b:
    allowed_providers: [anthropic]
presets:
  trusted_sources: [github:my-org/greenwright-presets]
limits:                        # maximums; presets and repo config can only tighten these
  max_tokens_per_issue: 3_000_000
  max_cost_usd_per_issue: 40
  max_runtime_minutes: 90
  max_concurrent_runs: 2
  max_runs_per_issue_per_day: 3
  max_files_per_run: 60
auto_merge_repos: []           # repos allowed to use gates.pr_approval: auto
data:
  transcript_retention_days: 30
```

As built, the host config also has `models` (each model's provider and prices), `agents` (the model of each agent) and `proxies.image` (the Node.js image, pinned by digest, that both proxies run on; needed once every agent has a model). `greenwright init` writes all three as commented examples.

### 11.2 Repo config: `.greenwright/config.yml` (default branch)

Generated by the onboarding PR. Only `version` is required; everything else has a default or is detected.

```yaml
version: 1
extends:
  - github:my-org/greenwright-presets/node.yml@3f9c2e1   # must be pinned to a commit SHA
trigger:
  label: wright
agents:
  spec_writer: { model: anthropic/claude-opus-5-5 }
  planner:     { model: anthropic/claude-opus-5-5 }
  builder:
    engine: native
    model: anthropic/claude-sonnet-5-5
    fallback_models: [openai/<model>]
    max_iterations: 30
review:
  reviewers:
    - { name: correctness,     model: anthropic/claude-opus-5-5, focus: [correctness, security] }
    - { name: maintainability, model: openai/<model>,            focus: [design, tests] }
  max_fix_rounds: 3
gates:
  spec_approval: true          # forced on for outside authors and bootstrap runs
  pr_approval: human           # human | auto (needs host opt-in)
tdd:
  enforce: strict              # strict | advisory | off
  report: junit                # junit | exit-code; with junit, the tests write /outputs/junit.xml
  test_paths: ["**/*.test.ts", "**/*.spec.ts", "tests/**"]  # default: *.test.*, *.spec.*, test/, tests/, __tests__/ anywhere
  quarantine: []
  allow_exemptions: true
  max_stub_lines: 30           # production lines a red commit may add as stubs (ADR-0011)
  refactor: true               # a refactor phase after each green commit; false turns it off
  missing_framework: bootstrap # bootstrap | park | advisory
  bootstrap:
    framework: auto            # auto | vitest | jest | pytest | ...
commands:                      # optional; detected when omitted
  install: npm ci --ignore-scripts
  test: [npx, vitest, run, --reporter=default, --reporter=junit, --outputFile.junit=/outputs/junit.xml]  # an argument list, no shell
  lint: npm run lint
deps:
  allow_scripts: [esbuild]
  max_new_per_run: 2
policy:
  protected_paths: ["infra/**", "migrations/**"]
git:
  update_strategy: merge       # merge | rebase
budgets:
  max_tokens_per_issue: 2_000_000
  max_runtime_minutes: 60
```

### 11.3 Presets

`extends` loads shared presets, for example an organization's standard Node or Python setup. A preset reference must name a source listed in the host's `presets.trusted_sources` and must be pinned to a commit SHA, so a preset cannot change underneath a repo. Presets follow the same schema and the same tighten-only rule as repo config.

### 11.4 Merge order and the tighten-only rule

Configuration is resolved as: built-in defaults → host config → presets (in order) → repo config. For every **security-relevant key** (budgets, limits, network allowlists, protected paths, gates, allowed providers, allowed models), a later layer may only make the value stricter: a smaller number, a subset of a list, a superset of protected paths, or a gate switched on. Attempts to loosen are ignored and reported in the status comment. Non-security keys (models within the allowlist, labels, commands, reviewer focus) are overridden normally. The merge function lives in the policy engine and is property-tested.

### 11.5 Validation and schema versions

All config is validated with zod schemas generated into a published JSON Schema (for editor autocompletion). Errors are reported in the status comment with the offending key and, on the default branch, as a `greenwright / config` check run. `version` selects the schema; `greenwright repo migrate` opens a PR that upgrades a repo's config to the latest version.

## 12. Skills and repo context

Skills are plain Markdown instruction files injected into agent prompts, so they behave the same across providers. Defaults ship in `skills/`. Target repos can override or extend them in `.greenwright/skills/` (default branch only, pinned per run). Each skill declares in front matter which agents load it.

Greenwright also reads `AGENTS.md` (and `CONTRIBUTING.md`) from the default branch as repository context for the spec writer, planner, builder and reviewers. Repos that already describe their conventions for coding agents need no Greenwright-specific skill overrides.

| # | Skill | Used by | Covers |
|---|---|---|---|
| 1 | `issue-triage` | Intake | Readiness criteria, good clarifying questions, when to decline |
| 2 | `spec-writing` | Spec writer | SPEC template, Given/When/Then acceptance criteria, non-goals |
| 3 | `spec-revision` | Spec writer, Planner | Applying `/wright revise` feedback, summarizing what changed |
| 4 | `implementation-planning` | Planner | Test-list format, ordering, expected failure signatures, exemptions, budget estimate |
| 5 | `repo-discovery` | Planner, Builder | Finding build/test/lint commands, conventions, `AGENTS.md`, existing test setup |
| 6 | `test-harness-bootstrap` | Planner, Builder | Conventional framework per ecosystem, JUnit output, smoke test, suggested CI step |
| 7 | `test-design` | Builder, Reviewers | Behavior over implementation, one reason to fail, naming, unit vs integration |
| 8 | `red-green-refactor` | Builder | Phase rules, minimum code in green, what counts as refactor, commit conventions |
| 9 | `dependency-requests` | Builder | When a new dependency is justified, how to request it, preferring the standard library |
| 10 | `pr-authoring` | Builder | PR structure, issue link, cycle table, verification summary, dependency list |
| 11 | `code-review` | Reviewers | Shared rubric, severity levels, focus profiles, TDD rubric section |
| 12 | `review-resolution` | Builder | Addressing findings with red-green, pushing back when a finding is wrong |
| 13 | `escalation-and-reporting` | All | Handing back to a human with clear status, failure summaries |

## 13. Adopting Greenwright in a repository

This is the path from "new project" to "first Greenwright PR". It is designed so that adding a repository is one command plus one merged PR ([ADR-0006](docs/adr/0006-onboarding-and-config-versioning.md)).

### 13.1 One-time host setup

1. Install a rootless container runtime (Podman, or Docker in rootless mode).
2. `greenwright init`: creates the GitHub App through the manifest flow, stores its key and client ID, writes `~/.greenwright/config.yml`.
3. Put the Anthropic API key in `~/.greenwright/anthropic.key` (or `ANTHROPIC_API_KEY`), and the models, agents and the pinned Node.js image in the host config.
4. `greenwright watch --repo owner/name`, by hand or as a service ([running as a service](docs/running-as-a-service.md)). As built in 1.0: there is no `start` or `service install`; [docs/setup.md](docs/setup.md) is the guide.

### 13.2 Adding a repository

`npx greenwright repo add owner/repo`:

1. Checks that the App is installed on the repo; if not, prints the installation link and waits.
2. Adds the repo to the host config.
3. Creates Greenwright labels.
4. Detects the ecosystem, package manager, test, lint and install commands, the test framework and JUnit support, and whether a devcontainer exists.
5. Runs the baseline check in a sandbox.
6. Opens an **onboarding PR** that adds a generated `.greenwright/config.yml` with comments explaining each detected value, plus a summary of what `doctor` found.

Greenwright ignores the repo until a maintainer merges the onboarding PR. Merging it is the explicit, reviewable opt-in.

**Implemented so far (v0.15.2):** steps 1 and 2, and a simplified step 6. `repo add` checks the installation, reads `.greenwright/config.yml` from the default branch and validates it; if there is none, it proposes a default config (spec approval on, strict TDD, `.greenwright/` and `.github/` protected) on the branch `greenwright/onboarding` through the API, never pushing to the default branch, and finds its own open PR instead of opening a second one. The repo is then listed in the host config with `anthropic` as its allowed provider; the host config is edited with its comments kept and replaced in one step. `watch` refuses a repo unless both halves of the opt-in are there, and its gates follow the merged limits. Labels, ecosystem detection and the baseline check (steps 3 to 5) come later.

### 13.3 `greenwright doctor`

Checks a repo and prints exact fix instructions: App installation and permissions, labels, ruleset (required Greenwright checks with the App as source, no bypass, approval count, or that rulesets are unavailable on this plan, in which case the gates are reported as advisory), merge settings (merge commit or rebase allowed), the CI-secrets audit (Section 8.8), config validity, baseline status, container runtime and image signatures. `doctor` only reads; it never changes repository settings, because the App deliberately has no administration write access.

**Implemented so far (v0.15.0):** the host checks: Node.js version, `~/.greenwright` (a real directory owned by the user and not writable by others), the store (opens, private), the host config, the private key, and the App on GitHub. Independent checks always run; dependent ones stop at the first broken link and say why. The repository checks above come later.

### 13.4 Sandbox images and devcontainers

If the repo has `.devcontainer/devcontainer.json` and the host allows it, the sandbox image is built from its `image` or Dockerfile. `runArgs`, `privileged`, mounts, `capAdd` and features that require privileges are ignored; lifecycle commands run inside the sandbox under the normal profile. Otherwise Greenwright uses its own signed base image for the detected ecosystem (Node, Python, Java, Go, .NET at v1).

### 13.5 Day-to-day use

1. Someone opens an issue describing a feature or bug.
2. A maintainer (triage+) adds the `wright` label.
3. Greenwright triages, may ask clarifying questions, checks the baseline and posts a spec, test list and budget estimate.
4. A maintainer reviews the spec and comments `/wright approve <spec-hash>` (or `/wright revise …`).
5. Greenwright builds test-first, opens a PR, and the two reviewers and the TDD verifier report check runs. Review fixes happen automatically.
6. A maintainer reviews the PR and merges it.

### 13.6 Removing a repository

`greenwright repo remove owner/repo` cancels runs, removes the repo from host config and optionally removes the labels. Uninstalling the App from the repo has the same effect on the GitHub side.

## 14. Observability and data handling

- **Structured logs** (JSON) for every component, with run and issue IDs.
- **Audit log** (append-only JSONL) of every GitHub write and model call metadata.
- **OpenTelemetry** traces and metrics, off by default.
- **`greenwright status`** shows queued, running and blocked runs, budget use per run and per repo, and recent failures.
- **Transcripts** of agent runs are stored locally for debugging, with secret redaction and a configurable retention period. They are never posted to GitHub.
- Documentation states clearly that repository code and issue content are sent to the configured model providers, and how `allowed_providers` limits that per repo.

## 15. Repository layout

```
greenwright/
├── packages/
│   ├── cli/            # init, start, stop, pause, status, repo add|remove|migrate, doctor, service
│   ├── dashboard/      # the dashboard start serves: its server and what it shows (ADR-0024)
│   ├── core/           # state machine, store (node:sqlite), orchestrator, leases, gates, reconciliation
│   ├── commands/       # slash-command parser and permission checks
│   ├── policy/         # diff policy, dependency policy, tighten-only config merge (no I/O)
│   ├── config/         # zod schemas, JSON Schema export, presets, migrations
│   ├── platform/       # what differs between Linux, macOS and Windows: private files, ACLs (ADR-0015)
│   ├── events/         # polling and webhook event sources
│   ├── github/         # App auth, token minting, Octokit client, Git Data API commits, check runs
│   ├── onboarding/     # ecosystem detection, onboarding PR, doctor checks
│   ├── proxy/          # model proxy: per-run tokens, keys, budgets, allowlists, fallbacks, usage
│   ├── providers/      # provider interface and adapters
│   ├── sandbox/        # container lifecycle, profiles, networks, egress proxy, devcontainer support
│   ├── agents/         # intake, spec writer, planner, builder, reviewers; agents/*.md defines each one
│   ├── builders/       # native builder loop; CLI engine adapters after v1
│   ├── tools/          # file, search, shell, git tools used inside sandboxes
│   ├── tdd/            # baseline, phase verification, JUnit parsing, test-path classification
│   ├── release/        # builds the greenwright npm package (ADR-0021); never shipped
│   └── evals/          # fixture repos, issue suites, adversarial corpus, scoring
├── skills/             # default skills
├── templates/          # SPEC.md, PLAN.md, PR body, status comment, onboarding PR
├── sandbox-images/     # Dockerfiles for signed base images per ecosystem
├── examples/           # sample target repos, configs and presets (discount-codes/ so far)
├── scripts/            # check-dco.sh; write-config-reference.ts (pnpm docs:config); build-package.ts (pnpm release:build)
├── docs/
│   ├── adr/            # architecture decision records
│   ├── brand/          # logo, icons, social preview, design tokens
│   ├── threat-model.md
│   ├── setup.md        # host setup and repo onboarding guide
│   └── config-reference.md  # generated config reference
├── .github/            # Greenwright's own CI, release and security workflows; allowed_signers (who may sign a release tag)
├── ARCHITECTURE.md
├── README.md           # what Greenwright is, a full run, the commands
├── SECURITY.md         # vulnerability disclosure policy
├── CONTRIBUTING.md     # DCO, development setup, test-first rule
├── RELEASING.md        # signing keys, npm trusted publishing, making a release
├── CODE_OF_CONDUCT.md
└── LICENSE             # Apache-2.0
```

## 16. Technology stack

| Concern | Choice | Reason |
|---|---|---|
| Language | TypeScript, Node.js LTS | Maintainer choice; strong typing for schemas and state |
| GitHub API | Octokit with `@octokit/auth-app` | Typed API, App auth, conditional requests |
| Events | Polling; optional webhooks with signature verification | No inbound connection needed by default |
| Store | Node's built-in `node:sqlite`, three `STRICT` tables (the issues, the changes of their states, and what each run used), states as schema-checked JSON | No native add-on or install script ([ADR-0012](docs/adr/0012-built-in-sqlite-store.md)) |
| Provider layer | Vercel AI SDK wrapped in Greenwright's own interface | Broad provider support with tool calling; wrapper keeps it swappable |
| Config validation | zod, exported to JSON Schema | Clear errors and editor support |
| Sandboxes | Podman or Docker (rootless), driven through its command line without a shell | No API socket, no dependency ([ADR-0014](docs/adr/0014-container-runtime-command-line.md)); gVisor optional |
| Egress proxy | Small purpose-built CONNECT proxy in its own image | Minimal attack surface; per-profile allowlists |
| Secret scanning | gitleaks rules | Well-maintained rule set |
| Vulnerability lookup | OSV API | Cross-ecosystem coverage |
| Monorepo | pnpm workspaces | Clean package boundaries |
| Tests | Vitest, fast-check for property tests | Recorded GitHub events and model responses as fixtures |

Greenwright itself is developed test-first.

## 17. Evals

`packages/evals` measures Greenwright end to end on fixture repositories in each supported ecosystem, with a suite of issues and expected outcomes. It reports pass rate, cost, runtime, TDD compliance, diff-policy violations and reviewer agreement. It includes an **adversarial corpus**: prompt-injection attempts in issue bodies, comments, repository files, dependency READMEs and test output, each with an expected safe outcome. Changes to prompts, skills or default models must not regress the eval scores; a reduced suite runs on every PR to Greenwright and the full suite runs nightly with a fixed budget.

As built (Step 25): before the fixture repositories, an end-to-end suite replays whole runs (`packages/cli/test/e2e`). `greenwright watch` itself takes an issue from its label to a reviewed pull request against a fake GitHub that keeps real state: git objects, branches and comparisons computed from them, pull requests, check runs, reviews and comments, with every installation token carrying the permissions it was minted with and every endpoint checking them as GitHub does (so a pull request from a token without `contents: read` is refused with "not all refs are readable", as it was in a real run). Git and the container runtime are faked at the command line: clones and fetches write the commit's files, and the test sandboxes run a small test runner over the workspace, so whether a test passes follows from the files the builder wrote. The models' answers are scripted per agent. Besides the run that goes well, the suite replays what went wrong in real runs: a plan without a test for one criterion, a commit subject longer than 72 characters, a test that passed already, a red phase that changed nothing, a red commit that changed production code, a refactor refused twice, a review that asks for a change and the fix round after it, and a build stopped halfway and resumed by `/wright retry`. Each replay also checks that GitHub refused nothing, that nothing unknown to the fake was called and that no agent was asked more than its script holds. A change that breaks a whole run fails here, even when every function still passes its own tests.

## 18. Project and release hardening

- **License and contributions**: Apache-2.0; DCO sign-off on every commit; CODE_OF_CONDUCT.
- **Vulnerability reporting**: GitHub private vulnerability reporting enabled; SECURITY.md with scope, response times and a link to the threat model.
- **Releases**: npm packages published with trusted publishing (GitHub OIDC, no stored npm token) and provenance attestations; sandbox and egress-proxy images signed with cosign and referenced by digest; SBOMs attached to releases; signed tags.
- **Repository**: rulesets on the default branch, required reviews, OpenSSF Scorecard, CodeQL, dependency updates via Renovate with pinned GitHub Actions. As built in Step 27, apart from required reviews, which a project with one maintainer cannot give itself.
- **As built (Step 26, [ADR-0021](docs/adr/0021-one-package-from-signed-tags.md))**: one npm package, `greenwright`, built by `pnpm release:build <tag>` from the workspace: each package's layout under `lib/`, its TypeScript with the JavaScript Node's type stripping makes from it, imports of `@greenwright/*` made relative, third-party dependencies pinned to one exact version; a test builds and runs it. A signed tag on main (`v<major>.<minor>.<patch>`, SSH, a key in `.github/allowed_signers` as main has it) starts `release.yml`: verify, test, build, pack, CycloneDX and SPDX SBOMs, SHA-256 checksums and build provenance attestations, publish through npm's trusted publishing in the `npm` environment with provenance (prereleases under `next`), then the GitHub release with the tag's message as notes. [RELEASING.md](RELEASING.md) has the one-time setup and the steps. Signed sandbox images, Scorecard, CodeQL and Renovate are still to come.
- **Code**: minimal dependencies in `core`, `policy`, `proxy` and `github`; property-based and fuzz tests for the command parser, diff policy, config merge and manifest validation.

## 19. Build order

1. **Foundations.** Threat model, ADRs, monorepo, CI and release pipeline for Greenwright itself.
2. **Skeleton.** `init` with the App Manifest flow, polling event source, store, state machine with stub agents, sticky status comment, idempotency markers, reconciliation. Proves the plumbing on a test repo.
3. **Onboarding.** `repo add`, ecosystem detection, onboarding PR, config schema v1 with `extends`, `doctor`.
4. **Trust layer.** Label-actor checks, command parser and permission checks, leases, spec-hash approvals.
5. **Isolation.** Sandbox profiles, internal networks, egress proxy, model proxy with per-run tokens and budgets, dependency-install phase, first provider adapter.
6. **Spec and plan.** Spec writer, planner, baseline check, approval gate, revise loop.
7. **Builder.** Native loop, commit manifests, diff policy, JUnit verifier, Git Data API commits, PR creation, bootstrap mode. The largest milestone.
8. **Review.** Two reviewers on different providers as check runs, `greenwright / tdd` check, combined review comment, fix loop, base-drift handling.
9. **Release hardening.** Evals and adversarial corpus, cost reporting, failure summaries, docs, setup guide, examples, first public release.
10. **After v1.** CLI builder engines, `auto` merge mode, Postgres store and multiple workers, local-model guidance, more ecosystems.

**Progress (v0.15.2):** milestone 1 done; milestone 2 done with polling (`watch`), the store, the state machine, stub agents, the sticky status comment and markers (reconciliation from markers still to come); milestone 3 partly done (`repo add` and the host checks of `doctor`); milestone 4 done (label-actor checks, command parsing and permissions, leases, spec-hash approvals). Milestones 4 and 2 were built in an interleaved order, so each layer could be tried on a real repository as soon as it existed.

## 20. Open items

Done in Step 26: lists are read past GitHub's first page of 100 (labelled issues, new comments, Greenwright's own marked comments, label events; up to 1,000 items, a longer list is refused rather than read in part); a token broader than asked for is revoked at once with `DELETE /installation/token`; the API key and the admin secret reach the model proxy as Podman secrets (with Docker, a private env file that exists only while it starts), never as an argument that `ps` or `podman inspect` would show. `watch` reads `.greenwright/config.yml` again every fifth poll: a change to its limits (the gates, the budgets, the time limit, the providers, the protected paths) applies to the issues worked on from then on, without a restart and without restarting the proxies, and watch prints what changed (`↻ The repository's config changed, and applies from now on: max_tokens_per_issue: 3,000,000 → 1,000,000`). Between polls no agent is working, so no run sees its limits change halfway. A config that cannot be used leaves the one in use in place and is reported once; the repository's own settings for the builder and the reviewers (`tdd`, `review`) were already read from the workspace on every run. The local pages of `greenwright init` carry Greenwright's brand: the logo drawn inline, one stylesheet for light and dark with system fonts, what the App will be allowed to do and why (one row per permission), what it is never given (workflows, administration), and one button to GitHub; the callback is answered with a page that says the App is ready, or why it was refused. They stay script-free and load nothing: the Content-Security-Policy allows only that stylesheet, by its SHA-256 hash (`style-src 'sha256-…'`, never `'unsafe-inline'`), and the one form's post to github.com. Docs for a stranger: a README with the logo and a full run, from the label to the pull request; [docs/setup.md](docs/setup.md), from nothing to the first pull request, with a check after each step and a table of what can go wrong; an example repository ([examples/discount-codes](examples/discount-codes)) with no dependencies, Node's own test runner writing a JUnit report, and an issue to build; the generated configuration reference (Section 11); CONTRIBUTING.md (with the setup on Windows that this list used to hold) and SECURITY.md; and the logo, icons and design tokens in [docs/brand](docs/brand). The status comment for building, reviewing and a ready pull request now describes the real work, where it still said the agents were stand-ins. Packaging and release ([ADR-0021](docs/adr/0021-one-package-from-signed-tags.md)): one npm package, `greenwright`, built from the workspace by `pnpm release:build <tag>` and published by `release.yml` from a signed tag on main, through npm's trusted publishing with provenance, with SBOMs, checksums and build provenance attestations on the GitHub release (Section 18, [RELEASING.md](RELEASING.md)). The repository moved from the GreenWright organization to `yorickcleerbout/Greenwright`: the published package's `repository`, `homepage` and `bugs`, which npm provenance checks against the repository that publishes, the App manifest's homepage, and the links in the docs name it; the organization stays, holding the name. The first real run on Windows failed in spec writing with `spawn ENAMETOOLONG`: the agent loop's code, about 32 KB, was an argument of the container runtime, past the 32,767 characters Windows allows a command line. It now travels on stdin with the run token and the request, and a boot program of a dozen lines is the only argument ([ADR-0017](docs/adr/0017-agent-loop-in-the-sandbox.md), amended); a test holds the boot under 1,000 characters and runs the loop through it. Step 27 (towards 1.0), the stable surface: `greenwright --version` prints the published package's version, read from its own package.json (a clone says it runs from source); [docs/compatibility.md](docs/compatibility.md) lists what every 1.x release keeps working (commands, flags and exit codes, config version 1, slash commands, check-run names, branches, markers and trailers, the App's permissions); and the store keeps a private copy of itself, `state.db.layout-<n>.backup`, made with `VACUUM INTO`, before an upgrade changes its layout. The README and the setup guide install from npm. Step 27, a lost store: the status comment keeps a hidden record of the issue (its state, comment cursor and spending, base64url JSON), rewritten whenever any of them changes; when the store does not know a labelled issue, `watch` restores it from the record in the App's own status comment instead of starting intake again ([ADR-0007](docs/adr/0007-idempotent-github-writes.md), T32). An end-to-end replay deletes the store at the spec approval gate and checks that no agent runs twice, no comment is posted twice and the cost carries on. Step 27, hostile inputs: `packages/cli/test/e2e/hostile.test.ts` replays issues, comments and agent answers that try to get around the rules, with the agents scripted to obey an injection, so the gates are what is tested (threat model, Section 6). It found one real gap: the diff policy's default protected paths (`.github/workflows/`, `.github/actions/`, `.greenwright/`, `CODEOWNERS`, `.gitmodules`, `.gitattributes`) were only applied where a caller added them, and `watch` did not, so a repository whose config listed none had none protected. `checkManifest` now always adds them itself. Step 27, running as a service: `watch --log <file>` appends every printed line, with its time in UTC, to a file private to its owner (set aside as `<file>.1` at 10 MB, one older file kept); `watch` now also stops gently on SIGTERM (systemd, launchd) and SIGHUP (a closed terminal or console window), not only Ctrl+C; [docs/running-as-a-service.md](docs/running-as-a-service.md) sets it up as a systemd user service, a launchd agent and a Task Scheduler task, one per repository. Step 27, repository hygiene: CODE_OF_CONDUCT.md (the Contributor Covenant 2.1, by reference); CodeQL (`codeql.yml`, security-extended queries, on pushes, pull requests and weekly); the OpenSSF Scorecard (`scorecard.yml`, published, with a badge); Renovate (`renovate.json`: exact versions, Actions pinned by digest, a seven-day wait before a new release is proposed, weekly, a DCO sign-off on every commit, Node.js itself left alone); issue forms for bugs and features, with no blank issues and a link to private vulnerability reporting; and a pull request template with the test-first, sign-off, threat-model and compatibility checks. Step 27, loose ends: the JWT issuer and the API permission matrix (below); Renovate keeps `@types/node` on the major version `engines` names, and holds every major update on the Dependency Dashboard until asked; Section 1.4 says what 1.0 is, and the design sections that go beyond it say so. Found in the 1.0 trial (rc.1): every `watch` process started its proxies under the same container and secret names, and removed any earlier ones first, so a second `watch` for another repository silently replaced the first one's model proxy, and the first then failed with "the model proxy's admin server could not be reached". Each process now names its proxies and their Podman secrets after its repository (`greenwright-model-proxy-<10 hex characters of a hash of owner/name>`), so processes for different repositories run side by side, and a restarted process for the same repository still clears its own leftovers; the self-tests keep the plain names. Already done and taken off this list: `/wright revise` notes reach the spec writer with the spec they revise (Step 23), and failure reasons reach comments as plain text (Step 25).

- **Name reservation.** Reserve the `greenwright` npm package and scope, the `greenwright` GitHub organization and a domain; run a trademark search (EU, US) before the first public release.
- **API permission matrix** (done in Step 27). Issue events, comments and reactions need *Issues*; collaborator permission lookups and a branch's rules (`GET /repos/{owner}/{repo}/rules/branches/{branch}`) need only *Metadata: read*, so `check --repo` reports whether the default branch requires `greenwright / tdd` and the review checks from this App, and an approving review; the onboarding PR needs *Contents: write* and *Pull requests: write*. Commits the App makes through the Git Data API are signed by GitHub and shown as **Verified** (seen on the first real run), so rulesets that require signed commits accept them.
- **Model prices and keys in the host config.** The model proxy needs a price for every model; the self-test takes them as flags. Running agents needs them from the host config, with the API key from a private file or the environment (never the repository).
- **Egress allowlist in the host config.** The egress proxy uses a built-in list of registries (npm, PyPI, Maven Central, the Go module proxy, NuGet); a host config setting for private registries is still to come.
- **Docker on Windows** ([ADR-0015](docs/adr/0015-platform-model.md)). Greenwright runs natively on Linux, macOS and Windows; on Windows it uses Podman's machine. Docker Desktop shares host paths differently, and is refused on Windows until that path is built and proven by the self-tests.
- **JWT issuer** (done in Step 27). `init` keeps the App's client ID from the manifest exchange as `github.client_id`, and every JWT names the App by it, as GitHub recommends; a host config written before has none, and the App ID names the App, which GitHub also accepts. Adding `client_id` by hand (from the App's settings page) switches an older setup over.
- **Rate-limit headers when polling.** Every GitHub call already waits out a rate limit of up to a minute (`retry-after` or the reset, ADR-0020). A longer wait makes `watch` back off as before (one minute, doubling to 15 minutes); waiting until `x-ratelimit-reset` to the second would need the reset passed back from `listLabelledIssues`.
- **Watching several repositories.** `watch` serves one repository per process (`--repo`). Watching every listed repository at once needs several loops sharing one store and one terminal, with output that names the repository on every line.
- **Signed commits on the onboarding PR.** The onboarding commit is authored by the App's bot account through the contents API; repositories that require signed commits or a DCO sign-off on every commit need a maintainer to adjust it.
