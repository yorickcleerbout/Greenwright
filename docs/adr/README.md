# Architecture decision records

Each ADR records one significant decision: the context, the decision, its consequences and the alternatives considered. ADRs are immutable once accepted; a later decision that changes one adds a new ADR that supersedes it.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-github-app-identity.md) | Self-hosted GitHub App as Greenwright's identity | Accepted |
| [0002](0002-host-orchestrator-and-commit-manifests.md) | Host orchestrator that never touches untrusted git trees | Accepted |
| [0003](0003-network-split-and-dependency-phase.md) | Model access XOR egress, with a dedicated dependency-install phase | Accepted |
| [0004](0004-check-runs-for-review-gates.md) | Check runs pinned to the App as review gates | Accepted |
| [0005](0005-approval-binding-and-frozen-inputs.md) | Spec approval bound to a hash; frozen builder inputs | Accepted |
| [0006](0006-onboarding-and-config-versioning.md) | Onboarding PR, double opt-in, versioned config and pinned presets | Accepted |
| [0007](0007-idempotent-github-writes.md) | GitHub as source of truth with idempotent, marked writes | Accepted |
| [0008](0008-tdd-verification-with-junit-reports.md) | TDD verification with a baseline check and JUnit reports | Accepted, amended by 0011 |
| [0009](0009-license-apache-2-and-dco.md) | Apache-2.0 license and DCO sign-off | Accepted |
| [0010](0010-project-name-greenwright.md) | Project name: Greenwright | Accepted |
| [0011](0011-red-commits-may-add-declaration-stubs.md) | Red commits may add declaration stubs | Accepted (amends 0008) |
| [0012](0012-built-in-sqlite-store.md) | Node's built-in SQLite for the store | Accepted |
| [0013](0013-commands-from-comments.md) | Commands from comments: cursor, gates and order | Accepted (amends Section 4.2), amended by 0023 |
| [0014](0014-container-runtime-command-line.md) | Driving the container runtime through its command line | Accepted |
| [0015](0015-platform-model.md) | Linux, macOS and Windows: one platform model | Accepted |
| [0016](0016-baseline-workspaces-installs-tests.md) | The baseline: workspaces, installs and tests, Node.js first | Accepted |
| [0017](0017-agent-loop-in-the-sandbox.md) | The agent loop runs in the sandbox, with read-only tools | Accepted |
| [0018](0018-builder-changes-stay-in-the-loop.md) | The builder's changes stay in the agent loop, and leave as one manifest per phase | Accepted |
| [0019](0019-agents-defined-in-markdown-files.md) | Each agent is defined in a Markdown file | Accepted |
| [0020](0020-retrying-temporary-failures.md) | Retrying temporary failures of the model provider and GitHub | Accepted |
| [0021](0021-one-package-from-signed-tags.md) | One npm package, built from the workspace and published from signed tags | Accepted |
| [0022](0022-software-factory-phases.md) | From one repository to a software factory, in nine phases | Accepted, amended by 0023 and 0024 |
| [0023](0023-one-process-and-labels-to-steer.md) | One process for every repository, and labels to steer by | Accepted (amends Sections 4.1 and 4.2, 0013 and 0022) |
| [0024](0024-a-local-dashboard.md) | A dashboard on this machine, behind a token | Accepted, amended by 0025 (amends 0022) |
| [0025](0025-merging-from-the-dashboard.md) | A person can merge from the dashboard | Accepted (amends 0024) |

## Template

```markdown
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context
## Decision
## Consequences
## Alternatives considered
```
