import { describe, expect, it } from "vitest";
import { repoConfigToLayer } from "../src/index.js";

describe("repoConfigToLayer", () => {
  it("sets nothing for a config without settings", () => {
    // toStrictEqual instead of toEqual: toEqual would also accept
    // { maxTokensPerIssue: undefined, ... }, and "set to undefined" is not "absent".
    expect(repoConfigToLayer({ version: 1 })).toStrictEqual({ name: "repo config", limits: {} });
  });
});