# 0023. One process for every repository, and labels to steer by

- Status: Accepted
- Date: 2026-12-21
- Amends: Sections 4.1 and 4.2, [ADR-0013](0013-commands-from-comments.md), and F2 in [ADR-0022](0022-software-factory-phases.md)

## Context

Phase F1 of [ADR-0022](0022-software-factory-phases.md) turns Greenwright from one `greenwright watch` process per repository into one process for all of them, installed as a service, with the issue's state shown as `wright:<state>` labels.

Today a maintainer steers a run with `/wright` commands in comments: approve, revise, retry, cancel and status. That works, but it means typing a command with a 12-character hash, and it does not fit a board of issues or the dashboard that F2 adds. The maintainer wants to steer Greenwright with labels and from the dashboard instead, and to leave the comment commands behind in time.

Section 4.1 says the opposite of that today: labels mirror the state, they are not the control channel, and Greenwright never trusts a state label it did not set. That rule exists because anyone with triage permission can add any label, and a label carries no content. Steering by labels therefore has to give the same guarantees the comment commands give: the person's permission is checked when the action is carried out, an approval is bound to the exact spec the person saw (ADR-0005), and every action takes effect exactly once (ADR-0013).

## Decision

### One process for every repository

- **`greenwright start` serves every repository in the host config's `repos`.** It reads the host config, the App's key and the store once, shares one token store and one pair of proxies, and runs one watcher per repository. Each watcher keeps what is the repository's own: its poll loop and back-off, its config and the limits merged from it, its run broker (with its `allowed_providers`), and its issues.
- **Repositories join and leave while it runs.** `start` reads the host config's `repos` again on the same rhythm as the repositories' configs, and starts or stops watchers to match, so `repo add` and `repo remove` need no restart. A change to anything else in the host config is reported, and applies at the next start.
- **One cap on agent work: `limits.max_concurrent_runs`** in the host config, default 2. Polls, actions and status comments go on for every repository; only agent runs wait for a free slot, and an issue that waits says so in its status comment.
- **Lines name their repository** in `start` (`acme/shop#7 + picked up: …`). `watch` prints what it prints today.
- **`greenwright watch --repo` stays**, as `start` for one repository: it is part of the compatibility promise, and the quickest way to try a repository in a terminal.
- **`greenwright service install | uninstall | status`** writes and starts the systemd user unit, launchd agent or scheduled task for this machine, running `greenwright start` as the current user with absolute paths and a log under `~/.greenwright/logs/`. It runs the service manager's own command line with a list of arguments, never through a shell, refuses to run as root or Administrator, and prints instead of doing with `--dry-run`. On Linux it prints the `loginctl enable-linger` command rather than changing that system setting itself. `doctor` warns when a service from the per-repository guide is still installed next to it.

### State labels

- **Every status update sets the label of the new state and removes the state label set before**, through a token that can write issues, like the status comment. They are created where missing, with fixed colours and descriptions, by `repo add` and at a repository's first poll (from 1.4; before, at its first update). From 1.4 the label that starts a run is created with them, and an update is made before every step, not only once the agents are done.
- **The states:** `wright:intake`, `wright:needs-info`, `wright:baseline`, `wright:spec`, `wright:awaiting-spec-approval`, `wright:build`, `wright:review`, `wright:awaiting-approval`, `wright:blocked`, `wright:failed`, `wright:declined` and `wright:cancelled`. `wright:baseline` is new to the table in Section 4.1: the baseline check is a state of its own. A merged issue keeps no state label.
- **State labels are never read as instructions.** A state label added or removed by anyone but Greenwright changes nothing, and the next status update puts the right one back.

### Action labels

- **Four labels steer a run:** `wright:approve`, `wright:revise`, `wright:retry` and `wright:cancel`. They do what the commands of the same names do. `/wright status` has no label: the state label and the dashboard show it.
- **Who:** the person who added the label, read from the issue's events, must have write permission on the repository, read through the API when the action is carried out, exactly as for a command. A label Greenwright added itself is never an action.
- **Exactly once:** each tracked issue gets an **event cursor** in the store, like the comment cursor of ADR-0013: an event counts only if it is newer than the cursor. For each event, the decision is made, the cursor moves past it, and then Greenwright removes the action label. A crash can at worst leave a label in place that has already been handled, never repeat an action.
- **The answer is the state label and the status comment.** A label cannot be reacted to, so the status comment says what happened ("approved by @dana with `wright:approve`") or why it was refused, and the log prints it.
- **An approval is bound to the spec the person saw.** `wright:approve` approves the spec whose hash the issue waits on, and only if the label was added after that spec's comment last changed. A label added before a revision, or while no spec waits, is refused as stale and removed. This keeps ADR-0005's guarantee without a hash in the label: what was approved is the text that was there when the person approved it.
- **Revise notes come from comments.** `wright:revise` takes as its notes the comments the same person wrote on the issue since the spec comment last changed, oldest first, within the size limit of `/wright revise`. With no such comment it is refused, and the status comment asks for the notes first.

### The dashboard can act

- **F2's dashboard can approve, revise (with a text box for the notes), retry and cancel**, not only read. This amends ADR-0022, which planned it read-only.
- **Its actions go straight to the orchestrator**, over the dashboard's own connection, which listens on localhost only and needs its token. They pass the same state machine, and an approval from the dashboard is bound to the spec hash the dashboard showed. They are recorded in the status comment ("approved from the dashboard on build-box") and show on GitHub as the state label changes.
- **The dashboard does not add action labels.** A label the App adds names the App as the one who added it, which proves nothing about the person, so it is never an action (above). Whoever can open the dashboard is the host's operator, who holds the App's key already; whether a dashboard shared by a team asks for a GitHub sign-in as well is decided with F2.

### Comment commands

- **The `/wright` commands keep working throughout 1.x,** as the compatibility promise says. From 1.3 the documentation leads with labels and the dashboard, and marks the commands as deprecated.
- **They are removed in 2.0,** with the other changes of F9. Plain comments stay: a reporter's answer to intake's questions, and revise notes, are still comments.

## Consequences

- Section 4.1 changes: state labels stay a mirror, but four action labels become a way to steer, under the same checks as commands. Section 4.2 gains the action labels and the deprecation. ADR-0013's cursor gets a sibling for label events.
- One process serves every repository: one log, one service, one pair of proxies. A crash stops every repository at once, and the service manager restarts all of them; the leases and status records already make that safe.
- Every issue gets a few label events and label writes per state change. They use the same rate limit as the status comment, which is written at the same moments.
- A maintainer can work from the issue list or a project board: add `wright`, wait for `wright:awaiting-spec-approval`, read the spec, add `wright:approve`.
- F1 grows by one part, the action labels, between the state labels and the service commands.

## Alternatives considered

- **State labels as the control channel** (moving an issue from `wright:awaiting-spec-approval` to `wright:build` by changing its label): one label would mean both "this is where it is" and "please move it", and anyone adding a state label by hand would look like an instruction. Separate action labels keep the two apart.
- **The dashboard adding action labels through the App:** GitHub would name the App as the one who added them, so Greenwright could not tell an operator's approval from its own label. The dashboard therefore acts directly, and the result shows as labels.
- **Approve by label with the hash in its name** (`wright:approve-3f9c2e1a7b04`): exact, but a label per spec revision clutters the repository's labels, and the time binding gives the same guarantee.
- **Dropping the comment commands in 1.3:** breaks the compatibility promise for anyone scripting them.
- **One process per repository, with a supervisor:** the service guide's current answer. It needs one service and one pair of proxies per repository, and cannot share a cap on agent work.
