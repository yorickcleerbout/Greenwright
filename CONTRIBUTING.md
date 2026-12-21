# Contributing to Greenwright

Thank you for helping. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). This page covers the setup on each system, how a change is built here, and what a pull request needs to be merged. For how Greenwright itself works, read [ARCHITECTURE.md](ARCHITECTURE.md) first; the decisions behind it are in [docs/adr](docs/adr). Who decides what is in [GOVERNANCE.md](GOVERNANCE.md), and what is planned in the [roadmap](docs/roadmap.md).

## Set up

You need Node.js 24 or later, pnpm and git. Podman (rootless) is only needed for the `greenwright sandbox` self-tests; the test suite runs without it.

```sh
git clone https://github.com/yorickcleerbout/Greenwright.git
cd Greenwright
pnpm install
pnpm test            # every package's tests
pnpm typecheck       # every package's types
pnpm test:coverage   # the tests, with coverage (HTML report in coverage/)
pnpm format          # format the code (pnpm format:check only checks)
```

### Linux and macOS

Nothing more to do. For the self-tests, install Podman: your distribution's package on Linux, `brew install podman` then `podman machine init` and `podman machine start` on macOS.

### Windows

Development works natively on Windows ([ADR-0015](docs/adr/0015-platform-model.md)):

- Install Node.js 24 and pnpm for Windows. For the self-tests, install Podman for Windows with a rootless machine: `podman machine init`, then `podman machine start`.
- The test suite takes a few minutes, because every check of a file's access control list starts PowerShell.
- The tests that create a symbolic link to a file are skipped unless your account may create one: an administrator, or Developer Mode on.

WSL2 works as well, as Linux. Install Node and pnpm *inside* WSL, not the Windows versions; keep the clone in the Linux home folder, not under `/mnt/c` or another Windows drive; and consider `[interop] appendWindowsPath=false` in `/etc/wsl.conf`, so the Windows `node` or `pnpm` cannot be picked up by accident. When this goes wrong, the key-file tests refuse every file as "readable by other users (mode 666)".

## How a change is built

Greenwright builds changes test first, and so do we. Each behaviour is one cycle:

1. **Red.** A commit that adds or changes a test, and fails *on an assertion*. A test that fails because something does not exist yet is not red: add a declaration-only stub in the same commit ([ADR-0011](docs/adr/0011-red-commits-may-add-declaration-stubs.md)), so the test can run and fail for the right reason. If a new test passes at red, it tests nothing new: fold it into a test that fails.
2. **Green.** A commit with the smallest production change that makes the test pass, and no test changes.
3. **Refactor** (when there is something to improve). Tests stay green.

Write `test(<package>): …` for a red commit and `feat(<package>): …` or `fix(<package>): …` for its green, with the same description, so the history reads in pairs. Keep the subject to 72 characters. Documentation changes are `docs: …`.

Code style: the code is formatted by [Prettier](https://prettier.io/) with the settings in [.prettierrc.json](.prettierrc.json) (lines up to 160 characters, trailing commas), and type-checked by TypeScript in its strictest practical settings ([tsconfig.base.json](tsconfig.base.json)); CI checks both. Run `pnpm format` before you commit, or let your editor's Prettier extension do it. Beyond what the tools check: complete code with comments that say *why*; small functions that never throw where a result type fits; no new dependency in `core`, `policy`, `proxy` or `github` without a good reason in the pull request.

When you change a config schema or its notes, run `pnpm docs:config` and commit the regenerated [docs/config-reference.md](docs/config-reference.md); a test fails until you do.

## Pull requests

- **Sign off every commit** (`git commit -s`). This is the [Developer Certificate of Origin](https://developercertificate.org/): you certify that you may contribute the change under the project's license. CI checks every commit.
- **One topic per branch and pull request.** Pull requests are merged with a merge commit, so the red-green history stays readable.
- **Coverage stays above its floor:** 90% of statements and 80% of branches of the production code (`pnpm test:coverage`; CI checks it on Linux). Test-first work keeps it there by itself.
- **CI must be green on Linux and Windows.** macOS runs on `main` after each merge, every day, and before every release, because GitHub's macOS runners are scarce. Add the `macos` label to a pull request that changes how files, processes or Podman behave, to run it there too.
- **A change to security behaviour** (the sandbox, the proxies, the policy checks, who may do what) also updates [docs/threat-model.md](docs/threat-model.md) and, where a decision changes, adds an ADR.

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).

## Dependencies

Renovate proposes dependency updates once a week, two weeks after their release (pnpm refuses any version younger than that), with exact versions and GitHub Actions pinned by digest; its commits are signed off like anyone else's. Review them as you would any change: a new version of a dependency is new code that Greenwright runs.

## Releases

Maintainers release from signed tags on main; [RELEASING.md](RELEASING.md) has the setup and the steps. `pnpm release:build <tag>` builds the npm package locally, if you want to see what is published.

## Reporting problems

Bugs and ideas go in [GitHub issues](https://github.com/yorickcleerbout/Greenwright/issues), through the forms there: they ask for `greenwright --version` and `greenwright doctor`, which answer most first questions. Security problems never do: see [SECURITY.md](SECURITY.md).
