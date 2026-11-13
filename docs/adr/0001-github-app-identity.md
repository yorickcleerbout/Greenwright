# 0001. Self-hosted GitHub App as Greenwright's identity

- Status: Accepted
- Date: 2026-11-13

## Context

The first draft used a dedicated bot user account authenticated through `gh` with a fine-grained personal access token. That approach has several problems for an open-source, security-focused tool:

- Fine-grained PATs are long-lived (up to a year), so a leak has a long window.
- GitHub's terms limit machine accounts to one free account per person, which complicates documentation for organizations.
- Commit statuses, the only gate mechanism available to a user account, can be posted by anyone with write access, including CI jobs, so review gates can be forged.
- Adding a repository means inviting a collaborator and editing a token's repository list.

## Decision

Greenwright acts on GitHub as a **GitHub App that each user creates for themselves** through the App Manifest flow, run by `greenwright init`. The App is private to the user's account or organization. There is no central, shared App.

- The App private key stays on the host (`0600` file or OS keychain).
- The orchestrator mints short-lived installation tokens, scoped to one repository and the minimum permissions per operation batch.
- The App is granted Contents, Issues, Pull requests and Checks (read & write), Metadata (read), optionally Administration (read) for `doctor`, and **not** Workflows.
- Polling remains the default event source; webhooks are optional and verified with the App's webhook secret.

## Consequences

- Positive: tokens expire after an hour; the Checks API becomes available (ADR-0004); adding a repo means adding it to the App installation; no ToS concerns about machine accounts; the missing Workflows permission makes GitHub itself reject workflow edits.
- Positive: actions appear as `<app-name>[bot]`, making Greenwright activity easy to recognize and audit.
- Negative: `init` is slightly more involved than `gh auth login` (one browser step), and the user must manage the App private key, including rotation.
- Negative: an App cannot own a fork, so a "work from a fork" mode for CI-secret isolation is not available; CI-secret exposure is handled by guidance and audits instead (threat T17).

## Alternatives considered

- **Bot user + fine-grained PAT** (previous draft): simpler setup, but weaker on every point in the context.
- **Central public App operated by the project**: easiest for users, but turns the project into a hosted service holding everyone's credentials, which is a non-goal.
- **GitHub Actions as the runtime**: easy to import, but runs untrusted-issue-triggered agents inside the target repo's CI with its secrets nearby, and gives far less control over sandboxing.
