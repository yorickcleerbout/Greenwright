import { describe, expect, it } from "vitest";
import { buildManifest } from "../src/index.js";

describe("buildManifest", () => {
  const manifest = buildManifest("Greenwright (acme)", 43_210);

  it("describes a private App that sends the browser back to this machine", () => {
    expect(manifest).toEqual({
      name: "Greenwright (acme)",
      url: "https://github.com/greenwright/greenwright",
      description: expect.any(String),
      public: false,
      redirect_url: "http://127.0.0.1:43210/callback",
      hook_attributes: { url: "https://github.com/greenwright/greenwright", active: false },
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