# 0021. One npm package, built from the workspace and published from signed tags

- Status: Accepted
- Date: 2026-12-14

## Context

Greenwright is ten workspace packages that import each other by name and run as TypeScript from source (`tsx` in development, Vitest in tests). People should install it with one command, and trust that what they install is what this repository built.

Several things make the obvious routes awkward:

- Publishing ten `@greenwright/*` packages means ten names to reserve, ten trusted publishers to set up on npm, and versions that must move together.
- A bundler would change where code lives, but four places read a file next to their own code at run time: the agents' instructions, the agent loop, and the sources of the two proxies, which are run inside a container.
- Node runs TypeScript itself, but not under `node_modules`, so the published code must be JavaScript.
- A version written in `package.json` can differ from the tag it was released from, and a stolen npm token can publish anything.

## Decision

- **One package, `greenwright`,** with one command. The workspace's packages stay private.
- **Built by `pnpm release:build <tag>`** (`@greenwright/release`, never shipped). Each package keeps its layout under `lib/<package>/`: every file as it is, and next to each `.ts` file its JavaScript, made by Node's own `stripTypeScriptTypes`, which only removes types and keeps every line where it was, so stack traces point at the source. Imports of `@greenwright/*` become relative paths, from each package's `exports`; an import with no file stops the build. Tests and tooling are left out. A test builds the real package and runs it: the command, the agents' files and the proxies' scripts. The proxies write their container scripts from that JavaScript, so an installed Greenwright never strips types at run time, and never prints Node's warning that type stripping is experimental; only a run from the sources does (Step 27).
- **Dependencies pinned.** Every third-party dependency must be one exact version, the same in every package; the build refuses ranges. Since 1.2, the package also carries an `npm-shrinkwrap.json` written from pnpm's lockfile, which pins every transitive dependency too, with its integrity hash: npm installs a package's own shrinkwrap exactly, so an install gets what CI tested, all the way down. The SBOMs are made from it, so the release no longer asks the registry to resolve anything.
- **The tag is the version.** `v<major>.<minor>.<patch>` with an optional prerelease part; build metadata is refused, since npm ignores it. Nothing is bumped in the repository.
- **Releases come from signed tags on main.** The workflow checks that the tag is annotated, signed with SSH by a key in `.github/allowed_signers` read from main (never from the tagged commit, so a tag cannot bring its own key), and on main.
- **Trusted publishing with provenance.** npm accepts the package from this repository's `release.yml` in the `npm` environment, through GitHub's OIDC token; tokens are disallowed on the package. npm records provenance.
- **SBOMs and attestations.** The release carries CycloneDX and SPDX SBOMs (from `npm sbom`), SHA-256 checksums, and GitHub build provenance attestations for the package and both SBOMs.

## Consequences

- One name, one trusted publisher, one version.
- The published package holds each package's TypeScript as well as its JavaScript (about 1.5 MB unpacked). The proxies need their sources; the rest makes the shipped code easy to read against the repository.
- `stripTypeScriptTypes` limits the code to TypeScript that can be erased: no enums, namespaces or parameter properties. The code already keeps to that.
- A release needs a maintainer with a signing key in `.github/allowed_signers`, and the npm environment set up once ([RELEASING.md](../../RELEASING.md)).
- Moving a dependency to a new version is a change to Greenwright, reviewed and released like any other.
