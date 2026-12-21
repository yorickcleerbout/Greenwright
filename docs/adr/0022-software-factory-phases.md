# 0022. From one repository to a software factory, in nine phases

- Status: Accepted
- Date: 2026-12-21

## Context

Greenwright 1.x builds one issue at a time for one repository per `greenwright watch` process, with Anthropic's models, on Node.js projects. The design already names what comes after 1.0 ([ARCHITECTURE.md, Section 1.4](../../ARCHITECTURE.md#14-what-10-is)), but as a list, not a plan.

The goal after 1.0 is a self-hosted software factory: one installation that serves many repositories, shows what it is doing, runs the steps a repository asks for, recovers from failed CI on its own, and can merge what is safe to merge. Other open-source factories show what such a system offers: a control plane with a dashboard of runs, cost and time to merge; pipelines as code with gates, schedules and chained jobs; several coding agents; a step that repairs pull requests after CI fails; and a merge gate that rates risk.

Greenwright adds those capabilities without loosening the security model that 1.0 is built on.

## Decision

The work after 1.0 is done in nine phases, in this order. Each phase gets a detailed plan and, where it makes a significant decision, its own ADR before any code, and is then built test first in parts, like everything before it.

| Phase | What | Release |
|---|---|---|
| F1 | One process for every listed repository (`greenwright start`), installed as a service with `greenwright service install` (systemd, launchd, Task Scheduler); issue state as `wright:<state>` labels | 1.3 |
| F2 | A local web dashboard: runs, live output, cost per issue, time to merge and waiting approval gates; read-only, protected by a local token | 1.4 |
| F3 | Pipelines as code in `.greenwright/pipelines/`: agent steps, check steps in the sandbox, and gates; `extends` presets; scheduled and chained jobs | 1.5 |
| F4 | Other model providers (OpenAI, Gemini, OpenAI-compatible endpoints) and fallback models; the two reviewers on different providers by default | 1.6 |
| F5 | CLI builder engines (Claude Code, Codex CLI, Gemini CLI) in the sandbox, beside the built-in agent loop | 1.7 |
| F6 | Other ecosystems: devcontainer images first, then Python and Go | 1.8 |
| F7 | PR steward: fix runs on Greenwright's own pull requests after a failed CI check or a conflict with the base branch, with a retry limit, never over a person's commits | 1.9 |
| F8 | Merge gate: a risk rating per pull request against a merge policy, and the `auto` merge mode, off by default, for low risk with every check passing, decided by code, not by a model | 1.10 |
| F9 | Scale: remote runners that connect out to the orchestrator, signed sandbox images, gVisor, Postgres and several workers | 2.0 |

The order follows what each phase needs. Every later phase needs one long-running process (F1). The dashboard (F2) only reads data the store already holds, and shows the factory at work early. Pipelines (F3) are the shape the providers, engines and ecosystems (F4 to F6) plug into. The steward (F7) comes before automatic merging (F8), so runs have shown that they recover on their own before anything merges without a person. Remote runners (F9) change how Greenwright is installed and secured, so they are the one major version; F1 to F8 keep the [compatibility promise](../compatibility.md) of 1.x.

Every phase keeps these rules, which no configuration can loosen:

- Agents, sandboxes and runners never hold GitHub credentials; only the orchestrator does, with short-lived App tokens.
- The host never runs git on a tree an agent wrote; changes leave as commit manifests checked by the diff policy.
- Models are reached with API keys through the model proxy, which keeps the key out of every sandbox. CLI engines (F5) get the proxy too, never a subscription login or a key in their environment.
- A sandbox never has model access and open egress at once.
- Nothing merges unless a person merges it, or a repository has turned on `auto` and the merge gate's deterministic rules allow it (F8).

GitHub issues stay the only intake, and GitHub the only forge.

## Consequences

- The roadmap's "Next" list becomes these nine phases ([roadmap.md](../roadmap.md)). It adds two things the design did not name: the dashboard (F2) and the PR steward (F7).
- Releases 1.3 to 1.10 each carry one phase. Toolchain upgrades, fixes and small improvements still go out as they are ready, in the same minor releases or in patch releases between them.
- The dashboard is Greenwright's first network listener. It listens on localhost only, needs a token, and only reads in F2; anything that changes state from the dashboard waits for a later decision, with its own ADR.
- Pipelines (F3) let a repository run commands of its own. They run in the sandbox under the same profiles as the verifier, and the config's rule that a repository can only tighten the host's limits applies to them too.
- 2.0 is planned, not scheduled: F9 starts when the phases before it are done and used.

## Alternatives considered

- **Adopting an existing factory and adding Greenwright's verifier to it.** Rejected: Greenwright's guarantees (red-green verified from JUnit reports, commit manifests, no credentials in sandboxes) are built into the orchestrator, not added to it, and a different core would have to be audited again from the start.
- **Remote runners first, for scale.** Rejected: one maintainer self-hosting on one machine is the case that matters now, and runners would put a network boundary into every later phase before the phases themselves exist.
- **Automatic merging early.** Rejected: merging without a person is the one change that removes the human backstop the threat model leans on, so it waits until the PR steward and the risk rating have a record.
- **Other intake sources, such as Linear.** Rejected for now: GitHub issues are the intake the trust rules are built around (who may trigger, who may approve), and another source would need those rules again.
