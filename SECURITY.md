# Security policy

Greenwright runs AI agents on code and text that strangers can write, so its security matters more than most tools'. Thank you for helping keep it safe.

## Reporting a vulnerability

**Please do not open a public issue.** Report it privately through GitHub: on the repository's **Security** tab, choose **Report a vulnerability**, or go straight to <https://github.com/yorickcleerbout/Greenwright/security/advisories/new>. Only the maintainers can see the report, and we can work on a fix and an advisory together with you there.

Please include what you found, how to reproduce it (an issue text, a repository layout, a command), what an attacker gains, and the version or commit you tested. A proof of concept is welcome; do not test against repositories or accounts that are not yours.

What you can expect:

- an acknowledgement within **3 working days**;
- a first assessment, with a severity, within **10 working days**;
- a fix, or a mitigation and a plan, within **90 days** for anything serious, sooner where we can; we keep you informed on the way;
- credit in the advisory and the release notes, unless you would rather not be named.

## What is in scope

Greenwright's [threat model](docs/threat-model.md) lists what it defends against, and its [assurance case](docs/assurance-case.md) argues why the defences hold. Reports are especially welcome for anything that lets someone:

- make an agent leave its sandbox, reach the network beyond the model and the package registries, or read the API key or a GitHub token;
- start, approve or steer a run without the access the [command rules](ARCHITECTURE.md#42-slash-commands) require, or approve a spec other than the one shown;
- get a change past the diff policy, the protected paths or the red-green-refactor checks;
- spend beyond a budget, or make a status comment, pull request or log say something Greenwright did not write;
- read or change `~/.greenwright` from another account on the machine.

Out of scope: problems that need control of the machine's own user account, or of the GitHub App's private key; the AI model giving a poor answer that the gates then stop (that is the gates working, though ideas for better ones are welcome as ordinary issues); and vulnerabilities in a dependency that Greenwright does not reach (report those upstream).

## Supported versions

Greenwright is before 1.0: fixes go into the latest release only. Run the newest one.

## Running Greenwright safely

- Use an API key with a low spending limit, set in the provider's console.
- Run `greenwright sandbox test`, `test-egress` and `test-model` on each machine before the first run, and after upgrading Podman.
- Require the `greenwright / tdd` and `greenwright / review: …` checks and a human approval in a ruleset on the default branch.
- Keep `.greenwright/` and `.github/` in `policy.protected_paths`.
