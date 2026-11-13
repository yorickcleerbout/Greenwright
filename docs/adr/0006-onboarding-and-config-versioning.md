# 0006. Onboarding PR, double opt-in, versioned config and pinned presets

- Status: Accepted
- Date: 2026-11-13

## Context

Greenwright must be easy to add to new repositories, and adding it must be an explicit, reviewable decision by the repo's maintainers. The first draft relied on the host operator listing repos in host config and the repo owner hand-writing `.greenwright/config.yml`, with no versioning, no shared defaults and no setup verification.

## Decision

- **`greenwright repo add owner/repo`** checks the App installation, adds the repo to host config, creates labels, detects ecosystem and commands, runs the baseline, and opens an **onboarding PR** that adds a generated, commented `.greenwright/config.yml`.
- **Double opt-in**: Greenwright acts on a repo only when it is in host config, the App is installed on it, *and* `.greenwright/config.yml` exists on the default branch. Merging the onboarding PR is the maintainers' explicit consent.
- **Zero-config defaults**: only `version` is required; everything else is defaulted or detected. If the repo has a devcontainer and the host allows it, the sandbox image is built from it, with privileged options ignored.
- **Versioned schema**: `version: 1`. `greenwright repo migrate` opens a PR to upgrade to newer schema versions. The schema is published as JSON Schema.
- **Presets** via `extends`, which must reference a host-trusted source and be pinned to a commit SHA. Presets follow the same tighten-only rule as repo config.
- **`greenwright doctor`** verifies installation, labels, ruleset, merge settings, CI-secret exposure, config validity, baseline and runtime, and prints fix instructions without changing settings.
- `AGENTS.md` and `CONTRIBUTING.md` from the default branch are used as repository context.

## Consequences

- Positive: adding a repo is one command plus one merge; the onboarding PR documents what Greenwright will do and is reviewable like any change.
- Positive: organizations can standardize via presets without being able to weaken host limits.
- Positive: config evolution has a defined upgrade path.
- Negative: more surface to build (detection per ecosystem, migrations); v1 limits detection to Node, Python, Java, Go and .NET.

## Alternatives considered

- **Activate on App installation alone**: one step less, but no explicit, reviewable opt-in and no place to show detected settings.
- **Unpinned presets** (branch or tag references): convenient, but a preset change would silently change every repo's behavior.
- **Org-wide config in the `.github` repository**: may be added later as a preset source; not needed for v1.
