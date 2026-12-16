import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeModelProxyScripts } from "../src/index.js";

const SECRET = "test-only-admin-secret-0123456789abcdef";
const KEY = "sk-ant-test-only-not-a-real-key";
let directory: string;
let child: ChildProcess | undefined;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "greenwright-model-scripts-"));
});
afterEach(async () => {
  child?.kill("SIGKILL");
  child = undefined;
  await rm(directory, { recursive: true, force: true });
});

/** Starts the written proxy with plain Node.js, as its container does, and resolves with its two ports and log lines. */
function startProxy(): Promise<{ port: number; admin: number; lines: string[] }> {
  return new Promise((resolve, reject) => {
    const lines: string[] = [];
    child = spawn(process.execPath, [join(directory, "main.mjs")], {
      env: {
        GREENWRIGHT_ANTHROPIC_KEY: KEY,
        GREENWRIGHT_ADMIN_SECRET: SECRET,
        GREENWRIGHT_MODEL_PRICES: JSON.stringify({
          "claude-sonnet-test": { inputPerMillion: 3, outputPerMillion: 15, cacheWritePerMillion: 3.75, cacheReadPerMillion: 0.3 },
        }),
        GREENWRIGHT_MODEL_PORT: "0",
        GREENWRIGHT_ADMIN_PORT: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      for (const line of chunk
        .toString("utf8")
        .split("\n")
        .filter((entry) => entry !== "")) {
        lines.push(line);
        const entry = JSON.parse(line) as { listening?: number; admin?: number };
        if (entry.listening !== undefined && entry.admin !== undefined) {
          resolve({ port: entry.listening, admin: entry.admin, lines });
        }
      }
    });
    child.on("exit", (code) => reject(new Error(`the proxy stopped with code ${code}`)));
  });
}

describe("writeModelProxyScripts", () => {
  it("writes plain JavaScript, with no TypeScript left in it", async () => {
    expect(await writeModelProxyScripts(directory)).toEqual({ ok: true });
    const proxy = await readFile(join(directory, "model-proxy.mjs"), "utf8");
    expect(proxy).not.toMatch(/\binterface\b|: Server\b/);
    expect(proxy).toContain('from "./budget.mjs"');
  });

  it("runs on plain Node.js: the admin server issues a token, and the proxy checks it", async () => {
    expect(await writeModelProxyScripts(directory)).toEqual({ ok: true });
    const proxy = await startProxy();
    expect(JSON.parse(proxy.lines[0] ?? "{}")).toMatchObject({ models: ["claude-sonnet-test"] });

    const issued = await fetch(`http://127.0.0.1:${proxy.admin}/grants`, {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({
        runId: "run-1",
        agent: "builder",
        models: ["claude-sonnet-test"],
        budget: { maxTokens: 1000, maxCostUsd: 1 },
        expiresAtMs: Date.now() + 60_000,
      }),
    });
    expect(issued.status).toBe(201);
    const { token } = (await issued.json()) as { token: string };

    const ask = (key: string) =>
      fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
        method: "POST",
        headers: { "x-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ model: "claude-opus-test", max_tokens: 16, messages: [] }),
      });
    expect((await ask("gwr_" + "A".repeat(43))).status).toBe(401);
    expect((await ask(token)).status).toBe(403);
    expect(proxy.lines.join("\n")).not.toContain(KEY);
  });
});
