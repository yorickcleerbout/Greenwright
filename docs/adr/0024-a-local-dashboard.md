# 0024. A dashboard on this machine, behind a token

- Status: Accepted
- Date: 2026-12-22
- Amended by: [ADR-0025](0025-merging-from-the-dashboard.md), which adds merging
- Amends: F2 in [ADR-0022](0022-software-factory-phases.md), and settles the question [ADR-0023](0023-one-process-and-labels-to-steer.md) left open about signing in

## Context

Phase F2 of [ADR-0022](0022-software-factory-phases.md) adds a dashboard: the runs, their live output, cost per issue, time to merge, and the approvals that wait for a person. [ADR-0023](0023-one-process-and-labels-to-steer.md) decided that it can act as well (approve, revise, retry, cancel), straight through the orchestrator, never by adding labels, and left open whether a dashboard needs a GitHub sign-in.

It is Greenwright's first network listener, and its pages show text that strangers wrote: issue titles, comments, and the output of agents that read them. Three things it needs are not there yet:

- **Merges are never seen.** The state machine has `pr.merged`, but nothing sends it: an issue stays at `awaiting-pr-approval` after its pull request is merged, so there is no time to merge, and the run is never over.
- **The store keeps too little:** each issue's state, when it last changed, and what it spent. No title, no pull request, no history of states.
- **Output exists only as printed lines,** in the terminal or the log file.

## Decision

### Where it runs

- **In `greenwright start`,** the one process that serves every repository (ADR-0023). It has the store, the run slots and every line of output, and its actions reach the orchestrator without a second process or a socket between them. `greenwright watch` has no dashboard.
- **On by default,** because it is the main way to see and steer the factory. The host config's `dashboard.enabled: false` turns it off, and `dashboard.port` changes the port (default 7333).
- **If the port is taken, `start` goes on without the dashboard** and says why, in the log and in `greenwright doctor`: watching repositories matters more than the page.

### Who can reach it

- **It listens on `127.0.0.1` only.** No setting makes it listen anywhere else in 1.x. From another machine, the documented way is an SSH tunnel (`ssh -L 7333:127.0.0.1:7333 build-box`, with the same port on both sides, since the `Host` check knows only its own), which brings the operator's own sign-in to that machine.
- **Every request for data needs the dashboard's token,** because other users of the same machine, and web pages in its browser, can reach `127.0.0.1` too. `start` creates `~/.greenwright/dashboard.token` once: 32 random bytes, as private as the App's key. Deleting it and restarting makes a new one, which is how it is rotated. The page's own files need no token, since a browser cannot send a header when it opens an address; they are the same for everyone and hold nothing.
- **The token travels in a header, never in a cookie.** `greenwright dashboard` prints the address with the token after `#`, which a browser never sends to a server or logs. The page moves it into the tab's session storage, removes it from the address bar, and sends it as `Authorization: Bearer` on every request. A cookie would be sent by the browser on another site's behalf; a header has to be set by the page's own script.
- **The server refuses a request whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>`,** so a website whose name is made to point at `127.0.0.1` (DNS rebinding) is refused before the token is even looked at. A request that changes anything must also come from the dashboard's own origin, with a JSON body of at most 16 KiB.
- **The token is compared in constant time,** and a wrong one is answered like a missing one.
- **The server proves that it is Greenwright's before the token goes near it.** While `start` does not run, a program of another user could listen on the port and read the token from the address a person opens. So `greenwright dashboard` first sends a random nonce, and prints the address only when the answer is that nonce's HMAC under the token, which only the token's holder can make.
- **`greenwright dashboard` prints the address and does not open it.** Starting a browser with it would put the token in a process's arguments, which every user of the machine can list; Greenwright keeps no secret there (as with the API key).
- **No GitHub sign-in.** Whoever can open the dashboard can read the token, so they are the host's operator, who holds the App's key already; a GitHub sign-in would add an OAuth flow, a client secret and a session store without keeping anyone out who is not already in. This settles ADR-0023's open question for 1.x. A dashboard shared by a team, with its own sign-in, would need a new ADR.

### What the page may do with strangers' text

- **Text from GitHub, models or repositories is only ever inserted as text** (`textContent`), never as HTML. One kind of Markdown is shown formatted: a spec and its plan, which Greenwright writes in a fixed format of its own. The page's own few lines for that know headings, lists, bold, code and paragraphs, and make elements, never markup. Everything else in it, such as HTML, links and images, is shown exactly as written: it does nothing, and nothing a person approves is hidden from them. No Markdown library is used.
- **A strict Content-Security-Policy:** `default-src 'self'`, no inline script or style, no `eval`, `frame-ancestors 'none'`. Every file the page uses comes from the package; nothing is loaded from anywhere else.
- **The other headers:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, and the JSON API answers only `application/json`.
- **Links go to `https://github.com/` only,** besides those within the page, built from the repository's name and numbers, never from text.

### What it shows

- **A board of every run,** with a column for each part of its way: Ready, Plan, Approve, Build, Merge, Done. Ready holds the labelled issues that are not picked up yet, from the newest list of each repository, and those whose turn has not come. Polls are a minute apart, and there is none while agents work; so an open page has that list read again, at most every four seconds, with the ETag of the last one, so an unchanged list costs nothing of GitHub's rate limit. A new issue on it makes a poll due at once. Approve and Merge wait for a person, and are marked so. A failed or blocked run stays in the column where it stopped, with all of them always shown; Done lists the newest 50.
- **Per run, beside the board:** its seven stages, from reading the issue to the merge, with how long each took, who let it through (a label, a comment command, the dashboard) and its output, live for the one at work; what the stage it is in needs, and what to do about it; tokens and cost; links to the issue and the pull request.
- **The spec and the plan, at the gate:** read from Greenwright's comment on the issue, and shown only when they hash to the spec that waits. So what a person approves on the page is the text they read there; the buttons wait until it is there. When GitHub does not give it, the page says so and links to the comment. Behind an approval that was given, it can be opened again while the run is built from it.
- **The same runs as a list,** for one repository or all of them.
- **The agents, in a tab of their own:** what each is told, exactly as its file in the package has it, its model and its limits. They are read only (ADR-0019).
- **Totals:** spend this month, and the median time to merge, from picked up to merged.

### What it does

- **Approve, revise (with the notes in a text box), retry and cancel,** as ADR-0023 decided. They go through the same state machine as labels and comment commands. An approval names the spec hash the page showed, and is refused if the spec has changed since.
- **A cancel stops the agent that is at work,** by ending its sandbox. A label or a command is read between runs, so it waits for the agent; on the page, waiting for up to half an hour of paid work to end is not what "cancel" says. It is asked about twice, since it cannot be undone.
- **The others take effect at once too:** the repository's next poll is due immediately. An agent that works on another issue of the same repository is finished first, as for labels.
- **An issue that is closed, or has lost its trigger label, can only be cancelled:** no poll looks at it, so anything else would seem to work and never happen.
- **The status comment records each one** ("approved from the dashboard on build-box"), with the host's name, since the dashboard has no GitHub user to name. For a revision it shows the start of the notes, so that others who follow the issue see why its spec changes.

### What it needs first

- **Merge detection:** every few polls, `start` (and `watch`, which shares its repository watcher) looks at the pull request of each issue at `awaiting-pr-approval`. Merged sends `pr.merged`: the run is over, the state label is removed, and the status comment says so. Closed without merging cancels the run, with that as the reason: closing the pull request is a maintainer's no.
- **Store layout 6:** each issue's title, its pull request number, when it was picked up and when it was finished; and a `changes` table of every state change, with its time and its source, and the person's login where one moved it. A merge or a close is dated by GitHub, not by when it was seen. The store stays a cache of GitHub: an issue rebuilt from its status comment starts its history at the rebuild.
- **Store layout 7:** what each agent run used, and when. The issues' totals carry no dates, so they cannot say what was spent this month; runs before 1.4 are not in it.
- **What each stage says while it works, live:** Greenwright's progress; each step of an agent, as the agent loop reports it from inside its sandbox (what it said, the files it read and wrote, what it searched for, and what it was refused; never what a file holds); and each line the install and the tests print. Only the progress goes to the terminal and the log, as before: the rest would flood them.
- **That output is kept in `~/.greenwright/output`,** one file per issue, private like the App's key, so it can be read after a restart: the last 500 lines of each stage, of the 50 issues that said something last. It is written a moment later, together, never line by line. Without the folder `start` says so, and the dashboard works without output. Nothing is kept when the dashboard is off.
- **Everything a sandbox prints is untrusted:** a report that is not a step is dropped, one run tells at most 1,000 steps, control characters and terminal commands are taken out, and a line is cut at 300 characters, before it is kept or shown.
- **The page asks for the lines after the last one it has,** once a second while the open run's agents work, instead of holding a stream open: the browser's `EventSource` cannot send the token in a header, and a request a second to the same machine costs nothing, survives a restart of `start`, and leaves nothing open when it stops.

### How it is built

- **No new runtime dependency:** `node:http` for the server, and a page of plain HTML, CSS and TypeScript compiled by `tsc`, in a new package, `@greenwright/dashboard`. The shrinkwrap stays as small as it is.
- **The JSON API is the page's, not a public interface:** it is not part of the compatibility promise, and can change in any release. Scripts keep using the command line and the labels.

## Consequences

- Greenwright listens on a port for the first time. The threat model gains a trust boundary (B6, browser → dashboard) and three threats: another local user or a web page using the dashboard (T35), strangers' text run as script in it (T36), and an action from the dashboard that does something its operator did not see (T37).
- The run of an issue ends when its pull request is merged or closed, so `awaiting-pr-approval` no longer stays forever, and the state label goes away on merge as Section 4.1 always said.
- The store moves to layout 7, with a copy of the store as it was kept as before.
- F2 had nine parts at first: this ADR, merge detection, the store, the server, the pages, live output, the actions, the spec on the page, and the docs. A tenth followed from the first trial: the Ready column, and an issue on GitHub that follows every step. Merging from the page was the eleventh ([ADR-0025](0025-merging-from-the-dashboard.md)); the twelfth was the bar at the side, with a tab for the runs and one for the agents. Naming and editing the agents come next, before 1.4 is released.

## Alternatives considered

- **A GitHub sign-in (OAuth) in F2:** keeps out no one who can read the token, and adds a client secret to the host, a callback address that must be registered with the App, and sessions to expire. Left for a shared, team dashboard, if one is ever wanted.
- **A cookie set from the token:** simpler for the page, but a browser attaches it to requests that other sites make, so every action would need a separate defence against cross-site requests. A header cannot be sent cross-site without the page's own script.
- **A Unix socket or named pipe instead of a port:** browsers cannot open one.
- **Listening on every address, behind the token:** one weak or leaked token would expose the factory to the network. An SSH tunnel does the same with the operator's own sign-in.
- **A framework for the page (React, Vue, Svelte):** dozens of packages in the shrinkwrap for a few pages; the CSP and `textContent` rule are easier to keep in plain code.
- **A separate `greenwright dashboard` server:** would need a second way into the orchestrator to act, and a copy of the live output.
- **Keeping live output in the store:** many writes to the file that holds what runs depend on, for lines nobody misses when they are gone.
- **Keeping it in memory only,** as this ADR first said: a run that failed overnight could not be looked into after a restart, and the log file never had the agents' steps or the tests' output.
- **Server-sent events:** the token would have to be in the address, where it ends up in logs, or the page would have to read the stream by hand.
