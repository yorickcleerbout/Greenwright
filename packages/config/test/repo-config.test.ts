import { describe, expect, it } from "vitest";
import { parseRepoConfig } from "../src/index.js";

describe("parseRepoConfig", () => {
  it("rejects an empty file", () => {
    expect(parseRepoConfig("")).toMatchObject({ ok: false });
  });
});