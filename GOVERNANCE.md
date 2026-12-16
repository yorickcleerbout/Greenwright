# Governance

Greenwright is a small project led by its maintainer. This page says who decides what, how decisions are made and recorded, how someone becomes a maintainer, and how the project carries on if its maintainer cannot.

## Roles

| Role | Who | Responsibilities |
|---|---|---|
| **Maintainer** | [@yorickcleerbout](https://github.com/yorickcleerbout) | Sets the direction and the [roadmap](docs/roadmap.md); reviews and merges pull requests; answers issues; handles security reports ([SECURITY.md](SECURITY.md)); signs and publishes releases ([RELEASING.md](RELEASING.md)); enforces the [code of conduct](CODE_OF_CONDUCT.md); keeps the project's accounts, keys and settings. |
| **Contributor** | Anyone who opens a pull request | Follows [CONTRIBUTING.md](CONTRIBUTING.md): changes built test first, every commit signed off (DCO), CI green. Keeps the rights to their work, licensed to everyone under the Apache License 2.0. |
| **Reporter** | Anyone who opens an issue | Describes bugs and ideas through the issue forms, with `greenwright --version` and `greenwright doctor`. |
| **Security reporter** | Anyone who finds a vulnerability | Reports it privately, never in a public issue ([SECURITY.md](SECURITY.md)), and is credited in the advisory unless they would rather not be. |

## How decisions are made

- **Day to day**, in the open: in issues and pull requests, where anyone may comment. The maintainer decides, and says why when it is not obvious.
- **Design decisions that are hard to undo** are written down as an architecture decision record in [docs/adr](docs/adr): the context, the decision and what it costs. A later decision that changes one amends it or adds a new record; none is silently rewritten.
- **Changes to security behaviour** also update the [threat model](docs/threat-model.md).
- **What stays stable** across 1.x releases is promised in [docs/compatibility.md](docs/compatibility.md); breaking it takes a major release.
- **This page** changes only through a pull request, like any other file.

## Becoming a maintainer

Someone who has contributed well over several months (changes, reviews and help in issues) may be invited by the maintainers to become one. A new maintainer gets the same access and responsibilities, including the ability to release. Once there are two or more, decisions are taken by consensus among them, and where that fails by the original maintainer, until the maintainers agree on another rule and write it here.

## Continuity

The project must be able to carry on, and release, within a week if its maintainer dies, is incapacitated or can no longer continue. As long as there is one maintainer, this is arranged as follows:

- **An emergency kit** is held for a trusted person, who has no role in the project until it is needed: the recovery codes of the maintainer's GitHub and npm accounts, and where the key that signs release tags is kept. It is kept in a password manager's emergency access, or sealed, and never in this repository.
- **GitHub's account successor** is set on the maintainer's account, so that person can take over the repository.
- **What they do with it:** take over the repository; add their own signing key to `.github/allowed_signers` and make themselves the reviewer of the `npm` environment, both through pull requests; and release as [RELEASING.md](RELEASING.md) describes. Releases are published by the repository's own workflow through npm's trusted publishing, so no npm password or token is needed to keep releasing.
- **The rights:** contributions are under the Apache License 2.0, so anyone may continue the code under its terms. The maintainer's will gives that person the rights to the project's accounts.

With two or more maintainers, each of them has the access to do all of this, and the kit becomes a fallback.
