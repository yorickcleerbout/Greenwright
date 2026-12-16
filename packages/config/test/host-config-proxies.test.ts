import { describe, expect, it } from "vitest";
import { agentsReady, parseHostConfig, renderHostConfig } from "../src/index.js";

const BASE = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });
const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const MODELS = `models:
  claude-haiku-5-5:
    provider: anthropic
    prices: { input: 0.10, output: 0.50, cache_write: 0.20, cache_read: 0.01 }
`;
const ALL_AGENTS = `agents:
  intake: { model: claude-haiku-5-5 }
  spec_writer: { model: claude-haiku-5-5 }
  planner: { model: claude-haiku-5-5 }
  builder: { model: claude-haiku-5-5 }
  reviewer: { model: claude-haiku-5-5 }
`;

describe("the proxies section of the host config", () => {
  it("names the Node.js image both proxies run on, pinned by digest", () => {
    expect(parseHostConfig(`${BASE}\nproxies:\n  image: ${NODE}\n`)).toMatchObject({ ok: true, value: { proxies: { image: NODE } } });
  });

  it("is optional, so a config written before it stays valid", () => {
    expect(parseHostConfig(BASE)).toMatchObject({ ok: true });
  });

  it.each([
    ["an image by tag, which can change under the same name", "docker.io/library/node:24-alpine"],
    ["a digest that is too short", "docker.io/library/node@sha256:abc123"],
  ])("refuses %s", (_description, image) => {
    expect(parseHostConfig(`${BASE}\nproxies:\n  image: ${image}\n`)).toMatchObject({
      ok: false,
      errors: [{ path: "proxies.image", message: expect.stringContaining("pinned by digest") }],
    });
  });

  it("refuses a setting it does not know", () => {
    expect(parseHostConfig(`${BASE}\nproxies:\n  image: ${NODE}\n  network: host\n`)).toMatchObject({ ok: false });
  });

  it("is shown, commented out, in the config init writes", () => {
    expect(BASE).toContain("# proxies:\n#   image: docker.io/library/node@sha256:");
  });
});

describe("agentsReady", () => {
  const configWith = (extra: string) => {
    const parsed = parseHostConfig(`${BASE}\n${extra}`);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    return parsed.value;
  };

  it("is false without an agents section: runs use the stand-ins", () => {
    expect(agentsReady(configWith(""))).toBe(false);
  });

  it("is false while any agent has no model", () => {
    expect(agentsReady(configWith(`${MODELS}agents:\n  intake: { model: claude-haiku-5-5 }\n`))).toBe(false);
  });

  it("is true once every agent has a model", () => {
    expect(agentsReady(configWith(`${MODELS}${ALL_AGENTS}`))).toBe(true);
  });
});
