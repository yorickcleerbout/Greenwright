# The dashboard

Since 1.4, `greenwright start` serves a dashboard on the machine it runs on. It shows every run in every repository, what each agent is doing right now, and what waits for you, and you can do from there what the action labels do: approve a spec, ask for changes, retry and cancel. You can merge the pull request there too.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-board-dark.png">
    <img src="images/dashboard-board-light.png" alt="The board: runs in the columns Ready, Plan, Approve, Build, Merge and Done, with the ones that wait for a person outlined">
  </picture>
</p>

The dashboard needs no setup. It listens on this machine only, behind a token, and nothing it shows leaves the machine.

## Open it

With `greenwright start` running, in a terminal or [as a service](running-as-a-service.md):

```sh
greenwright dashboard
```

```text
Open this in a browser on this machine. It holds the dashboard's token, so keep it to yourself:
http://127.0.0.1:7333/#<token>
```

Open that address. The page takes the token out of the address bar and keeps it for that tab only, so **each new tab needs the address again**; reloading a tab does not. Without the token the page says how to get it, and shows nothing else.

The command prints the address and does not open it, because a program's arguments can be read by every user of the machine. It also checks first that it is Greenwright that answers on the port, so your token never goes to another program.

## Find your way

The bar at the side has a tab for each part: **Runs**, with how many of them wait for you, and **Agents**. Each tab, run and agent has an address of its own, so the back button works and you can bookmark them. On a narrower screen the bar shows icons only; on a phone it is at the top.

## The board

Each run is a card, in the column for the part of its way it is in:

| Column | The run |
|---|---|
| **Ready** | has not begun: an issue with the `wright` label that Greenwright will pick up, in that order, or one that waits for its turn |
| **Plan** | reads the issue, runs the existing tests, and writes the spec and plan; an issue with questions for its author waits here |
| **Approve: you** | waits for someone to approve its spec |
| **Build** | is built and reviewed |
| **Merge: you** | has a pull request that is ready for a person to review and merge |
| **Done** | is over: merged, cancelled or declined; the newest 50 |

A card with an outline waits for a person, and says for what. A failed or blocked run stays in the column where it stopped, in red. A card whose agent is at work shows the last thing it did. An issue that is not picked up yet has no run to open: its card opens the issue on GitHub. While the dashboard is open, a label you add shows here within about ten seconds. If nothing else is at work in that repository, Greenwright starts on the issue right after, and the next ones wait here; without the dashboard open, it looks for new issues once a minute. An issue whose label was added by someone who may not start runs does not show at all.

At the top are the agents at work and how many may be at once, what the runs have cost this month, the median time from picked up to merged, and this machine's name. *List* shows the same runs as a table, and the menu beside it narrows both to one repository. A repository that cannot be watched is named above the board, with the reason. The tab's title counts the runs that wait for you.

## The agents

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-agents-dark.png">
    <img src="images/dashboard-agents-light.png" alt="The Agents tab: the five agents at the left, and the spec writer's model, limits and instructions">
  </picture>
</p>

*Agents* lists the five agents that do the work, in the order they work, with the stage each works in. Open one to read what it is for, which model your host config gives it, how long its answers and its runs may be, and its instructions: every run of it starts with those. They are Greenwright's own, from its package, and can only be read here.

## One run

Click a card to open the run beside the board. The address in the address bar is the run's own, so the back button works. Escape closes it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-run-dark.png">
    <img src="images/dashboard-run-light.png" alt="One run: its seven stages, with the build at work and its output live" width="640">
  </picture>
</p>

Its seven stages show how long each took, and who let it through. **Click a stage to read what it said:**

- Greenwright's own progress;
- each step of the agent: the files it read and wrote, what it searched for, what it was refused, and what it said along the way;
- every line the install and the tests printed, with passed tests in green and failed ones in red.

The stage at work is open and follows along. Scroll up to read, and it stays where you are; *Follow again* takes you back to the end.

The output is kept in `~/.greenwright/output`, readable by you alone, so a run that failed overnight can still be read after a restart: the last 500 lines of each stage, for the 50 issues that said something last. The log keeps only the progress, as before.

## Steer a run

| Button | When | What it does |
|---|---|---|
| **Approve this spec** | the spec waits for approval | Starts the build of exactly the spec and plan on the page |
| **Ask for changes** | the spec waits for approval | Has the spec and plan rewritten with the notes you type, at most 4,000 characters |
| **Retry** | the run failed or is blocked | Goes on where it stopped |
| **Merge** | the pull request can be merged | Asks once more, then merges exactly the commit on the page; see [Merging](#merging) |
| **Cancel this run** | the run is not over | Asks once more, then stops the run for good |

- **You approve what you read.** The spec and plan are on the page, above the buttons, read from Greenwright's comment on the issue and checked against the hash of the spec that waits. If the spec changed in the meantime, the approval is refused. After the approval, click *Your approval* to read them again.
- **It happens at once,** without waiting for the next poll. In one repository, Greenwright still works on one issue at a time: a build you approve while another issue of that repository is at work starts after it.
- **A cancel stops the agent that is at work,** which a label or a comment cannot: those are read between runs. What the run spent still counts. A pull request that is open already stays open.
- **The issue on GitHub follows at once:** its state label changes, and its status comment says what was done, such as "approved from the dashboard on build-box", with this machine's name, and the start of your notes when you asked for changes. In a public repository, everyone can read that.
- **An issue that is closed, or has lost its `wright` label, can only be cancelled,** because Greenwright no longer works on it. Open it, or add the label, first.

Answering an issue's questions stays on GitHub; the page links there.

## Merging

When a run is at **Your merge**, its page shows how the pull request stands on GitHub: how much it changes, every check on its newest commit, and whether it can be merged. **Read the changes on GitHub** opens the diff. **Merge** asks once more, names the commit, and merges it. The run is over then, GitHub closes the issue, and Greenwright deletes the branch it built on, unless someone pushed to it after the merge.

Greenwright never merges on its own: only this button does, and only when

- every check on the newest commit passed, also those the branch does not require, and Greenwright itself checked that commit;
- there is no conflict with the default branch, and the rules of that branch are met, such as a required review;
- nobody pushed since the page showed it. If someone does while you are asked, the question goes away and you see the new state.

Otherwise the page says what is in the way, and links to the pull request. In a private repository on a free plan GitHub has no branch rules at all, so there only the checks and the conflicts count. You can always merge on GitHub instead: the run ends just the same.

It becomes a merge commit when the repository allows that, which keeps the red and green commits as they were built; otherwise a rebase, or a squash. GitHub shows your App as the one who merged, and the issue's status comment says "merged from the dashboard on build-box". For the reasons behind all this, see [ADR-0025](adr/0025-merging-from-the-dashboard.md).

There is no sign-in: whoever has the token is the operator of this machine, who can do all of this anyway. So the write access that the labels and commands need on GitHub is not asked for here.

## Settings

In `~/.greenwright/config.yml`; both apply at the next start:

```yaml
dashboard:
  enabled: true # false serves no dashboard, and keeps no output
  port: 7333
```

**A new token:** stop `start`, delete `~/.greenwright/dashboard.token`, and start it again. Every address printed before stops working. Do this if someone else may have seen the address.

## From another machine

The dashboard listens on `127.0.0.1`, and no setting changes that. To use it from your laptop when Greenwright runs elsewhere, go through SSH, with the same port on both sides:

```sh
ssh -L 7333:127.0.0.1:7333 build-box
```

Run `greenwright dashboard` on `build-box`, and open the address it prints on your laptop. Another port on your side does not work: the server refuses any address but its own.

## When something goes wrong

| You see | It means | Do this |
|---|---|---|
| *Open the dashboard with its token* | This tab has no token, or an old one | Run `greenwright dashboard` and open what it prints |
| *Greenwright does not answer, so this shows how things were at …* | `start` stopped | Start it again; the page picks up by itself |
| `✗ Nothing answers on port 7333` | `start` does not run | `greenwright start`, or `greenwright service status` |
| `✗ Port 7333 is answered by something that does not know the dashboard's token` | Another program has the port, or `start` runs since before you deleted the token | Restart `start`; if it says the port is in use, set another `dashboard.port` |
| `! No dashboard: …; watching goes on without it` | The dashboard could not start; the runs go on | The line gives the reason. `greenwright doctor` checks the port |
| *The spec cannot be shown here* | GitHub did not give the spec comment, or someone edited it | *Try again*, or read it on GitHub. If it was edited, ask for changes to get a new one |
| A run has no output for some stages | They ran before 1.4, or on another machine | Nothing: new stages have it |
| *What happened before is not known* | The run started before 1.4, or was restored from its status comment | Nothing: its history starts there |

## How it is kept safe

The dashboard shows text that strangers and AI models wrote, and it can act. So every request needs the token, in a header that no other website can send; text is only ever shown as text; and the page loads nothing from anywhere else. The decisions are in [ADR-0024](adr/0024-a-local-dashboard.md), the threats in the [threat model](threat-model.md) (T35 to T38), and the argument in the [assurance case](assurance-case.md). The page and its API are not an interface for scripts ([what stays stable](compatibility.md#not-covered)); use the command line and the labels.
