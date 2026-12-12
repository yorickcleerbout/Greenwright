# 0019. Each agent is defined in a Markdown file

- Status: Accepted
- Date: 2026-12-12

## Context

Each agent's instructions were string arrays in its request module (`INTAKE_SYSTEM`, `SPEC_SYSTEM`, `PLAN_SYSTEM`, `BUILD_SYSTEM`, `REVIEW_SYSTEM`), and its limits were spread further: the answer length next to the instructions, the turns and reading budget in the CLI. Reading or tuning what an agent is told meant reading TypeScript with every line quoted, and one agent's definition lived in three places. Prompt changes are the most frequent change in hardening real runs, and they should be easy to read in a diff.

## Decision

- **One file per agent:** `packages/agents/agents/<name>.md` for `intake`, `spec-writer`, `planner`, `builder` and `reviewer`. The body is the agent's fixed instructions, sent as the system prompt exactly as written. A frontmatter holds what the code needs: `name` (must be the file's), `description`, `max_tokens`, and `max_turns` with `read_budget` for the agents that run the agent loop.
- **A strict, tiny frontmatter, read without a dependency:** one `key: value` per line, no nesting or quoting, numbers from 1 to 1,000,000 with `_` allowed between digits. Anything else is refused with the file's name and the reason, rather than read in some surprising way, as full YAML would allow.
- **Read once, at start; a broken file stops Greenwright.** The files ship inside `@greenwright/agents`, so a missing or broken one is a broken install, never something to work around at run time.
- **Greenwright's own files only.** Agent definitions are never read from a target repository or the host config. Repository guidance reaches agents as data (`AGENTS.md`, `CONTRIBUTING.md`, read with their tools) and through skills (Section 12), so nothing an untrusted repository holds becomes an agent's instructions.
- The request builders keep their exported names (`*_SYSTEM`, `*_MAX_TOKENS`), now taken from the files, so nothing that uses them changes.

## Consequences

- Positive: an agent's whole definition is one readable file; a prompt change is a plain-text diff that reviewers can follow.
- Positive: tests check every file parses, and that each agent gets its own instructions and limits.
- Negative: the instructions are no longer type-checked text next to the code that relies on their wording (the answer formats); the request and answer tests keep checking that the instructions name each field.
- Negative: one more kind of file to ship with the package; a future bundled build must copy `agents/` alongside the sandbox program.

## Alternatives considered

- **YAML frontmatter through a YAML library:** more expressive than needed, one more dependency, and loose parsing (types guessed from text) where a strict refusal is wanted.
- **Agent files that a repository may override:** would let an untrusted repository rewrite an agent's rules, including the rule to treat its own content as data. Repository-specific guidance belongs in skills, which add to the instructions and never replace them.
- **Keep the prompts in code:** type-safe, but hard to read and spread over several modules.
