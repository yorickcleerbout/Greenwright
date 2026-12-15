# 0016. The baseline: workspaces, installs and tests, Node.js first

- Status: Accepted
- Date: 2026-12-01

## Context

The baseline (Section 6.2) is the first agent that touches a repository's code: before any spec is written, the repository's existing tests must pass, or "all pre-existing tests pass" can never hold. That needs a copy of the code, its dependencies, and a test run, each with the least access it can do with. The code is someone else's: its install scripts, test files and configuration can try anything, so none of it may run on the host, reach a model, or reach the internet with the code at hand.

## Decision

- **The workspace is a clone made on the host, and nothing in it runs there.** A fresh, shallow clone (`--depth 1`) of the default branch, in a private folder under `~/.greenwright/runs`, removed after the run. git runs without the user's or the system's git configuration, without template hooks, submodules or large files, and speaks only HTTPS. The installation token (contents: read) travels in git's environment as an HTTP header for GitHub only, never in its arguments. Greenwright reads files in the clone without following symbolic links.
- **Node.js first.** The ecosystem and package manager are detected from the lockfile at the repository's root: `package-lock.json` (npm), `pnpm-lock.yaml` (pnpm) or `yarn.lock` (Yarn 1). A repository without a lockfile is blocked: an install that can differ from run to run is not a baseline; so is one with more than one lockfile. Workspaces of several packages (monorepos) and Yarn 2 or later are refused for now, with the reason. Python, Java, Go and .NET follow later, each as its own addition.
- **The install never sees the code.** Only the manifest and the lockfile are copied into the dependencies folder. The install runs in the install sandbox (Section 8.3): the egress proxy as its only way out, so only the allowlisted registries; the lockfile frozen; install scripts off (`--ignore-scripts` and its equivalents); its home and caches in `/tmp`, except Corepack's, which is in the dependencies folder's `.corepack` (outside `node_modules`) so the package manager it fetches can run; it runs in the dependencies folder, so the project's `packageManager` pin is used; and `NODE_USE_ENV_PROXY=1` makes Node.js's own fetch, which Corepack downloads with, go through the egress proxy too.
- **Under Podman, the sandbox's user is the host user outside the container** (`--userns=keep-id:uid=10001,gid=10001`). Inside, it is still user 10001 without capabilities; outside, the run's private folders (mode 700) can be mounted, and what an install writes belongs to the user, so it can be removed afterwards. Docker has no such mapping; Docker on Linux is verified in Step 25.
- **The tests never reach the network.** They run in the baseline sandbox: no network at all, the code and the dependencies read-only (the dependencies at `/workspace/node_modules`, where Node.js looks for them). The command is the repository config's `commands.test`, an argument list run without a shell, or else the package manager's `test` script.
- **Results come out through one empty folder.** The baseline sandbox gets an empty `/outputs` folder, its only writable mount. With `tdd.report: junit`, the test run writes its JUnit report there and the host reads it: the failing tests are named. Otherwise the exit code decides, and the status says that the failures could not be named.
- **A red baseline blocks the issue,** with the failing tests (or the exit code) in its status comment. So does an environment problem: no lockfile, an install that fails, a test run that times out. `/wright retry` starts the baseline again once the repository is fixed.
- **The image is the pinned Node.js image from `proxies.image` for now.** A repository's devcontainer, and Greenwright's own images per ecosystem, come later (Section 13.4).

## Consequences

- Positive: a repository's own code runs only inside a sandbox that has either the registries (install, without the code) or nothing (tests, with the code), never both.
- Positive: the baseline is reproducible: the same commit, the same lockfile, no install scripts.
- Negative: a repository whose dependencies need install scripts fails its install until the host config allows them (`deps.allow_scripts`, later). Most packages, including those with native binaries delivered as optional dependencies, install without scripts.
- Negative: only Node.js repositories can be served until the next ecosystem is added.
- Negative: naming failing tests needs a JUnit reporter configured in the repository; without one, only the exit code is known.

## Alternatives considered

- **Cloning inside a sandbox:** the sandbox would need both the network and the token. Refused.
- **Installing with the code present:** an install script could read the code and send it to any registry that accepts uploads. Refused: the install sees the manifest and the lockfile only.
- **Running tests with the egress proxy:** tests could send the code out the same way. Refused: tests have no network.
- **A shell command line for tests:** a repository could put anything in it, and quoting would differ between systems. Refused: an argument list, run without a shell.
