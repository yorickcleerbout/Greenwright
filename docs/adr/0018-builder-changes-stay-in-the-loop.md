# 0018. The builder's changes stay in the agent loop, and leave as one manifest per phase

- Status: Accepted
- Date: 2026-12-08

## Context

The builder is the first agent that changes code. ADR-0002 already says how code leaves a sandbox: as a commit manifest, checked on the host and committed through the Git Data API, so the host never runs git on a tree an agent wrote. Section 8.3 gave the builder a read/write checkout and the installed dependencies, as a coding-agent CLI would need: it edits files on disk and runs the tests itself.

The native builder (Section 5.4) runs Greenwright's own agent loop (ADR-0017). It has to change files, read back what it changed, and hand the host exactly what changed in a phase. A writable mount would put agent-written files on the host's disk, where the host would have to find out what changed by reading an untrusted tree, links and all. Running the tests in the builder's sandbox would run agent-written code next to the run token, which is what the verifier's sandbox, with no network at all, is for.

## Decision

- **Three writing tools, for the builder only:** `write_file` (a whole file), `edit_file` (one piece of text that must appear exactly once) and `delete_file`. The host turns them on through the loop's input (`tools: "build"`), which follows from the builder's profile, never from anything the model says. Other agents get the read-only tools of ADR-0017 alone.
- **Changes never touch the disk.** The loop keeps every change in memory, by path. The reading tools see the repository as the changes left it: a written file is read, listed and searched with its new content, a deleted one is gone, and a folder the changes made is listed. Each tool refuses, with an error the model can read, a path that is not a plain relative path inside the repository, git's own files in any case, a folder, a file inside a file, and any link on the way. A phase changes at most 100 files of at most 1,000,000 characters each, as a manifest allows. An executable file stays executable. Writing never counts against the reading budget, so a builder that has read its fill can still finish.
- **One manifest per phase.** When the model answers, the loop prints its final message with the changed files (in path order, without files written back exactly as they were). On the host, the builder's answer gives the commit message (with the phase's prefix: `test(red): `, `feat(green): ` or `fix(green): `, `refactor: `), and the message and the files go through `parseManifest` and `checkManifest`, exactly as any other manifest. A red or green phase that changed nothing fails; a refactor may change nothing.
- **The builder's sandbox reads the code and runs nothing.** Its profile becomes: the code read-only, no dependencies, the model proxy only. No sandbox profile mounts the code writable any more, and no sandbox that reaches a model has the dependencies. The verifier (Section 6.1) runs the tests on each manifest in its own sandbox, and its report reaches the builder's next attempt as data.

## Consequences

- Positive: nothing an agent writes lands on the host before it is a checked manifest; the host never diffs or walks an agent-written tree.
- Positive: the builder's sandbox is as small as the planner's, and agent-written code only ever runs where no network, token or model is.
- Positive: the tools are the same for every provider, as in ADR-0017.
- Negative: the builder cannot run the tests itself to check its work; it learns from the verifier's report instead, one attempt at a time. That costs extra attempts on hard cycles, bounded by the run's budget.
- Negative: whole files travel in the conversation when written, so the reading budget is lower for the builder (500,000 characters) to keep within the model proxy's 1 MB.

## Alternatives considered

- **A writable checkout, diffed on the host after the run:** the host would read an untrusted tree (links, special files, huge folders) to find out what changed, which ADR-0002 rules out.
- **A writable checkout, diffed inside the sandbox:** safe for the host, but two copies of the truth (the disk and what the model believes it wrote), and the diff program would be one more thing to trust.
- **Letting the builder run the tests:** the shortest feedback loop, but it runs agent-written code beside the run token, with the model proxy reachable. It can come back with a separate test sandbox per call, if the verifier's round trip proves too slow.
