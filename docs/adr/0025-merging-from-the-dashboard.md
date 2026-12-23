# 0025. A person can merge from the dashboard

- Status: Accepted
- Date: 2026-12-23
- Amends: [ADR-0024](0024-a-local-dashboard.md), whose dashboard could do everything a run needs from a person except the last thing

## Context

A run waits for a person twice: for the approval of its spec, and for the merge of its pull request. The first can be given on the dashboard, the second only on GitHub. So whoever works from the dashboard leaves it at the very end of every run.

Until now the documentation could say that Greenwright never merges, without a word about how. That sentence protects something: a model's work reaches the default branch only because a person decided so. A merge button must keep that true. It also raises questions GitHub's own button does not have:

- **The merge is made with the App's token,** so to GitHub the App merges. A repository's rules hold for the App as they do for a person, unless a maintainer lets the App past them. A repository without a ruleset has no rules at all.
- **The page is a moment old.** Someone can push to the pull request between the page and the click.
- **There is no GitHub user behind the click,** only the operator of this machine (ADR-0024).

## Decision

**A person can merge an issue's pull request on the dashboard. Greenwright still never merges on its own:** no agent, label, comment, command or timer leads to a merge. The only way is an action from the dashboard's own page, with its token. Automatic merging stays what it was, a separate decision for F8.

- **Only while the run waits for it,** at `awaiting-pr-approval`, and only the open pull request from that issue's own branch into the repository's default branch.
- **The merge names a commit.** The page shows how the pull request stands and which commit that is. The action carries the commit's whole hash; Greenwright refuses another one, and passes the hash to GitHub, which refuses one that was pushed since. When a commit is pushed while the page asks "are you sure", the question goes away and the page says why.
- **Everything is looked at again right before the merge,** by the server, whatever the page showed.
- **More is asked than GitHub asks,** because a repository may have no rules:
  - every check that ran on the commit passed, required or not, and none still runs;
  - Greenwright's own `greenwright / tdd` check passed on that very commit, published by its App: a commit someone else pushed on top was not built test first, nor reviewed;
  - every check the branch requires is there;
  - GitHub says it can be merged: no conflict, no draft, not behind where the rules ask for an up-to-date branch, and every rule met, a required review among them. A state GitHub adds later is not taken for a yes.
- **What GitHub refuses stays refused.** Its reason is shown, and nothing tries another way. A branch with a merge queue is merged on GitHub.
- **It is asked twice,** and the way to the changes on GitHub comes first. The page does not show the diff: reading code is what GitHub's page is made for.
- **A merge commit when that is allowed,** because it keeps the red and green commits as they were built; otherwise a rebase, then a squash, by the repository's settings and the branch's rules.
- **It is recorded** in the status comment ("merged from the dashboard on build-box") and in the run's history. The run ends at once, without waiting to see the merge on GitHub.
- **The issue's branch is deleted after the merge,** since Greenwright made it, and only while it is still at the commit that was merged: what someone pushed later exists nowhere else. When it cannot be deleted, the log says why; the merge stands. After a merge on GitHub the branch is left to GitHub, which has a button and a repository setting for it.
- **No new permission.** The App has `contents: write` already, which is what GitHub asks for a merge. The token for it is minted when the page asks how the pull request stands, or for the merge, and never leaves the host.

## Consequences

- A run can be followed from label to merge without leaving the dashboard, except to read the changes.
- "Greenwright never merges" becomes "Greenwright never merges on its own" wherever it is said, and the threat model gains T38: a merge from the dashboard of something nobody read, or that was not checked.
- Whoever has the dashboard's token can merge what passed every check. They have the App's key already (T22), so this gives nobody a power they lacked. A repository that wants a second person asks for an approving review in its ruleset: GitHub then refuses until it is there.
- A private repository on a free plan has no rulesets, and GitHub refuses to list any. That one answer is read as "no rules", and what Greenwright asks itself still holds; any other refusal keeps the merge away, since it could hide rules that do hold.
- Where the rules ask for a review, the App opened the pull request, so its operator can approve it on GitHub as any other maintainer can.
- A repository where an optional check often fails is merged on GitHub: there a person can decide that it does not matter.
- Commit statuses, the older kind of check, cannot be listed with the permissions the App has. They still count, through what GitHub says of the pull request as a whole; the page then says only that a check failed or still runs.
- While the page of a run that waits for its merge is open, it asks GitHub how the pull request stands every 15 seconds: about five requests each time, of the 5,000 an hour an App has at least.

## Alternatives considered

- **Leaving the merge to GitHub.** The safest for a team; but for one person with one machine it is only a detour, and the checks above are stricter than GitHub's button in a repository without rules.
- **A `wright:merge` label.** A label cannot name a commit, and anyone with triage access can add one: it would need the guards of the action labels and still be weaker than the page.
- **Letting GitHub's rules decide alone.** Nothing would hold in a private repository on a free plan, where GitHub does not enforce rulesets.
- **Signing in with GitHub, so that the person merges, not the App.** It would put the right name on the merge, for an OAuth flow, a client secret and a user's token on the host, which ADR-0024 decided against for 1.x.
- **GitHub's auto-merge.** It merges later, whatever was pushed by then, and needs a setting of the repository.
- **Showing the diff on the page.** A large new surface for strangers' text, and a worse place to review code than the one people know.
