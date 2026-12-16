import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeEgressProxyScripts } from "../src/index.js";

let directory: string;
let child: ChildProcess | undefined;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "greenwright-egress-scripts-"));
});
afterEach(async () => {
  child?.kill("SIGKILL");
  child = undefined;
  await rm(directory, { recursive: true, force: true });
});

/** Starts the written proxy with plain Node.js, as its container does, and resolves with its log lines so far once it listens. */
function startProxy(): Promise<{ port: number; lines: string[] }> {
  return new Promise((resolve, reject) => {
    const lines: string[] = [];
    child = spawn(process.execPath, [join(directory, "main.mjs")], {
      env: { GREENWRIGHT_EGRESS_ALLOWLIST: "registry.npmjs.org", GREENWRIGHT_EGRESS_PORT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      for (const line of chunk
        .toString("utf8")
        .split("\n")
        .filter((entry) => entry !== "")) {
        lines.push(line);
        const entry = JSON.parse(line) as { listening?: number };
        if (entry.listening !== undefined) {
          resolve({ port: entry.listening, lines });
        }
      }
    });
    child.on("exit", (code) => reject(new Error(`the proxy stopped with code ${code}`)));
  });
}

describe("writeEgressProxyScripts", () => {
  it("writes plain JavaScript, with no TypeScript left in it", async () => {
    expect(await writeEgressProxyScripts(directory)).toEqual({ ok: true });
    const proxy = await readFile(join(directory, "egress-proxy.mjs"), "utf8");
    expect(proxy).not.toMatch(/\binterface\b|: Server\b|type Socket/);
    expect(proxy).toContain('from "./egress-policy.mjs"');
  });

  it("runs on plain Node.js, reads its allowlist, and refuses what is not on it", async () => {
    expect(await writeEgressProxyScripts(directory)).toEqual({ ok: true });
    const proxy = await startProxy();
    expect(JSON.parse(proxy.lines[0] ?? "{}")).toMatchObject({ allowlist: ["registry.npmjs.org"] });

    const answer = await new Promise<string>((resolve) => {
      const socket = connect({ host: "127.0.0.1", port: proxy.port });
      let received = "";
      socket.on("data", (chunk) => (received += chunk.toString("utf8")));
      socket.on("close", () => resolve(received));
      socket.write("CONNECT example.com:443 HTTP/1.1\r\n\r\n");
    });
    expect(answer).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(proxy.lines.map((line) => JSON.parse(line) as { target?: string; allowed?: boolean })).toContainEqual(
      expect.objectContaining({ target: "example.com:443", allowed: false }),
    );
  });
});
