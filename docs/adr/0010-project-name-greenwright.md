# 0010. Project name: Greenwright

- Status: Accepted
- Date: 2026-11-13

## Context

The working name `agentic-factory` (with `/factory` commands and `factory:*` labels) was descriptive but generic, hard to search for, and likely to collide with other projects. Common single words (Slipway, Instar, Heinzel, Kiln and others) were already in use by AI-agent or developer tools.

## Decision

The project is named **Greenwright**. A *wright* is a craftsman who builds things (shipwright, wheelwright, playwright); *green* is the goal of every red-green-refactor cycle. Tagline: "From issue to green."

| Thing | Name |
|---|---|
| Project, npm package, CLI binary | `greenwright` |
| npm scope for internal packages | `@greenwright/*` |
| Slash commands | `/wright approve <spec-hash>`, `/wright revise`, `/wright retry`, `/wright cancel`, `/wright status` |
| Labels | `wright` (trigger), `wright:<state>` (state mirror) |
| Check runs | `greenwright / review: <reviewer>`, `greenwright / tdd`, `greenwright / config` |
| Repo config directory | `.greenwright/` |
| Host config directory | `~/.greenwright/` |
| Branches | `greenwright/issue-<number>` |
| Write markers | `<!-- greenwright:v1 … -->`, `Greenwright-Run:` commit trailer |
| Personal GitHub App | "Greenwright (<owner>)" |

The short `wright` is used where people type or read often (commands, labels); the full `greenwright` is used where uniqueness matters (packages, checks, branches, markers).

## Consequences

- Positive: distinctive and searchable; the name explains the test-first approach.
- Negative: the names must be reserved before public announcement (npm package and scope, GitHub organization, domain), and a trademark search is still to be done.

## Alternatives considered

- **Issuewright, Tinkerwright**: also unused, but more literal or more playful, and less tied to the TDD focus.
- **Tomte**: evocative (helper that works at night) but already used by several hundred repositories, including a Linux configuration tool.
- **Verdigris**: strong red-to-green metaphor, but the npm name is taken, a company uses it as its brand, and it is hard to spell.
