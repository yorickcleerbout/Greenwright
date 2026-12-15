<!-- Thank you! A few lines here help the review. -->

## What and why

<!-- What does this change, and which issue does it close? "Closes #123." -->

## Checklist

- [ ] Built test first: each behaviour as a red commit (a test that fails on an assertion), then a green one ([CONTRIBUTING.md](../CONTRIBUTING.md#how-a-change-is-built)).
- [ ] Every commit is signed off (`git commit -s`).
- [ ] `pnpm test` and `pnpm typecheck` pass on my machine.
- [ ] A changed config schema or note: `pnpm docs:config` has run, and `docs/config-reference.md` is committed.
- [ ] A change to security behaviour (the sandbox, the proxies, the policy, who may do what): `docs/threat-model.md` is updated, and the hostile-input replays cover it.
- [ ] A change to anything in [docs/compatibility.md](../docs/compatibility.md): it keeps the 1.x promise, or the pull request says why it cannot.
