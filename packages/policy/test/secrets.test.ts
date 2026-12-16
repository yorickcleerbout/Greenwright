import { describe, expect, it } from "vitest";
import { DEFAULT_PROTECTED_PATHS, checkManifest, findSecrets, type Manifest } from "../src/index.js";

// Every example is put together from pieces, so this file itself never holds
// anything a secret scanner (GitHub's push protection, say) would stop.
const join = (...pieces: string[]) => pieces.join("");
const EXAMPLES = [
  ["an AWS access key", join("AKIA", "IOSFODNN7EXAMPLE")],
  ["a GitHub token", join("ghp", "_", "A".repeat(36))],
  ["a GitHub token", join("github", "_pat_", "B".repeat(70))],
  ["an Anthropic API key", join("sk-", "ant-", "api03-", "C".repeat(40))],
  ["an OpenAI API key", join("sk-", "proj-", "D".repeat(48))],
  ["a Slack token", join("xox", "b-", "1234567890-", "E".repeat(20))],
  ["a Google API key", join("AIza", "F".repeat(35))],
  ["a Stripe secret key", join("sk", "_live_", "G".repeat(24))],
  ["a Greenwright run token", join("gwr", "_", "H".repeat(43))],
  ["a private key", join("-----BEGIN ", "RSA PRIVATE", " KEY-----")],
  ["a private key", join("-----BEGIN ", "OPENSSH PRIVATE", " KEY-----")],
] as const;

/** A manifest that writes `content` to src/config.js. */
const writing = (content: string): Manifest => ({ message: "feat: config", files: [{ path: "src/config.js", mode: "100644", content }] });

describe("findSecrets", () => {
  it.each(EXAMPLES)("finds %s, saying where but never what", (rule, secret) => {
    const findings = findSecrets(writing(`const a = 1;\nconst key = "${secret}";\n`));
    expect(findings).toEqual([`src/config.js:2 looks like ${rule}`]);
    expect(findings.join()).not.toContain(secret);
  });

  it("finds nothing in ordinary code, or in a deleted file", () => {
    const manifest: Manifest = {
      message: "feat: config",
      files: [
        { path: "src/config.js", mode: "100644", content: 'const key = process.env.API_KEY;\nconst sku = "sk-1234";\n' },
        { path: "src/old.js", deleted: true },
      ],
    };
    expect(findSecrets(manifest)).toEqual([]);
  });

  it("is part of the diff policy: a commit with a secret is refused", () => {
    expect(checkManifest(writing(`const key = "${join("AKIA", "IOSFODNN7EXAMPLE")}";\n`), { issue: 7, protectedPaths: DEFAULT_PROTECTED_PATHS })).toEqual([
      "src/config.js:1 looks like an AWS access key",
    ]);
  });
});
