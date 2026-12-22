import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureDashboardToken, readDashboardToken, renderHostConfig, writeNewHostConfig } from "@greenwright/config";
import type { ProbeResult } from "@greenwright/dashboard";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { runDashboard } from "../src/dashboard.js";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-dashboard-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const config = (section = "") =>
  writeNewHostConfig("~/.greenwright/config.yml", `${renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" })}\n${section}`, { home });

/** Runs the command, with `answers` listening on the dashboard's port. */
async function run(answers: ProbeResult) {
  const printed: string[] = [];
  const probed: number[] = [];
  const code = await runDashboard({ home, print: (line) => printed.push(line), probe: async (port) => (probed.push(port), answers) });
  return { code, printed, probed };
}

describe("greenwright dashboard (ADR-0024)", () => {
  it("prints the address, with the token after #, once the dashboard on that port has shown it knows the token", async () => {
    await config("dashboard:\n  port: 8123\n");
    const token = await ensureDashboardToken({ home });
    const { code, printed, probed } = await run("ours");
    expect(code).toBe(0);
    expect(probed).toEqual([8123]);
    expect(printed).toEqual([
      "Open this in a browser on this machine. It holds the dashboard's token, so keep it to yourself:",
      `http://127.0.0.1:8123/#${token.ok ? token.value : ""}`,
    ]);
  });

  it("never gives the token to another program on the port, and says what to do when nothing answers", async () => {
    await config();
    await ensureDashboardToken({ home });
    const token = await readDashboardToken({ home });
    for (const [answers, said] of [
      [
        "other",
        "✗ Port 7333 is answered by something that does not know the dashboard's token: another program, or a start that runs since before the token was replaced",
      ],
      ["free", "✗ Nothing answers on port 7333: greenwright start serves the dashboard while it runs"],
    ] as const) {
      const { code, printed } = await run(answers);
      expect(code).toBe(1);
      expect(printed[0]).toBe(said);
      expect(printed.join("\n")).not.toContain(token.ok ? token.value : "");
    }
  });

  it("says so when there is no setup, no token yet, or no dashboard on purpose, without looking at the port", async () => {
    const none = await run("ours");
    expect(none.printed.join("\n")).toMatch(/^✗ Host config/);
    await config("dashboard:\n  enabled: false\n");
    const off = await run("ours");
    expect(off.printed).toEqual(["✗ The dashboard is turned off (dashboard.enabled in ~/.greenwright/config.yml)"]);
    await rm(join(home, ".greenwright", "config.yml"));
    await config();
    const fresh = await run("ours");
    expect(fresh.printed).toEqual(["✗ The dashboard has no token yet: greenwright start makes it when it first serves the dashboard"]);
    expect([none.code, off.code, fresh.code]).toEqual([1, 1, 1]);
    expect([...none.probed, ...off.probed, ...fresh.probed]).toEqual([]);
  });

  it("is a command of its own, which takes no arguments", async () => {
    const printed: string[] = [];
    const deps = {
      home,
      env: {},
      print: (line: string) => printed.push(line),
      fetch: async () => Promise.reject(new Error("nothing here may call GitHub")),
      browser: () => {},
      sleep: async () => {},
      signal: new AbortController().signal,
    };
    expect(await runCli(["dashboard"], deps)).toBe(1);
    expect(printed.join("\n")).toMatch(/^✗ Host config/);
    expect(await runCli(["dashboard", "--open"], deps)).toBe(2);
    expect(printed).toContain("✗ greenwright dashboard takes no arguments");
    expect(printed.join("\n")).toContain("  greenwright dashboard                         print the address of the dashboard start serves");
  });
});
