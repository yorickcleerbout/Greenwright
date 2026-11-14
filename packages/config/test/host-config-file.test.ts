import fc from "fast-check";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseHostConfig, renderHostConfig } from "../src/index.js";

describe("renderHostConfig", () => {
  it("writes a complete host config that parseHostConfig accepts", () => {
    const text = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });
    expect(parseHostConfig(text)).toEqual({
      ok: true,
      value: {
        version: 1,
        github: { app_id: 123456, private_key_path: "~/.greenwright/app.pem" },
        limits: { max_tokens_per_issue: 3_000_000, max_cost_usd_per_issue: 40, max_runtime_minutes: 90 },
        gates: { spec_approval: true },
        tdd: { enforce: "strict" },
        policy: { protected_paths: [] },
        repos: {},
      },
    });
  });

  it("keeps any key path exactly as given, whatever characters it contains", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", minLength: 1 }), (privateKeyPath) => {
        const parsed = parseHostConfig(renderHostConfig({ appId: 1, privateKeyPath }));
        expect(parsed).toMatchObject({ ok: true, value: { github: { private_key_path: privateKeyPath } } });
      }),
    );
  });
});