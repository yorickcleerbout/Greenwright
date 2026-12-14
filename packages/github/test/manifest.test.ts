import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  APP_PERMISSIONS,
  REGISTRATION_STYLE,
  REGISTRATION_STYLE_HASH,
  appName,
  buildManifest,
  registrationDonePage,
  registrationPage,
  registrationRefusedPage,
  registrationUrl,
} from "../src/index.js";

describe("buildManifest", () => {
  const manifest = buildManifest("Greenwright (acme)", 43_210);

  it("describes a private App that sends the browser back to this machine", () => {
    expect(manifest).toEqual({
      name: "Greenwright (acme)",
      url: "https://github.com/yorickcleerbout/Greenwright",
      description: expect.any(String),
      public: false,
      redirect_url: "http://127.0.0.1:43210/callback",
      hook_attributes: { url: "https://github.com/yorickcleerbout/Greenwright", active: false },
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

describe("the registration pages' design", () => {
  const action = "https://github.com/settings/apps/new?state=s3cr3t";
  const pages = () => [registrationPage(buildManifest("Greenwright (acme)", 43_210), action), registrationDonePage(), registrationRefusedPage("the state did not match")];

  it("are styled by one stylesheet, which the Content-Security-Policy allows by the hash given for it", () => {
    expect(REGISTRATION_STYLE.length).toBeGreaterThan(500);
    expect(REGISTRATION_STYLE_HASH).toBe(`sha256-${createHash("sha256").update(REGISTRATION_STYLE).digest("base64")}`);
    for (const page of pages()) {
      expect([...page.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1])).toEqual([REGISTRATION_STYLE]);
      // Nothing that a strict policy would have to allow on its own: no style attributes, scripts, or anything loaded from elsewhere.
      expect(page).not.toMatch(/ style=|<script|<link|<img|<iframe|url\(|@import|src="/);
    }
  });

  it("carry Greenwright's logo, with light and dark colours from the brand", () => {
    for (const page of pages()) {
      expect(page).toContain('<svg class="logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 381 64" role="img" aria-label="Greenwright">');
    }
    expect(REGISTRATION_STYLE).toContain("#2FD07A");
    expect(REGISTRATION_STYLE).toContain("@media (prefers-color-scheme: dark)");
  });

  it("say what the App will be allowed to do and why, what it will never be given, and offer one button to GitHub", () => {
    const page = registrationPage(buildManifest("Greenwright (acme)", 43_210), action);
    for (const name of ["Contents", "Issues", "Pull requests", "Checks", "Metadata"]) {
      expect(page).toContain(`<th scope="row">${name}</th>`);
    }
    expect(Object.keys(APP_PERMISSIONS)).toHaveLength(5);
    expect(page).toContain("Workflows");
    expect(page).toContain("Administration");
    expect(page.match(/<button/g)).toHaveLength(1);
    expect(page).toContain('<button type="submit">Continue on GitHub</button>');
    expect(page).toContain("Greenwright (acme)");
  });

  it("tell the result: the App exists, or why a callback was refused, its reason as text only", () => {
    expect(registrationDonePage()).toContain("Your Greenwright GitHub App has been created. You can close this tab and return to the terminal.");
    const refused = registrationRefusedPage('<b>state</b> "x" did not match');
    expect(refused).toContain("Greenwright refused this callback");
    expect(refused).toContain("&lt;b&gt;state&lt;/b&gt; &quot;x&quot; did not match");
    expect(refused).not.toContain("<b>");
  });
});
