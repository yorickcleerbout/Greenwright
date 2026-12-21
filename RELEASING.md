# Releasing Greenwright

A release is a **signed tag on main**. Pushing it starts [the release workflow](.github/workflows/release.yml), which does the rest:

1. checks that the tag is annotated, signed by a key in `.github/allowed_signers` **as main has it**, and points at a commit on main;
2. type-checks, tests and builds the `greenwright` package, with the version read from the tag ([ADR-0021](docs/adr/0021-one-package-from-signed-tags.md));
3. packs it, writes its SBOMs (CycloneDX and SPDX) and their SHA-256 checksums, and attests where all three were built;
4. publishes it to npm through **trusted publishing**: GitHub vouches for the workflow, so no npm token exists anywhere, and npm adds a provenance statement that links the package to this repository, commit and workflow;
5. creates the GitHub release, titled with the tag's first line, with the rest of the tag's message as its notes, and the package, SBOMs, checksums and the signed attestation (`greenwright-<version>.sigstore.json`, since 1.1.1) attached.

Nothing in the repository is bumped: the tag is the only place a version is written.

## One-time setup

### Your signing key

Release tags are signed with SSH, with the key you already use for GitHub or a new one. On Linux and macOS:

```sh
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519.pub
git config --global tag.gpgSign true
```

On Windows (PowerShell):

```powershell
git config --global gpg.format ssh
git config --global user.signingkey "$HOME\.ssh\id_ed25519.pub"
git config --global tag.gpgSign true
```

Then:

- **Add the key to GitHub as a signing key** (Settings, SSH and GPG keys, New SSH key, key type *Signing Key*), so GitHub shows your tags as verified.
- **Add it to `.github/allowed_signers`** in a pull request, as one line: your email, `namespaces="git"`, then the key's type and the key itself (the first two fields of the `.pub` file):

  ```sh
  echo "you@example.com namespaces=\"git\" $(cut -d' ' -f1,2 ~/.ssh/id_ed25519.pub)" >> .github/allowed_signers
  ```

  ```powershell
  $key = ((Get-Content "$HOME\.ssh\id_ed25519.pub") -split ' ')[0..1] -join ' '
  Add-Content .github/allowed_signers "you@example.com namespaces=`"git`" $key"
  ```

  The workflow only trusts the file on main, so the key counts once that pull request is merged.

### npm

1. **The package name.** Sign in to [npmjs.com](https://www.npmjs.com) with an account that has two-factor authentication. If npm does not let you set up trusted publishing for a package that does not exist yet, publish a placeholder once by hand: a folder with only a `package.json` of `{ "name": "greenwright", "version": "0.0.0-reserved", "description": "Reserved for Greenwright", "license": "Apache-2.0" }`, published with `npm publish --access public --tag reserved`.
2. **Trusted publishing.** On the package's settings page, under *Trusted publishing*, add GitHub Actions with owner `yorickcleerbout`, repository `Greenwright`, workflow `release.yml` and environment `npm`. Under **Allowed actions**, tick **npm publish**: a trusted publisher made since September 2026 allows only staged publishing (`npm stage publish`) unless told otherwise, and the workflow's `npm publish` is then refused with `403 … OIDC permission denied for this action`. A new entry expires if nothing is published with it within two days.
3. **No tokens.** In the same settings, choose *Require two-factor authentication and disallow tokens*. Publishing then works only from the workflow, or by hand with your second factor.

### GitHub

1. **The `npm` environment.** In the repository's settings, under Environments, create `npm`. Under *Deployment branches and tags*, allow only tags matching `v*`. Add yourself as a required reviewer if you want to approve each publish by hand; the workflow then waits for you after the build.
2. **Protect the tags.** Add a tag ruleset for `v*`: restrict creations, updates and deletions to the maintainers. A published version can never be replaced on npm, so its tag should not move either.

## Making a release

1. Make sure main is green and holds everything the release should have.
2. Write the release notes in a file, with the title on the first line:

   ```markdown
   Greenwright 0.26.0

   ## Highlights

   - …
   ```

3. Tag main with it, signed, keeping the Markdown headings (`--cleanup=whitespace`; without it git drops every line that starts with `#`):

   ```sh
   git switch main && git pull
   git tag -s v0.26.0 --cleanup=whitespace -F release-notes.md
   git tag -v v0.26.0
   git push origin v0.26.0
   ```

4. Follow the run on the repository's Actions tab. With a required reviewer on `npm`, approve the *Publish to npm* job when the build has passed.

A version with a prerelease part (`v1.0.0-rc.1`) is published under npm's `next` tag and marked as a prerelease on GitHub, so `npm install greenwright` never gets it.

### If a release fails

- **Before publishing** (the tag check, a test, the build): nothing was published. Fix the cause on main and release the next patch version. Do not move or reuse the tag.
- **Publishing failed** (npm refused or was unreachable): re-run the failed jobs from the run's page. The package is the one that was built and checked; it is not built again. A `403 … OIDC permission denied for this action` means the trusted publisher does not match the run or does not allow **npm publish** (see *npm* above); fix it on npmjs.com, wait a few minutes for the change to apply, then re-run.
- **After publishing** (the GitHub release): re-run that job. npm never accepts the same version twice, so the package itself cannot be published twice.

### Right after a release

For a few minutes after publishing, npm's CDN can still answer `404 Not Found` for the new package file, which it had cached before the file existed, so `npm install greenwright` fails or installs nothing. Wait five minutes and install again. npm's website also shows the new version as `latest` only once its own cache refreshes; `npm view greenwright dist-tags` reads the registry itself.

## Checking a release

Anyone can check that a package came from this repository and was not changed on the way:

```sh
# The package on npm was published by this repository's release workflow, with provenance.
npm install -g greenwright
npm audit signatures

# The files on the GitHub release were built by the workflow, and match their checksums.
gh release download v0.26.0 --repo yorickcleerbout/Greenwright
gh attestation verify greenwright-0.26.0.tgz --repo yorickcleerbout/Greenwright
sha256sum --check SHA256SUMS

# Since 1.1.1, also offline, with the attestation attached to the release.
gh attestation verify greenwright-1.1.1.tgz --repo yorickcleerbout/Greenwright --bundle greenwright-1.1.1.sigstore.json
```

You can also build the package yourself and compare: `pnpm release:build v0.26.0`, then `npm pack` in `dist/greenwright`.

Since 1.2 the package pins its whole dependency tree in its `npm-shrinkwrap.json`. npm honours it when the registry says the package has one, which `npm view greenwright@<version> _hasShrinkwrap` shows: it must print `true`.
