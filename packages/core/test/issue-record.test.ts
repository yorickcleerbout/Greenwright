import { describe, expect, it } from "vitest";
import { decodeIssueRecord, encodeIssueRecord } from "../src/index.js";

const ISSUE = {
  state: { kind: "failed", from: { kind: "build", specHash: "3f9c2e1a7b4d" }, reason: "the budget of $5.00 is spent" },
  commentCursor: { afterId: 912, since: "2026-12-14T20:15:00.000Z" },
  usage: { tokens: 87588, costUsd: 0.019 },
} as const;

/** base64url of a JSON value, as a record is written. */
const encoded = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");

describe("the issue record", () => {
  it("reads back what it wrote, as base64url the status comment can hold, and nothing it did not write", () => {
    const record = encodeIssueRecord(ISSUE);
    expect(record).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeIssueRecord(record)).toEqual(ISSUE);

    const usage = { tokens: 1, microUsd: 1 };
    for (const text of [
      "%%%",
      // A record of a later format.
      encoded({ v: 2, state: ISSUE.state, cursor: ISSUE.commentCursor, usage }),
      encoded({ v: 1, state: { kind: "deploying" }, cursor: ISSUE.commentCursor, usage }),
      // Money that is not whole millionths.
      encoded({ v: 1, state: ISSUE.state, cursor: ISSUE.commentCursor, usage: { tokens: 1, microUsd: 0.5 } }),
      // A key it does not know.
      encoded({ v: 1, state: ISSUE.state, cursor: ISSUE.commentCursor, usage, admin: true }),
    ]) {
      expect(decodeIssueRecord(text)).toBeUndefined();
    }
  });

  it("keeps money as whole millionths of a dollar, so it reads back exactly", () => {
    const record = encodeIssueRecord({ ...ISSUE, usage: { tokens: 3, costUsd: 0.1 + 0.2 } });
    expect(JSON.parse(Buffer.from(record, "base64url").toString("utf8"))).toMatchObject({ v: 1, usage: { tokens: 3, microUsd: 300000 } });
    expect(decodeIssueRecord(record)?.usage).toEqual({ tokens: 3, costUsd: 0.3 });
  });
});
