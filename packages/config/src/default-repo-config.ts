// The .greenwright/config.yml that `greenwright repo add` proposes for a
// repository that has none: the safe choices, explained in comments, so a
// maintainer can read the pull request and know what they are agreeing to.

/** The text of the proposed config. Every value is the strictest sensible one. */
export const DEFAULT_REPO_CONFIG = `# Greenwright settings for this repository.
# Settings here can only make Greenwright stricter than the limits on the
# machine that runs it, never looser (see ARCHITECTURE.md, section 9).
version: 1

gates:
  # A maintainer approves every spec before anything is built.
  spec_approval: true

tdd:
  # off, advisory or strict. Strict refuses a change unless a test failed
  # before it and passes after it.
  enforce: strict

policy:
  # Paths Greenwright must never change: its own settings, and CI.
  protected_paths:
    - .greenwright/
    - .github/

# Budgets per issue. Leave them out to use the limits of the machine that
# runs Greenwright, or set lower ones here:
# budgets:
#   max_tokens_per_issue: 2000000
#   max_cost_usd_per_issue: 10
#   max_runtime_minutes: 120
`;