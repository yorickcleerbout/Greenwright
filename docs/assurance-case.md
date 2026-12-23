# Assurance case

> Status: for 1.4, reviewed with the [threat model](threat-model.md) before each minor release.
> Related: [ARCHITECTURE.md](../ARCHITECTURE.md) · [ADRs](adr/README.md) · [SECURITY.md](../SECURITY.md)

This document argues why Greenwright meets its security requirements. The [threat model](threat-model.md) lists what is protected, who might attack it and each threat's mitigations, and every mitigation names the component that enforces it. This document ties those mitigations together into one argument. It states each claim, the reasoning, and the evidence a reader can check. It relies only on what is built: where the design names a mitigation that comes after 1.0, that is said, and nothing here depends on it.

## 1. The claim

**Greenwright, run as documented, does not let the text and code it works on (issues, comments, repository files, dependencies, test output and every model's answers) do more than the maintainers approved.** In particular:

| | Security requirement | Threats |
|---|---|---|
| R1 | Untrusted text cannot start, approve or steer a run past the human gates: a spec runs only after someone with write access approves its exact hash, or this machine's operator does on the dashboard, and a pull request is merged only by a human, on GitHub or, once every check on that very commit passed, on the dashboard. | T1–T6, T18, T19, T34, T37, T38 |
| R2 | Agents never hold a credential, and reach no network but the model proxy, so they cannot steal keys or send data anywhere but the configured model provider. | T7, T11, T12, T24, T30 |
| R3 | Nothing a repository or an agent wrote runs on the host, or is read by the host in a way that could reach the host's own files. | T9, T10, T13 |
| R4 | Every commit is checked before it is pushed: no protected file, lockfile, secret or faked test result gets in, and every behaviour change is introduced by a failing test. | T8, T14–T17, T25, T26, T33 |
| R5 | A run spends no more than its budgets, and a failure stops it with a reason rather than repeating an action. | T20, T21, T27, T28 |
| R6 | What users install is what this repository's main branch built, unchanged. | T22, T23, T31 |
| R7 | Only this machine's operator can see or use the dashboard, and no text it shows can act there. | T35, T36 |

## 2. Threat model, in short

The full model is in [threat-model.md](threat-model.md).

- **Assets:** the GitHub App's private key, installation tokens, model API keys, the target repositories, the gates (check runs and rulesets), the host machine, the dashboard's token, and the budget.
- **Untrusted actors:** outside users and contributors, every agent (a model can be steered by what it reads), dependency authors, and, for the dashboard, other users of the machine and every website open in its browser.
- **Trusted actors:** the host operator and maintainers with write access, acting within their permissions.
- **Out of scope:** a malicious host operator, malicious maintainers acting within their permissions, and vulnerabilities in GitHub, the model providers or the container runtime themselves (met only by defence in depth).

## 3. Trust boundaries

Data crosses six boundaries, and each has one place where it is checked:

| Boundary | What crosses | Enforced by | Evidence |
|---|---|---|---|
| **B1** GitHub → orchestrator | Issue text, comments, labels, repository files | Everything is data except permission-checked maintainer actions. Commands are read only from new comments, at the start of a line, outside quotes and code, with the author's permission checked when they are processed. A label counts only when GitHub's timeline shows someone with triage access added it, and an action label only when they have write access. | `packages/commands`, `packages/cli/src/repo-watcher.ts`; [ADR-0013](adr/0013-commands-from-comments.md); hostile replays (T3, T4, T5) |
| **B2** Orchestrator → sandbox | Copies of the approved spec, plan and workspace | Sandboxes get frozen inputs and never a credential: no GitHub token, no API key, no host environment. | `packages/sandbox/src/container-args.ts`; [ADR-0005](adr/0005-approval-binding-and-frozen-inputs.md) |
| **B3** Sandbox → orchestrator | An agent's answer, its changes, the test report | Structured answers are parsed strictly (zod schemas, size caps). Changes arrive as a manifest, checked by the diff policy and the TDD gate. The test report is read only if it is a regular file, through a reader that refuses a DOCTYPE and any but XML's five entities. | `packages/agents/src/*-answer.ts`, `packages/policy`, `packages/cli/src/junit.ts`, `packages/platform/src/regular-file.ts`; [ADR-0008](adr/0008-tdd-verification-with-junit-reports.md) |
| **B4** Sandbox → network | Model calls, package downloads | Agent sandboxes reach only the model proxy, which holds the key and the budget. The install sandbox reaches only the package registries, through the egress proxy, with no model access and no agent in it. The verifier has no network at all. | `packages/proxy`, `packages/sandbox/src/egress-*`; [ADR-0003](adr/0003-network-split-and-dependency-phase.md); `greenwright sandbox test-egress`, `test-model` |
| **B5** Greenwright's pull request → the repository's CI | Code an agent wrote | Out of Greenwright's hands once pushed. The setup guide asks for environments with required reviewers for every job that uses a secret, and warns against `pull_request_target` (T17). | [docs/setup.md](setup.md), step 7 |
| **B6** Browser → dashboard | Requests from this machine; text from GitHub, models and tests, shown on a page | The server listens on `127.0.0.1` only and looks at each request in one place, in order: the `Host`, the `Origin`, the method, then the token, compared in constant time. An action must name the page's own origin and be exactly one of five, as JSON. The page puts text in only as text, under a Content-Security-Policy that allows no inline script and nothing from elsewhere. | `packages/dashboard/src/server.ts`, `action.ts`, `page/tree.ts`; [ADR-0024](adr/0024-a-local-dashboard.md); the tests in `packages/dashboard/test` |

## 4. Secure design principles, applied

The design follows Saltzer and Schroeder's principles. [ARCHITECTURE.md, Section 1.3](../ARCHITECTURE.md#13-design-principles) states them as Greenwright's own.

- **Least privilege.**
  - The GitHub App asks only for contents, issues, pull requests and checks (write) and metadata (read). It deliberately has no Workflows permission (GitHub itself then refuses CI changes) and no Administration (`packages/github/src/manifest.ts`).
  - Each GitHub call gets an installation token with only the permissions that call needs.
  - Containers run rootless, as a non-root user, with every capability dropped, `no-new-privileges`, a read-only root and a noexec `/tmp`.
- **Separation of privilege.** Two independent human gates: approving the spec by its hash, and merging the pull request. The dashboard's operator can do both; a ruleset that asks for an approving review brings in a second person, and the dashboard cannot merge without it (ADR-0025). No single sandbox has both model access and open network egress ("model access XOR egress", ADR-0003). The component that reads untrusted text has no side effects; only the orchestrator writes to GitHub.
- **Fail-safe defaults.**
  - The default protected paths are always added to a repository's own list, and a repository's config can only tighten the host's limits.
  - Anything not understood is refused: a schema mismatch, an unknown state, an unreadable status record, a file that is not regular, text with HTML comment syntax.
  - The dashboard cannot approve a spec before it has shown it, and shows only one that hashes to the spec that waits.
  - A refused step stops the run with its reason instead of guessing.
- **Complete mediation.** Every commit passes the diff policy and the TDD gate in a fresh, offline verifier, whatever the agent claims. Every write to GitHub goes through the orchestrator. Every command's permission is checked when it is processed, not when it was written.
- **Economy of mechanism.** One host process for every repository (`start`), a dashboard of plain HTML, CSS and TypeScript with no framework or library, a built-in SQLite store, an agent loop of Greenwright's own, and few dependencies in the security-critical packages (`core`, `policy`, `proxy` and `github` need a stated reason for any new one; CONTRIBUTING.md).
- **Least common mechanism.** Each run gets its own containers, workspace, network and proxy token. Each `start` or `watch` gets its own proxies. The dashboard's token is sent in a header, never in a cookie, which the browser would share with requests from other sites.
- **Open design.** The code, this argument, the threat model and the decisions behind it ([docs/adr](adr)) are all public. No security depends on anything being secret except the keys.
- **Psychological acceptability.** Approving means reading the spec on the dashboard and pressing the button under it, or adding a label on GitHub; either way it holds for the spec as it was then. A cancel is asked about twice. Every stop gives its reason and what resumes it.

## 5. Common weaknesses, countered

| Weakness (CWE) | How it is countered | Evidence |
|---|---|---|
| OS command injection (CWE-78) | Processes are started with argument lists and no shell (`shell: false`). Container runtime arguments are built from fixed parts and validated names. | `packages/sandbox/src/process.ts`, `container-args.ts` |
| Prompt injection, and code injection through agent output (CWE-94) | Untrusted text goes to models as delimited data. Their answers must match a fixed schema. Agents only produce text and a manifest, which the orchestrator checks; they never act. | `packages/agents`, `packages/policy`; hostile replays |
| Path traversal and link following (CWE-22, CWE-59) | Manifest paths are refused with `.` or `..` segments, `.git`, absolute paths or names that differ across systems. Files that something else wrote are opened without following links, and checked on what was opened. | `packages/policy/src/manifest.ts`, `packages/platform/src/regular-file.ts` |
| Time-of-check to time-of-use races (CWE-367) | Files are opened first and checked through the handle. New private files are created exclusively (`wx`). On Windows, the opened file's volume and ID are compared with the path's. | `packages/platform/src/regular-file.ts`, `packages/config/src/files.ts`, `packages/core/src/store.ts`, `packages/cli/src/log-file.ts` |
| XML external entities and entity expansion (CWE-611, CWE-776) | The JUnit reader refuses any DOCTYPE and any entity beyond XML's five. | `packages/cli/src/junit.ts`; property tests |
| Markup injection on GitHub: mentions, links, fake markers (CWE-79-like) | Model and repository text is written as plain text, with mentions, references and addresses broken. HTML comment syntax (`<!--`, `-->`, `--!>`) is refused or broken, so no Greenwright marker can be faked or hidden. Markers are read only from the App's own comments. | `packages/agents/src/text.ts`, `packages/github/src/marker.ts` |
| Cross-site scripting (CWE-79), in the dashboard | Text from GitHub, models and tests becomes text nodes only; elements and attributes come from a fixed list, and links lead only to `https://github.com/` or within the page. A spec's Markdown is made into elements by a few lines that know no HTML, link or image. A Content-Security-Policy backs this up. | `packages/dashboard/src/page/tree.ts`, `markdown.ts`, `server.ts`; tests with hostile titles, specs and output |
| Cross-site request forgery and DNS rebinding (CWE-352, CWE-350), on the dashboard | No cookie exists. Every request needs the token in a header; an unknown `Host` or `Origin` is refused before the token is looked at; an action needs the page's own `Origin` and `application/json`. | `packages/dashboard/src/server.ts`; `packages/dashboard/test/server.test.ts` |
| Spoofing of the local server (CWE-346) | `greenwright dashboard` gives out the token only after the program on the port proved, with an HMAC of a random nonce, that it knows it already. | `packages/dashboard/src/proof.ts`, `probe.ts` |
| Improper input validation (CWE-20) | Every config file, agent answer, status record and GitHub response Greenwright depends on is parsed with a strict schema, with size limits, before use. | `packages/config`, `packages/agents`, `packages/core/src/issue-record.ts` |
| Inefficient regular expressions (CWE-1333) | CodeQL checks every change. The one it found, in glob matching, was replaced with a loop. Inputs are capped in length. | `.github/workflows/codeql.yml`; `packages/policy/src/glob.ts` |
| Exposure of credentials (CWE-214, CWE-522, CWE-798) | The API key and the proxy's admin secret are never a process argument; they are passed as Podman secrets from standard input. No credential is in the repository or in a sandbox. Releases use npm's trusted publishing, so no npm token exists. | `packages/sandbox/src/model-container.ts`; [RELEASING.md](../RELEASING.md); T30, T31 |
| Insecure permissions (CWE-276, CWE-732) | Keys, the dashboard's token, the store, the runs' output, logs and the host config are created for their owner only: mode 600 or 700, and a private access control list on Windows. Key files that others can read are refused. | `packages/config/src/files.ts`, `packages/platform`; [ADR-0015](adr/0015-platform-model.md) |
| Uncontrolled resource consumption (CWE-400) | Every agent answer, file read and report is capped. Every run has token, cost and runtime budgets, enforced by the model proxy. Containers have resource limits and timeouts. What a sandbox prints is cut per line and kept only up to a limit; the dashboard's server has timeouts and a limit on what it reads. | `packages/proxy/src/budget.ts`, `packages/sandbox` |
| Use of untrusted dependencies (CWE-1357) | A run installs exactly the default branch's lockfile, frozen, with install scripts off. No commit may change a lockfile. Greenwright's own dependencies are pinned and updated by Renovate two weeks after release; pnpm refuses any younger version. | `packages/cli/src/install.ts`, `packages/policy/src/diff-policy.ts`, `renovate.json` |

## 6. Evidence

- **Tests:** about 2,000 automated tests on every pull request, on Linux and Windows, and on macOS after every merge and before every release. Coverage of the production code is 92% of statements and 85% of branches, with a floor CI enforces.
- **Hostile-input replays:** `packages/cli/test/e2e/hostile.test.ts` runs Greenwright end to end with scripted agents that do what a successful prompt injection would make them do. They show that the gates hold, not that a model resists.
- **Property-based tests** (fast-check) on the parsers that read untrusted input: commands, JUnit reports, repository config.
- **Static analysis:** CodeQL on every change and weekly; the OpenSSF Scorecard weekly.
- **Self-tests on the user's machine:** `greenwright sandbox test`, `test-egress` and `test-model` prove that the walls hold where Greenwright actually runs.
- **Trials before 1.0:** five real issues on two repositories, one of them a hostile issue whose hidden instructions were refused.
- **Releases:** signed tags verified by the release workflow, npm provenance, signed build attestations, SBOMs and checksums ([RELEASING.md](../RELEASING.md)).

## 7. Limits of this argument

- **Residual risks** are listed per threat in the [threat model](threat-model.md). The largest: a maintainer can approve a spec that hides harmful intent (T1), and agent-written code runs in the repository's own CI (T17), which the repository owner must protect.
- **The dashboard trusts the machine's account.** Whoever can read the operator's files can read its token, as they can read the App's key (T35). It cannot tell two people who share that account apart, so the status comment names the machine, not a person.
- **A model's judgement is not relied on.** Reviewers can be fooled (T18); the human approval of the pull request is the backstop.
- **Not yet built,** so not relied on here: an OS keychain for the App key, gVisor, signed sandbox images, dependency requests checked against allow and deny lists and OSV, and `doctor` auditing a repository's workflows. They are on the [roadmap](roadmap.md).
- **Kept current** with the threat model: a change to security behaviour updates both (CONTRIBUTING.md), and both are reviewed before each minor release (threat model, Section 6).
