import { describe, expect, it } from "vitest";
import { dashboardSettings, parseHostConfig, renderHostConfig } from "../src/index.js";

const BASE = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });

/** What the dashboard section `section` comes down to, or the paths of what is wrong with it. */
const settings = (section: string) => {
  const parsed = parseHostConfig(`${BASE}\n${section}`);
  return parsed.ok ? dashboardSettings(parsed.value) : parsed.errors.map((error) => error.path);
};

describe("the dashboard section of the host config (ADR-0024)", () => {
  it("is on, at port 7333, unless the config says otherwise", () => {
    expect(settings("")).toEqual({ enabled: true, port: 7333 });
    expect(settings("dashboard:\n  port: 8123\n")).toEqual({ enabled: true, port: 8123 });
    expect(settings("dashboard:\n  enabled: false\n")).toEqual({ enabled: false, port: 7333 });
  });

  it("refuses a port that needs root or does not exist, and any setting that would make it listen elsewhere", () => {
    expect(settings("dashboard:\n  port: 80\n")).toEqual(["dashboard.port"]);
    expect(settings("dashboard:\n  port: 65536\n")).toEqual(["dashboard.port"]);
    expect(settings("dashboard:\n  host: 0.0.0.0\n")).toEqual([expect.stringContaining("dashboard")]);
  });
});
