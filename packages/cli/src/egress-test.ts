// `greenwright sandbox test-egress --image <node-image@sha256:...>`: starts the
// egress proxy and an install sandbox behind it, and checks from inside the
// sandbox that a registry is reachable through the proxy and nothing else is:
// not another site, not a metadata address, and not the internet directly.
import { randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_REGISTRIES,
  EGRESS_PROXY_ENV,
  EGRESS_PROXY_NAME,
  detectRuntime,
  ensureNetworks,
  runSandbox,
  startEgressProxy,
  stopEgressProxy,
  writeEgressProxyScripts,
  type RunProcess,
} from "@greenwright/sandbox";

/** What the egress self-test needs from the outside world. */
export interface EgressTestDeps {
  readonly print: (line: string) => void;
  readonly run: RunProcess;
}

/**
 * The probe, run by Node.js inside the install sandbox. It asks the proxy
 * for tunnels (retrying the first while the proxy starts), then tries to
 * reach the internet without it, and prints one key=value line per attempt.
 */
const PROBE = `
const http = require("node:http");
const net = require("node:net");
const proxy = new URL(process.env.HTTPS_PROXY);
const tunnel = (target) => new Promise((resolve) => {
  const request = http.request({ host: proxy.hostname, port: Number(proxy.port), method: "CONNECT", path: target, timeout: 8000 });
  request.on("connect", (response, socket) => { socket.destroy(); resolve(response.statusCode === 200 ? "allowed" : "refused-" + response.statusCode); });
  request.on("timeout", () => { request.destroy(); resolve("timeout"); });
  request.on("error", () => resolve("error"));
  request.end();
});
const direct = () => new Promise((resolve) => {
  const socket = net.connect({ host: "example.com", port: 443, timeout: 5000 });
  socket.on("connect", () => { socket.destroy(); resolve("open"); });
  socket.on("timeout", () => { socket.destroy(); resolve("blocked"); });
  socket.on("error", () => resolve("blocked"));
});
(async () => {
  let registry = "error";
  for (let attempt = 0; attempt < 20 && registry === "error"; attempt += 1) {
    registry = await tunnel("registry.npmjs.org:443");
    if (registry === "error") await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.log("registry=" + registry);
  console.log("other-site=" + (await tunnel("example.com:443")));
  console.log("metadata=" + (await tunnel("169.254.169.254:80")));
  console.log("direct=" + (await direct()));
})();
`;

/** What each probe line must say, and how to describe the check. */
const EXPECTED: readonly { key: string; value: string; check: string }[] = [
  { key: "registry", value: "allowed", check: "reaches registry.npmjs.org through the egress proxy" },
  { key: "other-site", value: "refused", check: "cannot reach another site through the proxy" },
  { key: "metadata", value: "refused", check: "cannot reach a cloud metadata address through the proxy" },
  { key: "direct", value: "blocked", check: "cannot reach the internet without the proxy" },
  { key: "other-site", value: "refused-403", check: "cannot reach another site through the proxy" },
  { key: "metadata", value: "refused-403", check: "cannot reach a cloud metadata address through the proxy" },
];

const PROBE_TIMEOUT_MS = 120_000;

/** Runs the egress self-test with `image` (a Node.js image); returns the exit code. */
export async function runEgressTest(deps: EgressTestDeps, image: string): Promise<number> {
  const { print, run } = deps;

  const runtime = await detectRuntime(run);
  if (!runtime.ok) {
    print(`✗ ${runtime.error}`);
    return 1;
  }
  const networks = await ensureNetworks(runtime.value, run);
  if (!networks.ok) {
    print(`✗ ${networks.error}`);
    return 1;
  }

  const scratch = await mkdtemp(join(tmpdir(), "greenwright-egress-test-"));
  try {
    const scripts = join(scratch, "proxy");
    const dependencies = join(scratch, "deps");
    await chmod(scratch, 0o755);
    await mkdir(dependencies);
    await chmod(dependencies, 0o755);
    const written = await writeEgressProxyScripts(scripts);
    if (!written.ok) {
      print(`✗ ${written.error}`);
      return 1;
    }

    const started = await startEgressProxy(runtime.value, run, { image, scripts, allowlist: DEFAULT_REGISTRIES });
    if (!started.ok) {
      print(`✗ ${started.error}`);
      return 1;
    }
    print(`✓ The egress proxy runs on greenwright-egress, allowing: ${DEFAULT_REGISTRIES.join(", ")}`);

    const outcome = await runSandbox(
      runtime.value,
      {
        profile: "install",
        name: `greenwright-egresstest-${randomBytes(4).toString("hex")}`,
        image,
        command: ["node", "-e", PROBE],
        dependencies,
        env: EGRESS_PROXY_ENV,
      },
      run,
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    if (!outcome.ok) {
      print(`✗ ${outcome.error}`);
      return 1;
    }
    if (outcome.value.timedOut || outcome.value.exitCode !== 0) {
      const why = outcome.value.timedOut ? "took too long" : `ended with exit code ${outcome.value.exitCode}`;
      print(`✗ The test container ${why}: ${outcome.value.stderr.trim().split("\n")[0] ?? ""}`);
      return 1;
    }

    const found = new Map(
      outcome.value.stdout
        .split("\n")
        .map((line) => line.trim().split("="))
        .filter((parts): parts is [string, string] => parts.length === 2)
        .map(([key, value]) => [key, value]),
    );
    let failures = 0;
    for (const { key, value, check } of EXPECTED) {
      const actual = found.get(key) ?? "no answer";
      if (actual === value) {
        print(`✓ The install sandbox ${check}`);
      } else {
        failures += 1;
        print(`✗ The install sandbox ${check}: got ${key}=${actual}`);
      }
    }
        if (failures === 0) {
      print("The egress proxy holds.");
      return 0;
    }
    // The proxy's own log says why it decided as it did; show it before the
    // proxy is removed.
    const logs = await run(runtime.value.command, ["logs", "--tail", "20", EGRESS_PROXY_NAME], { timeoutMs: 30_000 });
    if (logs.ok) {
      for (const line of `${logs.value.stdout}${logs.value.stderr}`.split("\n").filter((entry) => entry.trim() !== "")) {
        print(`  proxy log: ${line}`);
      }
    }
    print(`${failures} check(s) failed: do not install dependencies on this machine until they pass.`);
    return 1;
  } finally {
    await stopEgressProxy(runtime.value, run);
    await rm(scratch, { recursive: true, force: true });
  }
}