import { describe, expect, it } from "vitest";
import { parseRepo } from "../src/index.js";

describe("parseRepo", () => {
  it.each([
    ["acme/shop", { owner: "acme", name: "shop" }],
    ["acme/.github", { owner: "acme", name: ".github" }],
    ["Acme-Corp/my_repo.js", { owner: "Acme-Corp", name: "my_repo.js" }],
  ])("reads %j", (text, repo) => {
    expect(parseRepo(text)).toEqual({ ok: true, value: repo });
  });

  it.each(["shop", "acme/", "/shop", "acme/shop/issues", "acme/..", "acme/.", "-acme/shop", "acme/sh op", "acme/shop?x=1"])(
    "refuses %j",
    (text) => {
      expect(parseRepo(text)).toMatchObject({ ok: false });
    },
  );
});