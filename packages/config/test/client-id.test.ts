import { describe, expect, it } from "vitest";
import { appIssuer, parseHostConfig, renderHostConfig } from "../src/index.js";

describe("the App's client ID in the host config", () => {
  it("is written by init, read back, and names the App in its JWTs; without one, the App ID does", () => {
    const text = renderHostConfig({ appId: 123456, clientId: "Iv23liTestOnly0123", privateKeyPath: "~/.greenwright/app.pem" });
    expect(text).toContain("  client_id: Iv23liTestOnly0123\n");
    const parsed = parseHostConfig(text);
    expect(parsed).toMatchObject({ ok: true, value: { github: { app_id: 123456, client_id: "Iv23liTestOnly0123" } } });
    expect(parsed.ok && appIssuer(parsed.value.github)).toBe("Iv23liTestOnly0123");

    // Optional: a config written before it existed names the App by its App ID.
    const older = parseHostConfig(renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }));
    expect(older.ok && appIssuer(older.value.github)).toBe(123456);
    // Refused when it is not a client ID, rather than sent to GitHub.
    expect(parseHostConfig(text.replace("Iv23liTestOnly0123", "not-one"))).toMatchObject({ ok: false });
  });
});
