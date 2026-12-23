<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/greenwright-logo-dark.svg">
    <img src="docs/brand/greenwright-logo.svg" alt="Greenwright" width="420">
  </picture>
</p>

<p align="center">
  <strong>From issue to tested pull request.</strong>
</p>

<p align="center">
  <a href="https://github.com/yorickcleerbout/Greenwright/actions/workflows/ci.yml"><img src="https://github.com/yorickcleerbout/Greenwright/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-0B4D33" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2024-0B4D33" alt="Node.js 24 or later">
  <a href="https://scorecard.dev/viewer/?uri=github.com/yorickcleerbout/Greenwright"><img src="https://api.scorecard.dev/projects/github.com/yorickcleerbout/Greenwright/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/18250"><img src="https://www.bestpractices.dev/projects/18250/badge" alt="OpenSSF Best Practices"></a>
</p>

Greenwright is a self-hosted agent for GitHub repositories. When a maintainer adds the `wright` label to an issue, Greenwright reads the issue, checks that the existing tests pass, writes a spec and a test list for a maintainer to approve, and then builds the change one red-green-refactor cycle at a time: a failing test first, then the code that makes it pass, each commit verified before it is pushed. AI reviewers report their findings as check runs, and the pull request waits for a human to review and merge it. Greenwright never merges on its own.

It runs on your own machine, with your own API key, and is built so that a hostile issue cannot get far:

- **Agents run in rootless containers** with no network except the AI model, behind a proxy that holds the API key and the budget. They never see a GitHub token or the API key.
- **The host never runs git on a tree an agent wrote.** Commits are made through GitHub's API from a checked manifest, after a policy check of the diff.
- **Two opt-ins per repository:** the machine lists it, and a maintainer merges its `.greenwright/config.yml`. A repository can make every limit stricter, never looser.
- **Humans hold the gates:** only someone with triage access can start a run, only someone with write access can approve a spec (by its hash), and only a human merges, on GitHub or on the dashboard.

Since 1.4 you follow and steer it all from **a dashboard on your own machine**: every run on a board, what each agent does as it does it, and the specs that wait for you, to read and approve there.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-board-dark.png">
    <img src="docs/images/dashboard-board-light.png" alt="Greenwright's dashboard: runs in the columns Ready, Plan, Approve, Build, Merge and Done">
  </picture>
</p>

The full design is in [ARCHITECTURE.md](ARCHITECTURE.md), the reasoning behind it in [docs/adr](docs/adr), the threats it answers in [docs/threat-model.md](docs/threat-model.md), and why its defences hold in the [assurance case](docs/assurance-case.md).

> **Status: 1.x.** Everything below works and is tested on Linux, macOS and Windows. Greenwright speaks to Anthropic's models and works on Node.js repositories today; other providers and ecosystems come later. [What stays stable](docs/compatibility.md) only changes in a major release.

## A full run

This is one issue from label to pull request, with the example in [examples/discount-codes](examples/discount-codes). A maintainer, `tara`, adds the `wright` label to issue #7, "Discount codes", and `start`, which serves every repository on this machine's list, picks it up:

```text
$ greenwright start
✓ Model proxy and egress proxy running (rootless podman)
Watching the repositories in ~/.greenwright/config.yml for issues labelled "wright" (Ctrl+C to stop)
[acme/shop] Watching
[acme/shop] 1 issue(s) labelled
[acme/shop] + picked up: #7 Discount codes (by dana) https://github.com/acme/shop/issues/7 [intake]; label added by tara (triage)
[acme/shop]     status comment posted on #7
[acme/shop]     status comment updated on #7
[acme/shop]     #7 baseline: cloned acme/shop at 17d30a9 (npm)
[acme/shop]     #7 baseline: installing the dependencies
[acme/shop]     #7 baseline: running the tests: node --test …
[acme/shop]     #7 baseline: green, 2 test(s)
[acme/shop]     status comment updated on #7
[acme/shop]     #7 spec: writing the spec (claude-sonnet-5-5)
[acme/shop]     #7 spec: 2 acceptance criteria, in 3 turns
[acme/shop]     #7 spec: planning (claude-sonnet-5-5)
[acme/shop]     #7 spec: 2 test(s) planned, in 3 turns
[acme/shop]     #7 spec: spec comment written, spec bace3ca23799
[acme/shop]     #7: intake → baseline → spec-and-plan → awaiting-spec-approval
[acme/shop]     status comment updated on #7
```

The issue now carries the label `wright:awaiting-spec-approval`, and two comments from Greenwright's App: the spec and plan (acceptance criteria as given-when-then, and one planned test per criterion), and a status comment that says what happens next:

> ### Greenwright: Waiting for spec approval
>
> The spec and plan are ready (spec `bace3ca23799`): read them in Greenwright's spec comment on this issue.
>
> Someone with write access can approve them by adding the `wright:approve` label, or by commenting:
>
> `/wright approve bace3ca23799`
>
> To ask for changes, write them in a comment and add the `wright:revise` label, or comment `/wright revise <what to change>`.
>
> AI models used for this issue so far: 2,000 of 1,000,000 tokens, $0.02 of $5.00.

A maintainer, `wanda`, reads the spec and adds the `wright:approve` label (or reads and approves it on [the dashboard](docs/dashboard.md)). It approves the spec as it was when she added it, and nothing written later. On the next poll Greenwright removes the label and builds:

```text
[acme/shop]   #7: wright:approve from wanda carried out [build]
[acme/shop]     status comment updated on #7
[acme/shop]     #7 build: cloned acme/shop at 17d30a9, the base of spec bace3ca23799
[acme/shop]     #7 build: cycle 1 of 2, red: SAVE10 takes 10% off
[acme/shop]     #7 build: pushed 377da58: test(red): SAVE10 takes 10% off
[acme/shop]     #7 build: cycle 1 of 2, green: SAVE10 takes 10% off
[acme/shop]     #7 build: pushed c375b4d: feat(green): SAVE10 takes 10% off
[acme/shop]     #7 build: cycle 1 needs no refactor commit: the builder found nothing to improve
[acme/shop]     #7 build: cycle 2 of 2, red: unknown codes are refused
[acme/shop]     #7 build: pushed 9a5c2c1: test(red): unknown codes are refused
[acme/shop]     #7 build: cycle 2 of 2, green: unknown codes are refused
[acme/shop]     #7 build: pushed 84cfe7d: feat(green): refuse unknown codes with a RangeError
[acme/shop]     #7 build: cycle 2 of 2, refactor: unknown codes are refused
[acme/shop]     #7 build: pushed 7778a9a: refactor: keep the discounts in one table
[acme/shop]     #7 build: pull request #31 opened: https://github.com/acme/shop/pull/31
[acme/shop]     status comment updated on #7
[acme/shop]     #7 review: correctness: passed
[acme/shop]     #7 review: tests: passed
[acme/shop]     #7: build → review → awaiting-pr-approval
[acme/shop]     status comment updated on #7
```

Pull request #31 closes #7. Its five commits tell the story of the change, and its head carries three check runs: `greenwright / tdd` (every red commit failed on its planned test, every green commit made it pass, nothing else broke) and one per reviewer, `greenwright / review: correctness` and `greenwright / review: tests`. A ruleset can require all three. The status comment on the issue now says the pull request is ready for a maintainer to review and merge, and the issue's label is `wright:awaiting-approval`. You can merge it on GitHub or, once every check passed, on the dashboard. Within a few polls of a merge on GitHub, Greenwright marks the run as finished and takes its state label off; closing the pull request without merging it cancels the run.

If anything goes wrong on the way (the existing tests fail, the budget runs out, a reviewer keeps finding problems), the issue stops with the reason in its status comment and the label `wright:blocked` or `wright:failed`, and the `wright:retry` label, or *Retry* on the dashboard, resumes it where it stopped.

## Get started

[docs/setup.md](docs/setup.md) takes you from nothing to that first pull request, in about half an hour. In short:

```sh
npm install -g greenwright
greenwright init --user <your-github-login>   # creates your own GitHub App
greenwright repo add <owner/name>             # proposes .greenwright/config.yml in a PR
greenwright doctor                            # checks the whole setup
greenwright start                             # works on labelled issues in every listed repository
greenwright dashboard                         # prints the address of its dashboard, to follow and steer the runs
greenwright service install                   # keeps it running, as a service of this system
```

You need Node.js 24, rootless Podman, an Anthropic API key (ideally one with a low spending limit) and a repository you maintain. [Running as a service](docs/running-as-a-service.md) covers systemd, launchd and Task Scheduler, and [The dashboard](docs/dashboard.md) what the page shows and does.

## Commands

| Command | What it does |
|---|---|
| `greenwright init --user <login>` or `--org <org>` | Creates your Greenwright GitHub App through GitHub's manifest flow and writes `~/.greenwright/` |
| `greenwright check [--repo <owner/name>]` | Checks the App on GitHub, and that it can act on a repository |
| `greenwright repo add <owner/name>` | Checks a repository's config, or proposes one in a pull request, and lists the repository on this machine |
| `greenwright repo remove <owner/name>` | Takes a repository off this machine's list, so `start` and `watch` no longer work on it. Nothing on GitHub is touched or deleted, and `repo add` brings it back |
| `greenwright dashboard` | Since 1.4. Prints the address of [the dashboard](docs/dashboard.md) `start` serves on this machine, with its token |
| `greenwright doctor` | Checks the whole setup on this machine and says how to fix what is wrong |
| `greenwright start [--label <name>] [--interval <seconds>] [--log <file>]` | Since 1.3. Works on the issues that carry the label (default `wright`, every 60 seconds) in every repository the host config lists, in one process; a repository added or removed while it runs is followed. `--log` also keeps every line, with its time, in a file |
| `greenwright service install [--dry-run] [--label <name>] [--interval <seconds>]` | Since 1.3. Runs `greenwright start` as a service of this system, as you: a systemd user unit, a launch agent or a scheduled task, logging to `~/.greenwright/logs/greenwright.log`. `--dry-run` shows what it would write and run |
| `greenwright service uninstall [--dry-run]`, `greenwright service status` | Since 1.3. Stops and removes the service; says whether it runs |
| `greenwright watch --repo <owner/name> [--label <name>] [--interval <seconds>] [--log <file>]` | The same, for one repository |
| `greenwright sandbox test`, `test-egress`, `test-model` | Proves on this machine that the sandbox, the egress proxy and the model proxy hold |
| `greenwright --version` | Prints the version, for a bug report |
| `--no-color` (with any command) | Prints without colours. Colours are only used in a terminal that shows them, never in a pipe, a file, a service's log or `--log`, and never with `NO_COLOR` set |

The operator of the machine steers a run from [the dashboard](docs/dashboard.md) (since 1.4). On an issue, people with write access do it with labels (since 1.3). Greenwright checks who added each one, carries it out once, removes it, and says what it did in the status comment:

| Label | Effect |
|---|---|
| `wright:approve` | Approves the spec and test list as they were when the label was added, and starts the build; one added before the spec last changed is refused |
| `wright:revise` | Rewrites the spec and plan with the comments you wrote since it was posted |
| `wright:retry` | Resumes a failed or blocked run where it stopped |
| `wright:cancel` | Stops the run |

The issue's state shows as a label too: `wright:intake`, `wright:needs-info`, `wright:baseline`, `wright:spec`, `wright:awaiting-spec-approval`, `wright:build`, `wright:review`, `wright:awaiting-approval`, `wright:blocked`, `wright:failed`, `wright:declined` or `wright:cancelled`. Greenwright sets these; adding one by hand changes nothing.

The comment commands do the same, and keep working throughout 1.x; they are deprecated, and go in 2.0:

| Comment | Who | Effect |
|---|---|---|
| `/wright approve <spec-hash>` | write | Approves that exact spec and test list, and starts the build |
| `/wright revise <notes>` | write | Rewrites the spec and plan with the notes |
| `/wright retry` | write | Resumes a failed or blocked run where it stopped |
| `/wright cancel` | write | Stops the run |
| `/wright status` | triage | Refreshes the status comment |

## Configuration

Two YAML files, both strict about unknown keys: `.greenwright/config.yml` in the repository, merged by a maintainer, and `~/.greenwright/config.yml` on the machine, which is the ceiling for every repository. Every key is listed in [docs/config-reference.md](docs/config-reference.md), which is generated from the schemas, so it is always the set the parser accepts.

## Contributing and security

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). Contributions are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) explains the setup on Linux, macOS and Windows, the test-first workflow, and the DCO sign-off every commit needs. Please report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes, never in a public issue. How the project is run, and what comes next, are in [GOVERNANCE.md](GOVERNANCE.md) and the [roadmap](docs/roadmap.md).

## License

[Apache-2.0](LICENSE). The logo and brand files in [docs/brand](docs/brand) are part of the project; see the [brand notes](docs/brand/README.md) for how to use them.
