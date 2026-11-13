# 0009. Apache-2.0 license and DCO sign-off

- Status: Accepted
- Date: 2026-11-13

## Context

The project will be released as open source and should be easy for individuals and companies to adopt and contribute to. The first draft left the license open between Apache-2.0, MIT and AGPL-3.0, and did not define a contribution agreement.

## Decision

- The project is licensed under **Apache-2.0**.
- Contributions require a **Developer Certificate of Origin** sign-off (`Signed-off-by:` trailer, checked in CI). No CLA.

## Consequences

- Positive: permissive license with an explicit patent grant, widely accepted by companies; compatible with the dependencies planned in the stack.
- Positive: DCO keeps contribution friction low while recording provenance.
- Negative: others may build proprietary or hosted products on the project without contributing back; accepted in favor of broad adoption.

## Alternatives considered

- **MIT**: simpler, but no explicit patent grant.
- **AGPL-3.0**: protects against closed hosted forks, but deters company adoption and contributions.
- **CLA**: allows future relicensing, but adds friction and requires administering agreements.
