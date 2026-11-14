import { describe, expect, it } from "vitest";
import { appName, buildManifest, registrationPage, registrationUrl } from "../src/index.js";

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


describe("registrationPage", () => {
  const action = "https://github.com/settings/apps/new?state=s3cr3t";

  it("posts the manifest to GitHub from a plain form", () => {
    const page = registrationPage(buildManifest("Greenwright (acme)", 43_210), action);
    expect(page).toContain('<form action="https://github.com/settings/apps/new?state=s3cr3t" method="post">');
    expect(page).toContain('<input type="hidden" name="manifest" value="');
    expect(page).not.toContain("<script");
  });

  it("escapes the manifest, so no text in it can break out of the form", () => {
    const manifest = { ...buildManifest("Greenwright (acme)", 43_210), description: `"><script>alert(1)</script>'&` };
    const page = registrationPage(manifest, action);

    expect(page).not.toContain("<script");
    // Reading the attribute back the way a browser would gives the exact manifest.
    const value = /name="manifest" value="([^"]*)"/.exec(page)?.[1] ?? "";
    expect(value).not.toBe("");
    const decoded = value
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
    expect(JSON.parse(decoded)).toEqual(manifest);
  });
});