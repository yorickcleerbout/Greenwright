# 0017. The agent loop runs in the sandbox, with read-only tools

- Status: Accepted
- Date: 2026-12-02

## Context

Intake (Step 20) asks the model once: the issue is all it needs. The spec writer and the planner (Sections 5.2 and 5.3) need the code as well: what the project does, where the change belongs, which tests exist. A repository is far too large to send whole, so the model has to look around itself, asking for files and searches until it knows enough, and only then answer.

Whoever runs those lookups reads the repository's files, which are untrusted: a file can be a link to anywhere, a folder can hold millions of files, and a file's text can try to steer the model. ADR-0002 keeps the host away from untrusted trees, and Section 8.3 gives the spec writer and the planner a sandbox with the code read-only and the model proxy as their only network.

## Decision

- **The loop runs inside the agent's sandbox.** A small program (`src/sandbox/agent-loop.mjs` in `@greenwright/agents`, Node.js built-ins only, run with `node --input-type=module -e` on the pinned Node.js image) asks the model through the model proxy, runs the tools the model asks for, sends their answers back, and asks again until the model answers. Only the final message leaves the sandbox, as one line of JSON on stdout; the host checks it with the agent's own parser, as for intake.
- **Three tools, all of them only reading:** `list_files`, `read_file` (with line numbers, cut at 20,000 characters with a note on where to go on) and `search` (a literal text, ignoring case, at most 100 matching lines). Nothing the model asks for is ever run as a command.
- **Nothing outside the repository.** Every path is resolved with links followed and refused if it leaves `/workspace`; git's own files are refused; a search follows no links at all and skips `node_modules`. Binary files are refused, and files over 2 MB are read only in part. The mount is read-only in any case.
- **Bounded runs.** At most 50 turns (25 unless the host asks for fewer) and 600,000 characters of tool answers per run (400,000 by default), so the whole conversation stays under the model proxy's 1 MB request limit; at most 10 tool calls per turn. On the last turn the tools are taken away (`tool_choice: none`), so the model must answer; a model that still asks for tools ends the run with an error. Tokens and cost stay bounded by the model proxy's budget, as for every run.
- **Secrets stay off the command line.** The run token, the request and the limits reach the program on stdin. The program itself travels as an argument; it holds no secret.
- **Amended (Step 26): the program travels on stdin too.** As an argument, its 32 KB of text made the container runtime's command line longer than the 32,767 characters Windows allows, and the first real run on Windows failed with `spawn ENAMETOOLONG`. The only argument is now a boot program of a dozen lines (`AGENT_LOOP_BOOT`): it reads stdin, takes the loop's code from the input's `loop` field, imports it from a `data:` URL (the loop imports only Node's built-ins, which a `data:` URL may) and runs it on the rest. The command line stays a few hundred characters however the loop grows, on every system.

## Consequences

- Positive: the host never reads the repository for an agent; all it parses is one JSON line, as for intake.
- Positive: the tools are the same for every model provider, since they are ordinary Messages API tools run by Greenwright's own code.
- Positive: the program is plain JavaScript checked by TypeScript through JSDoc (`checkJs`), and tested both as a module and as the program the sandbox runs.
- Negative: each turn sends the whole conversation again, so a long exploration costs more tokens than a single request; the read budget and the turn limit bound it.
- Negative: the model can still read text in the repository that tries to steer it. That text can only change what the agent writes, and what it writes is checked on the host and, for the spec, approved by a maintainer before anything is built (ADR-0005).

## Alternatives considered

- **Running the tools on the host:** simpler, but the host would read untrusted files and follow their links, which ADR-0002 rules out.
- **Sending the repository in the prompt:** fails beyond small repositories, and pays for every file on every request.
- **A coding-agent CLI in the sandbox** (Claude Code, Codex CLI, Gemini CLI): a far larger program to trust and pin, tied to one provider each, and built to change files and run commands, which these agents must not. It remains the plan for the builder (Section 5.4), where changing files is the point.
