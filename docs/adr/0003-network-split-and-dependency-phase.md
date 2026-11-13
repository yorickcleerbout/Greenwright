# 0003. Model access XOR egress, with a dedicated dependency-install phase

- Status: Accepted
- Date: 2026-11-13

## Context

The first draft gave the builder sandbox both the model proxy and access to package registries. A sandbox that can both receive model-generated instructions (possibly injected) and reach the internet is a direct exfiltration path: data can be encoded in registry requests, or a typosquatted package's install script can phone home. The phase verifier also had registry access, although it only needs to run tests.

## Decision

**No sandbox ever has both model access and internet egress.**

| Sandbox | Model proxy | Egress |
|---|---|---|
| Intake, spec writer, planner, builder, reviewers | Yes | No |
| Dependency install | No | Allowlisted registries only, via the egress proxy |
| Baseline / verifier | No | No |

- Sandboxes run on container networks created with `--internal`; the model proxy and the egress proxy are the only reachable services, attached per profile.
- The builder cannot install packages. It emits a `dependency_request`; the orchestrator checks it against the dependency policy (allow/deny lists, per-run cap, OSV lookup) and runs the install sandbox, which has no agent in the loop. Install scripts are disabled unless the package is in `deps.allow_scripts`.
- Installed dependencies are mounted read-only into the builder and verifier sandboxes.
- Every sandbox gets a per-run model-proxy token bound to its run, agent and budget, revoked when the run ends.

## Consequences

- Positive: the remaining outbound channel from agent-influenced code is the model provider the operator chose, which is unavoidable and controlled by `allowed_providers`.
- Positive: new dependencies become explicit, reviewable events listed in the PR.
- Negative: an extra round trip when the builder needs a dependency; the planner's "expected new dependencies" lets Greenwright pre-install them before the build starts.
- Negative: tests that need the network (integration tests against live services) cannot run in the verifier; they must be excluded via `tdd.quarantine` or mocked.

## Alternatives considered

- **Registry access through a read-only caching mirror for the builder**: reduces but does not remove the exfiltration channel (request paths and package names still carry data).
- **Pre-install everything from the lockfile only, forbid new dependencies**: simplest and safest, but too restrictive for real feature work; available as `deps.max_new_per_run: 0`.
