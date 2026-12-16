import { describe, expect, it } from "vitest";
import { modelPricesFrom, parseHostConfig, renderHostConfig } from "../src/index.js";

describe("renderHostConfig's models example", () => {
  const text = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });

  /** The commented-out example: from "# models:" to the first line that is not a comment. */
  const lines = text.split("\n");
  const example: string[] = [];
  for (const line of lines.slice(Math.max(lines.indexOf("# models:"), 0))) {
    if (!line.startsWith("# ")) break;
    example.push(line.slice(2));
  }

  it("shows how to add models, without adding any", () => {
    expect(example.join("\n")).toContain("claude-haiku-5-5:");
    expect(example.join("\n")).toContain("agents:");
    const parsed = parseHostConfig(text);
    expect(parsed.ok).toBe(true);
    expect(parsed.ok && parsed.value.models).toBeUndefined();
  });

  it("is a valid models section once its comment signs are removed", () => {
    const parsed = parseHostConfig(`${text}\n${example.join("\n")}\n`);
    expect(parsed.ok && Object.keys(modelPricesFrom(parsed.value))).toEqual(["claude-haiku-5-5"]);
  });
});
