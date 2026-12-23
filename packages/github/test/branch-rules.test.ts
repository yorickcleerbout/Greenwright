import { describe, expect, it } from "vitest";
import { readBranchRules } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const RULES = "https://api.github.com/repos/acme/shop/rules/branches/main?per_page=100";

/** A fake GitHub that answers the rules list, and records what was asked. */
function answering(status: number, body: unknown) {
  const asked: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    asked.push(String(input));
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, asked };
}

describe("readBranchRules", () => {
  it("gathers the required checks and the most approvals from every ruleset on the branch", async () => {
    const github = answering(200, [
      { type: "deletion", ruleset_id: 1 },
      {
        type: "required_status_checks",
        ruleset_id: 1,
        parameters: {
          strict_required_status_checks_policy: false,
          required_status_checks: [{ context: "greenwright / tdd", integration_id: 123456 }, { context: "CI" }],
        },
      },
      { type: "pull_request", ruleset_id: 1, parameters: { required_approving_review_count: 1, dismiss_stale_reviews_on_push: true } },
      { type: "pull_request", ruleset_id: 2, parameters: { required_approving_review_count: 2 } },
      {
        type: "required_status_checks",
        ruleset_id: 2,
        parameters: { required_status_checks: [{ context: "greenwright / review: tests", integration_id: 123456 }] },
      },
    ]);
    expect(await readBranchRules("t", SHOP, "main", github.fetchImpl)).toEqual({
      ok: true,
      value: {
        requiredChecks: [
          { context: "greenwright / tdd", integrationId: 123456 },
          { context: "CI" },
          { context: "greenwright / review: tests", integrationId: 123456 },
        ],
        requiredApprovals: 2,
      },
    });
    expect(github.asked).toEqual([RULES]);
  });

  it("reads a branch with a slash in its name, as GitHub's path takes it", async () => {
    const github = answering(200, []);
    expect(await readBranchRules("t", SHOP, "release/1.x", github.fetchImpl)).toEqual({ ok: true, value: { requiredChecks: [], requiredApprovals: 0 } });
    expect(github.asked[0]).toBe("https://api.github.com/repos/acme/shop/rules/branches/release/1.x?per_page=100");
  });

  it("knows a private repository on a free plan, where GitHub has no rulesets, from any other refusal, whose reason it passes on", async () => {
    const plan = { message: "Upgrade to GitHub Pro or make this repository public to enable this feature." };
    expect(await readBranchRules("t", SHOP, "main", answering(403, plan).fetchImpl)).toEqual({
      ok: true,
      value: { requiredChecks: [], requiredApprovals: 0, unavailable: true },
    });
    expect(await readBranchRules("t", SHOP, "main", answering(403, { message: "Resource not accessible\n by integration" }).fetchImpl)).toEqual({
      ok: false,
      error: "GitHub answered the rules of acme/shop's branch main with HTTP 403: Resource not accessible by integration",
    });
  });

  it("says why when GitHub refuses, or answers with something that is not a list of rules", async () => {
    expect(await readBranchRules("t", SHOP, "main", answering(404, { message: "Not Found" }).fetchImpl)).toEqual({
      ok: false,
      error: "GitHub answered the rules of acme/shop's branch main with HTTP 404: Not Found",
    });
    expect(await readBranchRules("t", SHOP, "main", answering(200, [{ type: "pull_request", parameters: {} }]).fetchImpl)).toEqual({
      ok: false,
      error: "GitHub's answer for the rules of acme/shop's branch main was not a list of rules",
    });
  });
});
