# 0013. Commands from comments: cursor, gates and order

- Status: Accepted
- Date: 2026-11-18
- Amends: Section 4.2 (acknowledgements)

## Context

Maintainers steer Greenwright with `/wright` commands in issue comments (Section 4.2). Comments are untrusted text written by anyone who can comment, the same comment can be read many times (every poll, every restart), and a command such as an approval or a cancel must take effect exactly once. Greenwright also has to tell the commenter what happened without adding noise to the issue.

## Decision

- **Only new comments.** Each tracked issue has a **comment cursor** in the store: the id of the last handled comment and a time. A comment counts only if its id is above the cursor **and** it was created at or after the cursor's time; old comments that are edited later never count. A newly tracked issue starts its cursor at the moment it is tracked; issues tracked before the cursor existed start at the moment of the store upgrade. The cursor never moves backwards.
- **Three gates, in order.** A comment becomes an action only after (1) the parser finds exactly one well-formed command outside code (Step 2), (2) the author has the permission the command needs (write for approve, revise, retry and cancel; triage for status), read from GitHub's per-capability flags at the moment of processing, and (3) the state machine accepts the event, including the spec-hash binding of approvals (ADR-0005).
- **Exactly once.** For each comment, the decision is made, then the cursor moves past the comment, then the reaction is added. A crash can at worst lose a reaction, never repeat a command. A comment that cannot be decided (for example, GitHub does not answer the permission check) stops processing without moving the cursor, so it is read again on the next poll.
- **Agents first, then commands.** On each handling of an issue, the agents run until the issue waits, then new comments are read, then the agents run again if a command moved the issue. An approval written while the spec was still being written thus finds the issue at the gate it is meant for.
- **Reactions instead of replies.** Greenwright answers each command with one reaction: 👍 carried out, 👎 refused (missing permission, or the state machine refused it), 😕 a `/wright` line that could not be parsed. Ordinary comments get no reaction. Greenwright never reads its own comments as commands and never copies comment text into its own comments.

## Consequences

- Positive: commands are applied exactly once across polls and restarts, and in the order they were written.
- Positive: a maintainer can see at a glance whether a command worked, without an extra comment per command.
- Negative: this amends Section 4.2, which planned 👀 on acceptance and ✅ or ❌ when done, and silence towards users without permission. Commands complete within one poll, so a separate "accepted" reaction adds nothing. A 👎 towards a user without permission is kept: a reaction carries no text and notifies no one else, so it cannot be used for spam amplification, while it tells a triager why their approval did nothing.
- Negative: `/wright revise` notes are parsed and validated but not yet passed to the spec agent, which is still a stand-in.

## Alternatives considered

- **Reading every comment on every poll and remembering handled ids in memory:** lost on restart, so commands would run twice.
- **GitHub's `since` parameter alone:** it filters on the update time, so an old comment edited today would be read as new.
- **Replying with a comment per command:** noisy, and a reply could be used to amplify spam.
