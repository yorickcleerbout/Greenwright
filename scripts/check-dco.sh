#!/usr/bin/env bash
# Checks that every commit in a range carries a DCO sign-off from its own author:
# a "Signed-off-by: Name <email>" trailer that matches the commit's author exactly.
#
# Usage: scripts/check-dco.sh <base> <head>
#   e.g. scripts/check-dco.sh origin/main HEAD
set -euo pipefail

base="$1"
head="$2"
missing=0

# --no-merges: merge commits are created by GitHub or git, not written by a contributor.
for sha in $(git rev-list --no-merges "${base}..${head}"); do
  author="$(git log -1 --format='%an <%ae>' "$sha")"
  # %(trailers:...) prints only the values of Signed-off-by trailers, one per line.
  signoffs="$(git log -1 --format='%(trailers:key=Signed-off-by,valueonly)' "$sha")"

  # -x: the whole line must match, -F: treat the author as plain text, not a regex.
  if grep -qxF -- "$author" <<< "$signoffs"; then
    echo "ok       ${sha:0:12}  ${author}"
  else
    echo "MISSING  ${sha:0:12}  ${author}"
    missing=1
  fi
done

if [ "$missing" -ne 0 ]; then
  echo
  echo "Some commits have no 'Signed-off-by:' line matching their author."
  echo "Add it to every commit on this branch with:"
  echo "  git rebase --signoff ${base} && git push --force-with-lease"
  exit 1
fi

echo "All commits are signed off."