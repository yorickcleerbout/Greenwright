import { describe, expect, it } from "vitest";
import { registrationUrl } from "../src/index.js";

describe("registrationUrl", () => {
  it("sends a personal App to the user's settings", () => {
    expect(registrationUrl({ kind: "user" }, "s3cr3t")).toEqual({
      ok: true,
      value: "https://github.com/settings/apps/new?state=s3cr3t",
    });
  });

  it("sends an organization App to that organization's settings", () => {
    expect(registrationUrl({ kind: "organization", name: "acme" }, "s3cr3t")).toEqual({
      ok: true,
      value: "https://github.com/organizations/acme/settings/apps/new?state=s3cr3t",
    });
  });

  it("keeps any state inside the state parameter", () => {
    expect(registrationUrl({ kind: "user" }, "a b&c=d")).toEqual({
      ok: true,
      value: "https://github.com/settings/apps/new?state=a+b%26c%3Dd",
    });
  });

  it.each(["../../evil", "acme/settings", "", "-acme", "a".repeat(40)])(
    "refuses %j as an organization name",
    (name) => {
      expect(registrationUrl({ kind: "organization", name }, "s3cr3t")).toMatchObject({ ok: false });
    },
  );
});