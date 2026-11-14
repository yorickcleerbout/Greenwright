import { generateKeyPairSync, verify } from "node:crypto";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHostConfig, writeNewHostConfig, writeNewPrivateKey } from "@greenwright/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck, type CheckDeps } from "../src/check.js";

/** A fresh RSA key pair for this test run, in memory: the "App" these tests check. */
const { privateKey: PRIVATE_KEY, publicKey: PUBLIC_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

/** Part of what GitHub answers to GET /app. */
const APP = {
  id: 123456,
  slug: "greenwright-yorick",
  name: "Greenwright (yorick)",
  html_url: "https://github.com/apps/greenwright-yorick",
  owner: { login: "yorick" },
  installations_count: 0,
};

/** A temporary home with the files `greenwright init` would have written. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-check-"));
  await writeNewPrivateKey("~/.greenwright/app.pem", PRIVATE_KEY, { home });
  await writeNewHostConfig(
    "~/.greenwright/config.yml",
    renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }),
    { home },
  );
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/**
 * A fake GitHub that does what the real one does with an App JWT: check its
 * signature against the App's public key, and that it names App 123456.
 */
function fakeGitHub(status = 200) {
  const printed: string[] = [];
  const requests: string[] = [];
  const deps: CheckDeps = {
    home,
    env: {},
    print: (line) => printed.push(line),
    fetch: async (input, init) => {
      requests.push(String(input));
      const jwt = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
      const [header = "", payload = "", signature = ""] = jwt.split(".");
      const signed = verify("sha256", Buffer.from(`${header}.${payload}`), PUBLIC_KEY, Buffer.from(signature, "base64url"));
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { iss?: unknown };
      const accepted = signed && claims.iss === "123456";
      return accepted
        ? new Response(JSON.stringify(APP), { status })
        : new Response(JSON.stringify({ message: "bad credentials" }), { status: 401 });
    },
  };
  return { deps, printed, requests };
}

describe("runCheck", () => {
  it("confirms the config, the key and the App with GitHub", async () => {
    const github = fakeGitHub();
    expect(await runCheck(github.deps)).toBe(0);

    expect(github.requests).toEqual(["https://api.github.com/app"]);
    expect(github.printed).toEqual([
      "✓ Host config is valid",
      "✓ Private key ~/.greenwright/app.pem is readable by its owner only",
      "✓ GitHub recognises Greenwright (yorick) (App ID 123456)",
      "  Installed on 0 account(s); install it from https://github.com/apps/greenwright-yorick/installations/new",
    ]);
  });

  it("says to run init when there is no host config, without calling GitHub", async () => {
    await rm(join(home, ".greenwright", "config.yml"));
    const github = fakeGitHub();

    expect(await runCheck(github.deps)).toBe(1);
    expect(github.printed.join("\n")).toContain("run greenwright init first");
    expect(github.requests).toEqual([]);
  });

  it("refuses a key other users can read, without calling GitHub", async () => {
    await chmod(join(home, ".greenwright", "app.pem"), 0o644);
    const github = fakeGitHub();

    expect(await runCheck(github.deps)).toBe(1);
    expect(github.printed.join("\n")).toContain("chmod 600");
    expect(github.requests).toEqual([]);
  });

  it("explains a refusal by GitHub", async () => {
    const github = fakeGitHub(401);

    expect(await runCheck(github.deps)).toBe(1);
    expect(github.printed.join("\n")).toContain("clock");
  });
});