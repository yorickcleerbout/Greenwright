# Roadmap

What Greenwright intends to do over the next year (2027), and what it does not intend to do. This is a plan, not a promise of dates: it changes as the project learns, through pull requests to this page. What stays stable meanwhile is promised in [compatibility.md](compatibility.md).

## Now: 1.x

- **Supply chain and assurance.** The OpenSSF Best Practices badge at silver and then gold, and a higher OpenSSF Scorecard score.
- **Toolchain upgrades,** one at a time, with the test suite as the judge: TypeScript 7 is the last one left, after Vitest 5 and the Ubuntu 26.04 CI runners. Node.js 24 stays the minimum, as the [compatibility promise](compatibility.md) says.

- **Fixes and small improvements** from issues and the trials, in minor and patch releases.

F1 is done: 1.3 serves every listed repository from one `greenwright start`, sets it up as a service with `greenwright service install`, shows each issue's state as a label, and lets a maintainer steer a run with four action labels ([ADR-0023](adr/0023-one-process-and-labels-to-steer.md)).

F2 is almost done: 1.4 adds [a dashboard](dashboard.md) on your own machine, with every run on a board, the agents' and the tests' output live, and the spec to read and approve there. It also finishes a run when its pull request is merged or closed ([ADR-0024](adr/0024-a-local-dashboard.md)). 1.4 is released when the three parts below are in it too; F3 is next.

## Next: from one repository to a software factory

The parts of the design that come after 1.0 ([ARCHITECTURE.md, Section 1.4](../ARCHITECTURE.md#14-what-10-is)), with a dashboard and a PR steward added, in nine phases ([ADR-0022](adr/0022-software-factory-phases.md)). Each phase is planned in detail before it is built, and goes out as one minor release:

| Phase | What | Release |
|---|---|---|
| **F1** (done) | **One process for every listed repository:** `greenwright start`, and `greenwright service install` for systemd, launchd and Task Scheduler. Issue state as `wright:<state>` labels, so a repository's board shows where each issue stands, and action labels (`wright:approve`, `wright:revise`, `wright:retry`, `wright:cancel`) to steer a run without typing commands ([ADR-0023](adr/0023-one-process-and-labels-to-steer.md)). | 1.3 |
| **F2** | **[A dashboard](dashboard.md)** in the browser, on localhost: runs and their live output, cost per issue, time to merge, and the approvals waiting for you, which you can read, approve, revise, retry or cancel from there ([ADR-0024](adr/0024-a-local-dashboard.md)). | 1.4 |
| **F3** | **Pipelines as code** in `.greenwright/pipelines/`: agent steps, check steps in the sandbox, and gates. Config presets (`extends`), and scheduled and chained jobs. | 1.5 |
| **F4** | **Other model providers:** OpenAI, Gemini and OpenAI-compatible endpoints, with fallback models, and the two reviewers on different providers to reduce shared blind spots. | 1.6 |
| **F5** | **CLI builder engines** (Claude Code, Codex CLI, Gemini CLI) beside the built-in agent loop, in the same sandbox, reaching models only through the proxy. | 1.7 |
| **F6** | **Other ecosystems:** devcontainer images first, then Python and Go repositories. | 1.8 |
| **F7** | **A PR steward:** when CI fails on a Greenwright pull request, or the base branch conflicts with it, a fix run on the same branch, up to a retry limit, never over your commits. | 1.9 |
| **F8** | **A merge gate and an `auto` merge mode:** a risk rating for each pull request against a merge policy. `auto` is off by default and merges only low-risk pull requests whose checks all pass, decided by code, not by a model. | 1.10 |
| **F9** | **Scale:** remote runners, signed sandbox images, gVisor, Postgres and several workers. | 2.0 |

Still to come in F2, before 1.4 is released:

- **Merging from the dashboard:** a person merges the pull request there, once its required checks passed, and only the commits they saw. Greenwright still never merges on its own. It needs a decision of its own first.
- **A navigation bar at the side, with a tab for each part:** the runs, the agents, and what later phases add, such as pipelines.
- **An Agents tab:** each agent's Markdown definition, which you can read, edit, and give a name of your own. The security model says today that agents are Greenwright's own files, read from its package only ([ADR-0019](adr/0019-agents-defined-in-markdown-files.md), T29 in the [threat model](threat-model.md)), so editing them needs a decision of its own first: where an edited agent is kept, which parts of it can never be changed, and what happens to it at an upgrade. Reading them and naming them need no such decision.

The `/wright` comment commands keep working throughout 1.x, deprecated from 1.3 in favour of the labels and the dashboard, and are removed in 2.0.

Every phase keeps the security model of 1.0: agents and runners never hold GitHub credentials, the host never runs git on a tree an agent wrote, and models are reached only through the proxy.

## Not planned

These stay out of scope ([ARCHITECTURE.md, Section 1.2](../ARCHITECTURE.md#12-non-goals-v1)):

- Hosting Greenwright as a multi-tenant service: it is self-hosted.
- Forges other than GitHub, and intake other than GitHub issues (such as Linear).
- Local or open-weight models as a first-class target.
- Changing CI configuration: the App never gets the Workflows permission.
- Working on pull requests from forks.
- Merging without a human's approval by default: approving the spec and the pull request stays with people.
