# Roadmap

What Greenwright intends to do over the next year (2027), and what it does not intend to do. This is a plan, not a promise of dates: it changes as the project learns, through pull requests to this page. What stays stable meanwhile is promised in [compatibility.md](compatibility.md).

## Now: 1.x

- **Supply chain and assurance.** The OpenSSF Best Practices badge at silver and then gold, and a higher OpenSSF Scorecard score. An `npm-shrinkwrap.json` in the package, so every install gets the exact dependency tree that was tested.
- **Toolchain upgrades,** one at a time, with the test suite as the judge: TypeScript 7, Vitest 5 and the Ubuntu 26 CI runners. Node.js 24 stays the minimum, as the [compatibility promise](compatibility.md) says.
- **Fixes and small improvements** from issues and the trials, in minor and patch releases.

## Next: from one repository to a software factory

The parts of the design that come after 1.0 ([ARCHITECTURE.md, Section 1.4](../ARCHITECTURE.md#14-what-10-is)), in about this order:

1. **One process for every listed repository:** `greenwright start`, and `greenwright service install` for systemd, launchd and Task Scheduler.
2. **Issue state as labels** (`wright:<state>`), so a repository's board shows where each issue stands.
3. **Other model providers:** OpenAI, Gemini and OpenAI-compatible endpoints, with the two reviewers on different providers to reduce shared blind spots.
4. **Other ecosystems:** devcontainer images and repositories beyond Node.js.
5. **Config presets** (`extends`) and fallback models.
6. **CLI builder engines** (Claude Code, Codex CLI, Gemini CLI) beside the built-in agent loop.
7. **Scale:** signed sandbox images, Postgres and several workers.
8. **An `auto` merge mode,** off by default, for repositories that choose it.

## Not planned

These stay out of scope ([ARCHITECTURE.md, Section 1.2](../ARCHITECTURE.md#12-non-goals-v1)):

- Hosting Greenwright as a multi-tenant service: it is self-hosted.
- Forges other than GitHub.
- Local or open-weight models as a first-class target.
- Changing CI configuration: the App never gets the Workflows permission.
- Working on pull requests from forks.
- Merging without a human's approval by default: approving the spec and the pull request stays with people.
