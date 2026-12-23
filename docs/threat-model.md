# Threat model

> Status: v1, reviewed for every change up to 1.4, the dashboard included (ADR-0024); what each mitigation relies on is argued in the [assurance case](assurance-case.md)
> Scope: the `greenwright` host process, its sandboxes, its GitHub App, and the target repositories it operates on.
> Related: [ARCHITECTURE.md](../ARCHITECTURE.md) Section 8 · [ADRs](adr/README.md)

This document lists what Greenwright protects, who might attack it, where the trust boundaries are, and how each threat is mitigated. Every mitigation names the component that enforces it, so the list can be turned into tests. Threats are numbered (`T1` …) so issues, PRs and eval cases can reference them.

## 1. Assets

| Asset | Where it lives | Why it matters |
|---|---|---|
| GitHub App private key | Host, `~/.greenwright/` (`0600`; the OS keychain comes after 1.0) | Mints tokens for every repo the App is installed on |
| Installation tokens | Orchestrator memory only | Write access to code, issues, PRs and checks |
| Model provider API keys | Model proxy (host) | Direct financial cost; access to provider accounts |
| Dashboard token (from 1.4) | Host, `~/.greenwright/dashboard.token`, private like the App key | Lets its holder see every run and approve, revise, retry or cancel it (ADR-0024), and merge a pull request that passed every check (ADR-0025) |
| Target repository code and history | GitHub; sandbox workspaces | Integrity of the user's software; confidentiality for private repos |
| CI secrets of target repos | GitHub Actions | Deploy credentials, cloud access |
| Review and approval gates | Check runs, rulesets | The guarantee that a human and two reviewers saw the change |
| Host machine | User's machine or server | Everything above, plus the user's other data |
| Budget | Model proxy accounting | Runaway cost is a direct harm |

## 2. Actors

| Actor | Trust | Capabilities |
|---|---|---|
| Host operator | Trusted | Controls the host, host config and App |
| Maintainer (write+) | Trusted | Approves specs and PRs, issues commands, changes default-branch config |
| Triager (triage) | Partially trusted | Can apply the trigger label |
| Outside contributor / public user | Untrusted | Opens issues, comments, opens fork PRs |
| Agent (any model) | Untrusted | Produces text, tool calls and code that may be adversarial due to injection or model error |
| Dependency authors | Untrusted | Ship code that runs at install and test time |
| Model providers | Trusted for availability, limited trust for confidentiality | Receive prompts containing repo code and issue content |

## 3. Trust boundaries

```
 [GitHub: issues, comments, repo files]  ──untrusted data──▶  orchestrator (host, trusted)
                                                              │  validates structured output
                                                              │  enforces policy, writes to GitHub
                                                              ▼
 [sandbox: agent / verifier / installer]  ◀──frozen inputs──  sandbox manager
        │                    │
        └─▶ model proxy      └─▶ egress proxy (install sandbox only)
            (per-run token)      (registry allowlist)
```

- **B1** GitHub content → orchestrator: everything except permission-checked maintainer actions is data.
- **B2** Orchestrator → sandbox: sandboxes receive copies of inputs, never credentials.
- **B3** Sandbox → orchestrator: outputs are schema-validated, size-capped and policy-checked.
- **B4** Sandbox → network: only the model proxy or the egress proxy, never both.
- **B5** Greenwright PR → target repo CI: agent-written code runs in the repo's CI.
- **B6** Browser → dashboard (from 1.4, ADR-0024): `greenwright start` listens on `127.0.0.1`; every request needs the dashboard token, and what the page shows from GitHub, models and repositories is data, never markup.

## 4. Threats and mitigations

### Injection and authorization

| ID | Threat | Mitigations (enforced by) | Residual risk |
|---|---|---|---|
| T1 | Prompt injection in issue body or comments steers an agent | Untrusted text passed as delimited data (agents); intake output is a fixed schema (orchestrator); spec gate forced on when the author lacks write access (orchestrator); builder works from frozen approved inputs only (ADR-0005); agents have no side effects (architecture) | A maintainer may approve a spec that hides malicious intent; the spec is short and human-readable to reduce this |
| T2 | Prompt injection through repo files, dependency content or test output | Same output validation and diff policy apply regardless of source (policy engine); builder cannot install packages or reach the internet (sandbox profile); adversarial eval corpus (evals) | Injected instructions may still degrade output quality; reviewers and human review are the backstop |
| T3 | Unauthorized user triggers Greenwright | Label honored only if the timeline shows a triage+ actor (orchestrator); repo must be in host config and onboarding PR merged (double opt-in) | A compromised triager account can start runs, bounded by budgets |
| T4 | Command spoofing (edited comments, quoted commands, commands on fork PRs) | Only new comments parsed; strict line-start parsing outside quotes and code; permission checked at processing time; fork PRs ignored (commands module) | None known |
| T34 | An action label (`wright:approve`, `wright:revise`, `wright:retry`, `wright:cancel`) added by someone who may not steer the run, or one that approves a spec its adder never saw (ADR-0023) | The adder, read from the issue's events, needs write permission, checked when the label is carried out; a label the App added is never an action; each label event is handled once (a label cursor in the store and the status record, moved before the label is removed); `wright:approve` approves only the spec whose comment last changed before the label was added, both times as GitHub gives them; state labels are never read as instructions | Anyone with triage permission can add an action label; it is refused, and the refusal shows in the status comment and the log |
| T35 | Another user of the machine, or a web page open in its browser, uses the dashboard (ADR-0024): reads the runs, or approves, retries or cancels one; through a forged request from another site, or a website whose name points at `127.0.0.1` (DNS rebinding) | Listens on `127.0.0.1` only, with no setting to widen it; every request needs the token, private like the App key, sent in an `Authorization` header (never a cookie, so another site's requests do not carry it) and compared in constant time; a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` is refused before the token is checked; a request that changes anything must name the dashboard's own origin, be `application/json` (which no form can send), hold at most 16 KiB, and be exactly one of five actions; the token reaches the browser after `#`, which is never sent to a server; `greenwright dashboard` prints that address only once the program on the port has proved, by an HMAC of a random nonce, that it knows the token, so one that took the port while Greenwright was off never gets it; the token is never in a log or a process's arguments (dashboard server) | Anyone who can read the operator's files can read the token, as they can the App key (T22) |
| T36 | Text that strangers or models wrote (an issue title, a comment, an agent's output, a test name) runs as script in the dashboard, and acts with its token (ADR-0024) | The page inserts such text only as text (`textContent`), never as HTML; a spec's Markdown becomes elements through a few lines of its own that know no HTML, link or image and show those as written; what a sandbox prints is cleaned of control characters, cut and counted before it is kept, and its stage and kind are checked against a fixed list when it is read back; a Content-Security-Policy of `default-src 'self'` with no inline script, no `eval` and `frame-ancestors 'none'`; every file comes from the package; links are built from repository names and numbers, to `https://github.com/` only (dashboard page) | A browser bug that breaks the CSP |
| T37 | An action from the dashboard does what its operator did not see: approves a spec that changed after the page showed it, or acts twice (ADR-0024) | The page shows the spec and plan only when they hash to the spec that waits, and cannot approve before it has them; an approval and a revision name that whole hash and are refused if the spec has changed; the page sends an action once until it is answered, and asks twice before a cancel; actions go through the same state machine as labels and commands, so one that does not fit the issue's state is refused; each is recorded in the status comment with the host's name (orchestrator) | None known |
| T38 | A merge from the dashboard brings in what nobody read or what was not checked: a commit pushed after the page showed the pull request, one a check failed on, or one that skips the rules of the branch (ADR-0025) | Only an action from the page merges, never an agent, a label, a comment or a timer; it names the whole hash of the commit the page showed, which Greenwright compares and GitHub checks again as it merges; right before, every check on that commit must have passed, required or not, with `greenwright / tdd` from the App itself among them, and GitHub must say that the branch's rules are met; it is asked twice, and a commit pushed meanwhile takes the question away; what GitHub refuses is not tried another way; only the issue's own branch into the default branch (orchestrator, dashboard page) | The page links to the changes but cannot know that they were read; the operator alone decides unless the ruleset asks for a review |
| T5 | Spec changed after approval (TOCTOU) | Approval names a spec hash; any change invalidates it; builder receives the hashed artifacts (orchestrator, ADR-0005) | None known |
| T6 | Approval or review gate forged by another actor | Check runs required with the App as source via rulesets (ADR-0004); `doctor` verifies the ruleset | Repos that skip the ruleset, and private repos on GitHub's free plans (where rulesets are not enforced), are unprotected: anyone with write access can merge without the checks. `doctor` reports the gates as advisory and `auto` merge is refused there |

### Sandbox, host and exfiltration

| ID | Threat | Mitigations (enforced by) | Residual risk |
|---|---|---|---|
| T7 | Agent-written code exfiltrates data over the network | Builder and reviewers reach only the model proxy; verifier has no network; install sandbox has registry egress but no model access and no agent in the loop (ADR-0003) | Data can still flow to the configured model provider, which is by design; `allowed_providers` limits which |
| T8 | Malicious or typosquatted dependency | Builder cannot install; no commit may change a lockfile, so a run uses exactly the default branch's dependencies, installed from the lockfile with install scripts off (policy engine, install sandbox). Dependency requests checked against allow/deny lists, a per-run cap and OSV come after 1.0 | A legitimate-looking malicious package can pass checks; human PR review is the backstop |
| T9 | Host compromise through git (hooks, filters, submodules, symlinks) | Host never checks out or runs git on untrusted trees; sandboxes emit commit manifests; commits created through the API (ADR-0002) | None known |
| T10 | Container escape | Rootless runtime, non-root user, no capabilities, `no-new-privileges`, read-only root, resource limits, images by digest (sandbox manager); gVisor comes after 1.0 | Kernel or runtime vulnerabilities; mitigated by keeping the host patched |
| T11 | Credential theft from inside a sandbox | No GitHub tokens or provider keys in sandboxes; no host env vars; per-run proxy token revoked at end of run (sandbox manager, proxy) | A per-run proxy token can be misused during its own run, within that run's budget |
| T12 | One run interferes with another (budget theft, shared workspace) | Per-run tokens and budgets; one container and workspace per run; separate networks per run (proxy, sandbox manager) | None known |
| T13 | Builder fakes test results | Verification happens in a separate, fresh, offline sandbox that the builder cannot influence; JUnit report parsed by the verifier (ADR-0008). The report comes out only through a fresh, empty `/outputs` folder; the host reads it without following links, with a strict reader that refuses a DOCTYPE and any entity beyond XML's five, and cleans test names to plain text before they reach a status comment (ADR-0016) | Tests that assert nothing meaningful; reviewers check test quality |

### Repository integrity

| ID | Threat | Mitigations (enforced by) | Residual risk |
|---|---|---|---|
| T14 | Agent modifies workflows, Greenwright config, CODEOWNERS or other protected files | Diff policy protected paths (policy engine), the defaults always added by `checkManifest` itself (Step 27: until then `watch` passed only the configs' lists, so a repository whose config listed none had none protected; found by the hostile-input replays); App lacks Workflows permission (GitHub) | Repo-specific sensitive paths must be added to `policy.protected_paths` |
| T15 | Agent commits secrets | Secret scanning on all manifests before commit (policy engine) | Secrets that do not match any rule |
| T16 | Config tampering via a PR or a preset to loosen limits | Config and skills read from the default branch only, pinned per run; presets must be SHA-pinned and from trusted sources; tighten-only merge (policy engine, ADR-0006) | A maintainer can loosen repo config within host maximums, by design |
| T17 | Exposure of target-repo CI secrets through agent-written code in Greenwright PRs | The setup guide asks for environments with required reviewers for every secret-bearing job, and warns against `pull_request_target` with the pull request's code ([setup.md](setup.md), step 7); `doctor` auditing the workflows comes after 1.0 | **Owned by the repo owner.** Greenwright cannot fully prevent this; it is the most important item in the setup guide |
| T18 | Reviewer agents manipulated by injected content in the PR diff | Reviewers return a fixed schema; they never see builder reasoning; mechanical TDD check is independent; human approval required by default | A reviewer may be fooled; the default `human` gate is the backstop, which is why `auto` requires host opt-in |
| T19 | Acting on fork PRs | Greenwright never checks out fork PRs and ignores commands on them | None known |
| T25 | A commit makes the suite pass by stopping tests from running: a green or refactor commit cannot change a test file, but can change what decides which tests run (a test config, the test script in `package.json`) | In every phase, a test that passed before the commit must still run and not be skipped, or the commit is refused, naming the test (verifier, Step 25) | A test that never ran before cannot be missed; a weakened assertion inside a production helper used by tests |
| T26 | Text a model or the repository wrote reaches GitHub as Markdown through a failure reason (a test's name or failure, quoted by the verifier): mentions, links, a fake Greenwright marker | Failure reasons are written as plain text in the status comment (status text, Step 25); markers are only read from comments by the App's own bot | None known |

### Cost, availability and supply chain

| ID | Threat | Mitigations (enforced by) | Residual risk |
|---|---|---|---|
| T20 | Runaway cost or issue spam | Token, cost and runtime budgets per issue; iteration limits; concurrency limits; runs per issue per day; kill switch (proxy, orchestrator) | Spend up to the configured limits |
| T21 | GitHub API rate-limit exhaustion | Conditional requests, backoff, cursors (event source) | Degraded latency |
| T27 | A temporary failure (a busy provider, a GitHub 5xx, a container runtime that could not start) fails a run, or a retry does something twice | The model proxy retries busy or unreachable providers within two minutes and counts only answers; GitHub calls are retried only when that cannot repeat an action (rate limits for any method; 5xx, network failures and timeouts for GET, HEAD, PUT and DELETE; never a failed POST or PATCH); a sandbox is started again only on the runtime's own exit code 125, when its program never ran ([ADR-0020](adr/0020-retrying-temporary-failures.md)) | An attempt a provider processed before its connection broke may be paid for without being counted |
| T28 | A crashed or stopped watch leaves an issue held, or two processes work on one issue | Leases are renewed while an agent works; a lease left by a Greenwright process on this machine that no longer runs is taken over at once; another machine's lease runs out after ten minutes (orchestrator, watch) | The usage of a run interrupted by a crash is lost with the model proxy |
| T29 | Agent instructions changed by what a run reads | Agent definitions are Greenwright's own files in its package, read once at start, never from a target repository or the host config; a broken file stops Greenwright ([ADR-0019](adr/0019-agents-defined-in-markdown-files.md)) | Someone who can change Greenwright's installed files can change its agents |
| T30 | The model provider's API key read from the host: from the container runtime's command line (`ps` shows every user's process arguments while a command runs) or the container's configuration (`podman inspect`) | The key and the model proxy's admin secret are never an argument: with Podman they are secrets created from standard input and given to the proxy as environment variables, removed when it stops; with Docker they come from a 0600 env file in a private folder, removed as soon as the proxy has started (sandbox, Step 26). The proxy deletes them from its own environment once read | With Docker, `docker inspect` shows the proxy's environment to anyone who may use Docker, who can act as root on the machine anyway |
| T22 | Theft of the App private key from the host | `0600` file (the OS keychain comes after 1.0); key never leaves the orchestrator; documented key rotation | Full host compromise exposes the key; rotate and revoke via GitHub |
| T23 | Supply-chain compromise of Greenwright itself | Trusted publishing with provenance, signed release tags, signed build attestations, SBOMs, pinned Actions, Scorecard, CodeQL, minimal dependencies in critical packages; sandbox images pinned by digest (signed images come after 1.0) | Compromise of an upstream dependency before detection |
| T31 | A release that did not come from this repository's main: a stolen npm token, a tag pushed by someone who should not release, a tag that brings its own signing key, or a package changed between build and publish | One package, published only by `release.yml` in the `npm` environment through npm's trusted publishing, with tokens disallowed on the package (no npm token exists); the tag must be annotated, signed with SSH by a key in `.github/allowed_signers` read from main (never from the tagged commit), and on main; the version is the tag's, never a file's; third-party dependencies pinned to one exact version, so an install gets what CI tested; the package and its CycloneDX and SPDX SBOMs carry SHA-256 checksums and GitHub build provenance attestations, the package npm provenance, and the publish job checks the checksum of what it publishes (Step 26, [ADR-0021](adr/0021-one-package-from-signed-tags.md)) | A maintainer whose signing key and GitHub account are both compromised can still release; a required reviewer on the `npm` environment adds a second person |
| T32 | Someone changes the record a status comment keeps, so that a rebuilt store puts an issue somewhere it never was (past its spec approval), or forgets what it has spent | The record is only read from the App's own comment, only when the store has lost the issue, and only as strictly as the store's own rows (a known state, whole numbers, no unknown keys); an unreadable record means starting again. Editing the App's comment needs write access, which already allows approving specs, so the record gives no one more than their access does (Step 27, [ADR-0007](adr/0007-idempotent-github-writes.md)) | A maintainer with write access who edits the record before a store is lost can reset an issue's spending to zero; the API key's own spending limit still bounds it, and GitHub keeps the comment's edit history |
| T33 | A build changes a test so that it passes, or changes what an old test expects without the spec calling for it | A commit that changes a test is verified as a red commit that changes only tests: the cycle's tests must still fail after it, a test that passed before may fail, or be renamed or removed, but never skipped, and green must then make every changed test pass with production code. A red commit may not add a test that reads test files. Each old test whose expectation changed, or that was renamed or removed, is named in the pull request's notes and in its own adjust commit, for the reviewers and the required human approval (Step 27) | Whether the approved spec really calls for a changed expectation is a judgement left to the reviewers and the approving human |
| T24 | Confidential code sent to an unapproved provider | `allowed_providers` per repo in host config; proxy enforces it; documentation on data flows | Provider-side data handling is governed by the provider's terms |

## 5. Out of scope

- A malicious host operator or a compromised host account.
- Malicious maintainers with write access acting within their permissions.
- Vulnerabilities in GitHub, the model providers or the container runtime themselves (mitigated only by defense in depth).

## 6. Keeping this document current

- Every new feature PR to Greenwright states which threats it affects and adds or updates cases in the hostile-input replays (`packages/cli/test/e2e/hostile.test.ts`) for the threats it touches.
- The hostile-input replays (Step 27) run end to end in CI with scripted agents that do what a successful prompt injection would make them do, so they test the gates, not a model (T1, T2): a label or an approval from someone without the access (T3, T4), an approval for another spec's hash (T5), a forged status record (T32), changes to `.github/` and `.greenwright/` (T14), a credential in a commit (T15), a green commit that weakens its test or breaks an earlier one (T13), paths out of the repository or into `.git`, a file of more than a million characters, a marker in an agent's words, and the API key in any container's command line or input (T11).
- Residual risks are reviewed before each minor release.
- Security reports received through private vulnerability reporting are mapped to a threat ID, or a new one is added.
