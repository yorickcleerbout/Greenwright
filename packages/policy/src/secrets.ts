// The secret scan (Section 8.6): no commit from a sandbox may carry a
// credential. A model can copy one from a file it read, or be talked into
// writing one; either way it must not reach a branch. The rules follow
// gitleaks for the credentials a Greenwright user is most likely to hold:
// cloud and GitHub tokens, AI providers' API keys (Greenwright's own run
// tokens among them), payment and chat tokens, and private keys.
//
// A finding names the file, the line and the kind of secret, never the
// secret itself: the reason ends up in logs and status comments. Any finding
// refuses the commit. Pure: no I/O, never throws.
import type { Manifest } from "./manifest.js";

/** What each rule finds, as it is named in a finding, and how. */
const RULES: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: "an AWS access key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "a GitHub token", pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { name: "an Anthropic API key", pattern: /\bsk-ant-[A-Za-z0-9_-]{30,}/ },
  { name: "an OpenAI API key", pattern: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}/ },
  { name: "a Slack token", pattern: /\bxox[abposr]-[A-Za-z0-9-]{20,}/ },
  { name: "a Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "a Stripe secret key", pattern: /\b(?:sk|rk)_live_[0-9A-Za-z]{24,}\b/ },
  { name: "a Greenwright run token", pattern: /\bgwr_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/ },
  { name: "a private key", pattern: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/ },
];

/** Every line of the manifest's written files that looks like it holds a secret: "path:line looks like <kind>". */
export function findSecrets(manifest: Manifest): readonly string[] {
  const findings: string[] = [];
  for (const file of manifest.files) {
    if (!("content" in file)) {
      continue;
    }
    file.content.split("\n").forEach((line, index) => {
      // One finding per line is enough to refuse it, and says where to look.
      const rule = RULES.find((candidate) => candidate.pattern.test(line));
      if (rule !== undefined) {
        findings.push(`${file.path}:${index + 1} looks like ${rule.name}`);
      }
    });
  }
  return findings;
}
