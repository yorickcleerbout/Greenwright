import { describe, expect, it } from "vitest";
import { appName, buildManifest } from "../src/index.js";

describe("buildManifest", () => {
  const manifest = buildManifest("Greenwright (acme)", 43_210);

  it("describes a private App that sends the browser back to this machine", () => {
    expect(manifest).toEqual({
      name: "Greenwright (acme)",
      url: "https://github.com/GreenWright/greenwright",
      description: expect.any(String),
      public: false,
      redirect_url: "http://127.0.0.1:43210/callback",
      hook_attributes: { url: "https://github.com/GreenWright/greenwright", active: false },
      default_permissions: {
        contents: "write",
        issues: "write",
        pull_requests: "write",
        checks: "write",
        metadata: "read",
      },
      default_events: [
        "issues",
        "issue_comment",
        "pull_request",
        "pull_request_review",
        "pull_request_review_comment",
        "check_run",
      ],
    });
  });

  it.each(["workflows", "administration"])("never asks for the %s permission", (permission) => {
    expect(manifest.default_permissions).not.toHaveProperty(permission);
  });
});


describe("appName", () => {
  it("names the App after its owner", () => {
    expect(appName("acme")).toBe("Greenwright (acme)");
  });

  it("shortens the name to GitHub's 34-character limit", () => {
    const name = appName("a-very-long-organization-name-indeed");
    expect(name).toBe("Greenwright (a-very-long-organiza)");
    expect(name.length).toBeLessThanOrEqual(34);
  });
});