# 0002. Host orchestrator that never touches untrusted git trees

- Status: Accepted
- Date: 2026-11-13

## Context

The orchestrator runs as a plain host process so it does not need the container runtime socket mounted into a container (which would be equivalent to root). The first draft also had the orchestrator push the builder's branch from the host. That means running `git` on a working tree produced by an agent, which exposes the host to repository-controlled behavior: hooks, `.gitattributes` filters and smudge/clean drivers, submodule URLs, symlinks pointing outside the tree, and very large or crafted objects.

## Decision

1. The orchestrator stays on the host as the only privileged component.
2. The host **never** checks out, hooks into, or runs git porcelain on content controlled by an agent or contributor. All git working-tree operations happen inside sandboxes.
3. Sandboxes return code changes as **commit manifests**: one JSON document per commit with the message and, per file, path, mode and content (or a deletion marker).
4. The orchestrator validates each manifest with the policy engine (protected paths, limits, binaries, symlinks, submodules, modes, secret scan), sends it to a fresh verifier sandbox, and then creates the commit through the GitHub Git Data API (blobs → tree → commit → ref update) with the App's installation token.

## Consequences

- Positive: the host's attack surface for repository content is reduced to JSON parsing and policy checks, which are pure functions and fuzzable.
- Positive: every change passes the same diff policy regardless of builder engine.
- Positive: commits created by the App through the API are shown as verified by GitHub, so repos that require signed commits work. (To be confirmed in the skeleton milestone.)
- Negative: more API calls per commit than a single `git push`; acceptable given small TDD commits, and batched per commit.
- Negative: CLI builder engines (Claude Code, Codex CLI, Gemini CLI) need an adapter that converts their local commits into manifests inside the sandbox.

## Alternatives considered

- **Push from the host with hardened git settings** (`core.hooksPath=/dev/null`, no submodules, filters disabled): workable, but relies on remembering every dangerous git feature now and in future git versions.
- **Push from inside the sandbox with a token**: violates the rule that agents never hold GitHub credentials.
- **Transfer git bundles to the host**: avoids checkouts, but still parses untrusted git objects on the host and loses the per-file policy view.
