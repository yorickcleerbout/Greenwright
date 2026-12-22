# Setting up Greenwright

This guide takes you from nothing to Greenwright's first pull request on a repository you maintain. It takes about half an hour, most of it waiting for downloads. Every step says how to check that it worked, so you never have to guess where a problem started.

You will end up with:

- a GitHub App of your own, which is how Greenwright reads issues and opens pull requests (no personal token is ever used);
- `~/.greenwright/` on your machine, holding the App's private key, your API key and the host config, all readable by you alone;
- a repository with a merged `.greenwright/config.yml`, and `greenwright start` working on its labelled issues.

On Windows, `~` below is your user folder (`C:\Users\<you>`), and the commands are the same in PowerShell.

## 1. What you need

| | Why | Check |
|---|---|---|
| **Node.js 24** or later | Greenwright is written in TypeScript and runs on Node | `node --version` |
| **Podman, rootless** | Every agent runs in a container with no network except the AI model | `podman info --format "{{.Host.Security.Rootless}}"` prints `true` |
| **An Anthropic API key** | The agents' model. Create one at [console.anthropic.com](https://console.anthropic.com) | |
| **A GitHub repository you maintain** | Where Greenwright works. Start with a copy of [the example](../examples/discount-codes) | |

Installing Podman:

- **Linux:** your distribution's package (`sudo apt install podman`, `sudo dnf install podman`). It runs rootless as your own user; do not use `sudo podman`.
- **macOS:** `brew install podman`, then `podman machine init` and `podman machine start`.
- **Windows:** `winget install RedHat.Podman`, then `podman machine init` and `podman machine start`.

Docker in rootless mode also works on Linux and macOS. Greenwright refuses a container runtime that runs as root, rather than quietly using it.

> **Give the API key a low spending limit.** Greenwright counts every token against each issue's budget and stops an issue that runs out, but the limit on the key itself, set in the Anthropic console, is what bounds the cost if anything goes wrong. A limit of a few dollars is plenty to try Greenwright.

## 2. Get Greenwright

```sh
npm install -g greenwright
greenwright --version
```

The last command prints the version, such as `greenwright 0.26.0`. Every package is published by Greenwright's release workflow with provenance; `npm audit signatures` in a project that installs it checks that. To run the newest code from a clone instead, see [CONTRIBUTING.md](../CONTRIBUTING.md): there, every command below is `pnpm greenwright …`.

If `greenwright` is not found right after installing, open a new terminal, so it picks up npm's folder in `PATH`.

## 3. Create your GitHub App

```sh
greenwright init --user <your-github-login>
```

Use `--org <organization>` instead to create the App for an organization you own. Greenwright starts a page on your own machine and prints its address:

```text
Open http://127.0.0.1:53187/ in your browser and follow the steps on GitHub.
Waiting for GitHub (at most one hour; press Ctrl+C to stop)...
```

That page lists every permission the App will ask for, and why. It never asks for workflows or administration: Greenwright cannot change your CI or your repository's settings. Press the button. GitHub shows the App with the name `Greenwright (<your-login>)`; keep it or change it (App names are unique across GitHub), and create it. GitHub sends you back to the page, and the terminal ends with:

```text
✓ Created Greenwright (tara) (App ID 123456)
✓ Saved its private key to /home/tara/.greenwright/app.pem
✓ Wrote the host config to /home/tara/.greenwright/config.yml

Next: install the App on the repositories Greenwright may work on: https://github.com/apps/greenwright-tara/installations/new
```

Open that last link and install the App on the repository you want Greenwright to work on. Choose **Only select repositories**: the App only ever needs the repositories you name.

**Check:**

```sh
greenwright check --repo <owner/name>
```

Every line starts with `✓` when the App is created, its key works, and it is installed on the repository.

## 4. Save your API key

Greenwright reads the Anthropic API key from the `ANTHROPIC_API_KEY` environment variable or, when that is not set, from `~/.greenwright/anthropic.key`. The file is the easier choice: it lives next to the App's key, and only you can read it.

On Linux and macOS:

```sh
umask 077
printf '%s\n' 'sk-ant-…' > ~/.greenwright/anthropic.key
chmod 600 ~/.greenwright/anthropic.key
```

On Windows (PowerShell), the folder `init` made is already private to you, and a file made in it is too:

```powershell
Set-Content -NoNewline -Path "$HOME\.greenwright\anthropic.key" -Value 'sk-ant-…'
```

The key never goes into a config file or a command line, and Greenwright never passes it to an agent: only the model proxy holds it, as a Podman secret.

## 5. Choose the models

Open `~/.greenwright/config.yml`. `init` wrote it with comments; the parts to fill in are `models`, `agents` and `proxies`. Every key is described in [the configuration reference](config-reference.md).

**Models and prices.** List each model the agents may use, with its four prices in US dollars per million tokens, copied from [Anthropic's pricing page](https://www.anthropic.com/pricing). Greenwright counts every request with these prices, so they must be today's. The numbers below are examples only:

```yaml
models:
  claude-sonnet-5-5:
    provider: anthropic
    # Example prices: copy the real ones from the pricing page.
    prices: { input: 3, output: 15, cache_write: 6, cache_read: 0.3 }
```

**Agents.** Give each of the five agents a model from that list. One capable model for all five is a good start:

```yaml
agents:
  intake: { model: claude-sonnet-5-5 }
  spec_writer: { model: claude-sonnet-5-5 }
  planner: { model: claude-sonnet-5-5 }
  builder: { model: claude-sonnet-5-5 }
  reviewer: { model: claude-sonnet-5-5 }
```

**The image.** The proxies and the agents run on the official Node.js 24 image, pinned by its digest so it cannot change under the same name:

```sh
podman pull docker.io/library/node:24-alpine
podman image inspect --format "{{.Digest}}" docker.io/library/node:24-alpine
```

Put the digest it prints after `@`:

```yaml
proxies:
  image: docker.io/library/node@sha256:<the 64 hexadecimal digits>
```

**Limits.** `init` set each issue's budget to 3,000,000 tokens and $40, and an agent run's time to 90 minutes. These are the ceiling for every repository; lower them here if you like, or per repository in its own config. A long build can need `max_runtime_minutes: 240`.

**Check:**

```sh
greenwright doctor
```

It checks Node, the `~/.greenwright` folder, the store, the host config, the App's key and the App on GitHub, and says exactly how to fix what is wrong.

## 6. Prove the walls hold

Three self-tests start real containers on your machine and check, from inside, that each wall holds. Use the image from step 5 for all three:

```sh
greenwright sandbox test --image docker.io/library/node@sha256:<digest>
greenwright sandbox test-egress --image docker.io/library/node@sha256:<digest>
greenwright sandbox test-model --image docker.io/library/node@sha256:<digest>
```

- `sandbox test`: the sandbox runs as a user other than root, on a read-only system, with no network, and can write only its results.
- `test-egress`: while dependencies install, the sandbox reaches the package registries and nothing else.
- `test-model`: an agent reaches the model only through the model proxy, a wrong run token is refused, the API key is nowhere inside the sandbox, and the proxy counts what one small answer cost (a fraction of a cent).

Each ends with a line saying the walls hold. If one does not, do not run Greenwright on this machine until it does; the failing check names what is open.

## 7. Add the repository

```sh
greenwright repo add <owner/name>
```

This lists the repository in the host config, allowing it to use Anthropic's models, creates Greenwright's labels in it (`wright`, which starts a run, the state of each issue, and the four that steer a run), and reads `.greenwright/config.yml` from its default branch. When the repository has none, Greenwright proposes one in a pull request from the branch `greenwright/onboarding`: strict red-green-refactor, a spec approval before anything is built, and `.greenwright/` and `.github/` protected. It never pushes to your default branch.

Read the proposed config, change what you like (every key is in [the configuration reference](config-reference.md)), and merge the pull request. Merging it is the repository's half of the opt-in: until then, Greenwright does nothing there.

**The test command.** Greenwright runs the `test` script of `package.json` unless the config names another command. To name each failing test, it reads a JUnit report from `/outputs/junit.xml`: `jest-junit` and `mocha-junit-reporter` write it there on their own, and the reference shows the command for Vitest; [the example](../examples/discount-codes/.greenwright/config.yml) shows it for Node's own test runner. Without a report, set `tdd.report: exit-code`. Greenwright works with npm, pnpm and Yarn projects that have a lockfile.

**The label.** `wright` is in the repository's labels now; `greenwright start` creates it too where it is missing, under the name you give with `--label`. Only people with triage access or more can add labels, and Greenwright checks who added it.

**A ruleset (recommended).** In the repository's settings, add a ruleset for the default branch that requires a pull request with one approval and the status checks `greenwright / tdd`, `greenwright / review: correctness` and `greenwright / review: tests`, with the App as their source. Then nothing Greenwright builds can be merged without them, or without a human. `greenwright check --repo <owner/name>` then shows a `✓` line for each, and a `!` line with what to fix for any that is missing.

**Keep CI secrets away from its pull requests.** The code in Greenwright's pull requests was written by a model that read text strangers can write, and your CI runs it. Give every job that uses a secret (deploy keys, cloud credentials, publish tokens) an [environment with required reviewers](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment), so it waits for a person; and never use `pull_request_target` with a checkout of the pull request's code. Greenwright's own branches are in the repository, not forks, so GitHub gives their workflows the repository's secrets.

## 8. Your first run

```sh
greenwright start
```

```text
✓ Model proxy and egress proxy running (rootless podman)
Watching the repositories in ~/.greenwright/config.yml for issues labelled "wright" (Ctrl+C to stop)
[acme/shop] Watching
[acme/shop] 0 issue(s) labelled
```

`start` serves every repository you listed with `repo add`. Open an issue (the example's [ISSUE.md](../examples/discount-codes/ISSUE.md) is a good first one) and add the `wright` label. Within a minute `start` picks it up: the issue's label follows its state (`wright:intake`, `wright:baseline`, `wright:spec`), and its status comment follows every step. When the spec and plan are posted, the label becomes `wright:awaiting-spec-approval`: read them, and add the `wright:approve` label (or comment the `/wright approve <hash>` the status comment shows). The build and the review follow, and the pull request waits for you. [The README](../README.md#a-full-run) shows a whole run.

**Watch it on the dashboard.** In a second terminal, run `greenwright dashboard` and open the address it prints. The page shows the run as it goes, with what each agent does, and you can read and approve the spec there instead of on GitHub. [The dashboard](dashboard.md) describes all of it.

To keep it running after you close the terminal, with a log, run `greenwright service install` ([running as a service](running-as-a-service.md)). `start` keeps the issues' state in `~/.greenwright/state.db`. You can stop it with Ctrl+C at any time and start it again: a build resumes from the commits it already pushed. It reads the repositories' configs and the list of repositories again every few polls, so a change to either applies without a restart. `greenwright watch --repo <owner/name>` does the same for a single repository.

## When something goes wrong

| You see | It means | Do this |
|---|---|---|
| `podman is installed but does not work … (is its machine running?)` | The Podman machine is stopped (macOS, Windows) | `podman machine start` |
| `podman runs as root` | Podman is rootful | Run it as your own user; on macOS and Windows, `podman machine set --rootful=false` |
| `✗ Anthropic API key: no Anthropic API key` | Neither the variable nor the file is there | Step 4 |
| `… is readable by other users (mode 644)` | A key file is not private | `chmod 600` the file named |
| `proxies.image is not set` | Every agent has a model, but there is no image | Step 5 |
| `the model … is not in the models section` | An agent names a model with no prices | Add the model under `models` |
| The issue is **Blocked** | The existing tests fail on the default branch, or could not run | Fix them, then press *Retry* on the dashboard, or add the `wright:retry` label |
| The issue **Failed** | It ran out of budget, or a step failed more often than it may | The status comment says why, and the dashboard shows what the agent and the tests said. *Retry* there, or the `wright:retry` label, resumes |
| `⚠ #7: 80% of this issue's budget is used: …` | An issue has used 80% of its budget | Nothing yet. If it needs more, raise `limits` in the host config, and the repository's `budgets` if it set any |
| `the stored state of … is damaged; delete the store to rebuild it from GitHub` | `~/.greenwright/state.db` is damaged, or you moved to another machine | Stop `start` (the service: `greenwright service uninstall`), delete `state.db` and start it again (`greenwright service install`): each issue carries on from the record in its status comment, without running any agent again |
| `! No dashboard: …; watching goes on without it` | Usually, another program has port 7333 | Set another `dashboard.port` in the host config ([more](dashboard.md#when-something-goes-wrong)) |
| Nothing happens to a labelled issue | The label was added by someone without triage access, or the repository is not opted in | `start` prints why; `greenwright doctor` checks the rest |

Still stuck? Open a [discussion or issue](https://github.com/yorickcleerbout/Greenwright/issues) with what `greenwright --version` and `greenwright doctor` print. Leave out your keys; Greenwright never prints them.
