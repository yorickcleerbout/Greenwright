# Example: discount codes

A tiny shop cart with two passing tests, a Greenwright config, and one issue for Greenwright to build. It has no dependencies, so its first run is quick and cheap: a few cents with a mid-sized model.

## Try it

1. Create a new repository on GitHub and copy this folder's contents into it, `.greenwright/` included. Commit and push.
2. Follow the [setup guide](../../docs/setup.md) for that repository. `greenwright repo add` finds the config already there, so no onboarding pull request is needed.
3. Create the `wright` label, open an issue with the text of [ISSUE.md](ISSUE.md), and add the label.
4. Approve the spec when the status comment asks you to, and review the pull request when it is ready.

## What is here

| File | What it is |
|---|---|
| `src/cart.js` | `total(cart)`: the sum of a cart's lines. No discount codes yet |
| `src/cart.test.js` | Two tests, with Node's own test runner, so the baseline is green |
| `package.json`, `package-lock.json` | A Node.js 24 project with no dependencies; Greenwright installs from the lockfile |
| `.greenwright/config.yml` | Strict red-green-refactor, a spec approval, Node's runner writing a JUnit report, and a small budget |
| `ISSUE.md` | The issue to open: discount codes, with two behaviours to build and test |

Run the tests yourself with `npm test`.
