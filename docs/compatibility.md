# What stays stable

Greenwright follows [semantic versioning](https://semver.org) from 1.0.0 on. This page lists what that promise covers: everything here keeps working across every 1.x release, and changes only in a 2.0.0, with notes on how to move. Anything not listed can change in any release, though never without a line in the release notes.

`greenwright --version` prints the version you run; put it in every bug report.

## Covered

### The command line

- **The commands and their flags:** `init` (`--user`, `--org`), `check` (`--repo`), `watch` (`--repo`, `--label`, `--interval`, `--log`), `start` (`--label`, `--interval`, `--log`; since 1.3), `service install` (`--dry-run`, `--label`, `--interval`), `service uninstall` (`--dry-run`) and `service status` (since 1.3), `dashboard` (since 1.4), `doctor`, `repo add`, `repo remove` (since 1.1), `sandbox test`, `sandbox test-egress` and `sandbox test-model` (`--image`, `--model`, `--input-price`, `--output-price`), `--version`, and `--no-color` with any command (since 1.1). A 1.x release may add commands and flags; it never removes or renames one, or changes what one means.
- **The log format:** each line of a `--log` file starts with the time in ISO 8601 (UTC), then a space, then what was printed. What was printed is for people, as below.
- **Exit codes:** `0` the command succeeded, `1` it failed (a check found a problem, GitHub refused), `2` the command line was wrong.
- **The defaults:** the label `wright`, polling every 60 seconds, the folder `~/.greenwright`.

The wording of what commands print is for people, and can change in any release, as can its colours in a terminal (a pipe, a file and `--log` never get any). Scripts should use the exit code.

### The configuration

- **Both config files at `version: 1`:** the repository's `.greenwright/config.yml` and the host's `~/.greenwright/config.yml`, as [the configuration reference](config-reference.md) lists them. A 1.x release may add optional keys, and widen what a key accepts; it never removes or renames a key, makes an optional key required, or changes what a value means.
- **What a repository can and cannot change:** a repository's config only ever makes the host's limits stricter.
- **The files in `~/.greenwright`:** `config.yml`, `app.pem`, `anthropic.key`, `state.db` and, since 1.4, `dashboard.token`.
- **The environment:** `ANTHROPIC_API_KEY` and `GREENWRIGHT_PRIVATE_KEY_PATH`.

Configs are strict: a key Greenwright does not know is an error, never ignored. A config that uses a key added in a later 1.x release is therefore refused by an earlier one, with a message naming the key. Upgrade the machine before the repository's config.

### On GitHub

- **The slash commands:** `/wright approve <spec-hash>`, `/wright revise <notes>`, `/wright retry`, `/wright cancel` and `/wright status`, and who may use each (the table in [the README](../README.md#commands)). Deprecated since 1.3, in favour of the labels below; they keep working throughout 1.x and are removed in 2.0.
- **The labels (since 1.3):** the action labels `wright:approve`, `wright:revise`, `wright:retry` and `wright:cancel`, what each does and who may use it, and the state labels' names (`wright:intake` to `wright:cancelled`, as the README lists them). A 1.x release may add a label; it never removes or renames one. Their colours and descriptions can change.
- **The check runs:** `greenwright / tdd`, and `greenwright / review: <name>` for each reviewer, so rulesets that require them keep working.
- **The branches:** `greenwright/issue-<number>` for a build, and `greenwright/onboarding` for the onboarding pull request.
- **The markers Greenwright leaves:** the hidden `<!-- greenwright:v1 … -->` marker in its comments and pull request bodies, the hidden `<!-- greenwright:record … -->` record in its status comment, and the `Greenwright-Run: <run> step=<step>` trailer in its commits. A 1.x release reads every marker and record an earlier 1.x release wrote, so an issue started by one version can be finished by the next.
- **The App's permissions:** a 1.x release never asks for a permission the App does not already have. A new permission would come with 2.0.0, or as something you turn on yourself.

### The store

`~/.greenwright/state.db` is upgraded automatically when a newer Greenwright first opens it. Before an upgrade, Greenwright keeps a private copy of the store as it was, next to it as `state.db.layout-<n>.backup`, so you can go back to the version you had with the store it used. An older Greenwright refuses a store that a newer one has upgraded, rather than misread it.

The layouts so far: 1.3 has layout 5, and 1.4 has layout 7.

The store holds nothing a run depends on that GitHub does not: deleting it is always safe. Each issue's status comment keeps a record of where the issue is, its comment cursor and what it has spent, and Greenwright restores the issue from it, without running any agent again. What is lost is history, which the dashboard shows (since 1.4): when an issue was picked up, and the changes of its state until then.

## Not covered

- **Greenwright's code as a library.** The published package has one command, `greenwright`; the modules under `lib/` are how it is built, not an interface, and change freely.
- **The agents' prompts, models' answers and the wording of comments.** Greenwright's instructions to its agents improve from release to release, and the spec, plan and review comments read differently as they do. Their markers and the commands in them stay stable.
- **The sandbox's inside:** the agent loop, the proxies' scripts, and how they talk to each other.
- **The layout of the store**, beyond the promise above.
- **What is in `~/.greenwright/output`:** the output of the last runs, for the dashboard. Delete it whenever you like, while Greenwright is stopped.
- **[The dashboard](dashboard.md)'s pages and its JSON API.** The API is for its own page; scripts should use the command line and the labels.
- **Experimental features**, which the release notes and the docs mark as such.

## Supported platforms

Every 1.x release supports Node.js 24 or later, on Linux, macOS and Windows, with rootless Podman (or rootless Docker on Linux and macOS). Dropping a Node.js version that has reached its end of life is not a breaking change, and is announced in the release notes one minor release ahead.

Fixes go into the latest 1.x release only; see [SECURITY.md](../SECURITY.md).
