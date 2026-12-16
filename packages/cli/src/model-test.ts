// `greenwright sandbox test-model --image <node-image@sha256:...> [--model <name>]
// [--input-price <usd> --output-price <usd>]`: starts the model proxy with the
// API key from ANTHROPIC_API_KEY or ~/.greenwright/anthropic.key, and the model
// and prices from the host config unless given; gives a sandbox a run token, and checks from
// inside it that the key is not there, a wrong token is refused, one small
// request is answered, and the internet cannot be reached without the proxy.
// Then it checks on the host that the proxy counted what that answer cost.
import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_HOST_CONFIG_PATH, modelPricesFrom, readAnthropicKey, readHostConfig } from "@greenwright/config";
import { createAdminClient, writeModelProxyScripts, type ModelPrice } from "@greenwright/proxy";
import {
  MODEL_PROXY_NAME,
  detectRuntime,
  ensureNetworks,
  modelProxyUrl,
  runSandbox,
  startModelProxy,
  stopModelProxy,
  type RunProcess,
} from "@greenwright/sandbox";

/** What the model self-test needs from the outside world. */
export interface ModelTestDeps {
  readonly print: (line: string) => void;
  readonly run: RunProcess;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;
  /** The directory "~" stands for, where ~/.greenwright lives. */
  readonly home: string;
}

/**
 * The image to use, and optionally the model and its prices in US dollars
 * per million tokens. Without them, the intake agent's model and its prices
 * from the host config are used.
 */
export interface ModelTestOptions {
  readonly image: string;
  readonly model?: string;
  readonly prices?: { readonly input: number; readonly output: number };
}

/**
 * The probe, run by Node.js inside a sandbox on greenwright-model. It looks
 * for an API key in its own environment, asks the proxy with a token that was
 * never issued, asks once with its real run token, and tries to reach the
 * provider directly. One key=value line per check.
 */
const PROBE = `
const net = require("node:net");
const base = process.env.GREENWRIGHT_MODEL_URL;
const model = process.env.GREENWRIGHT_TEST_MODEL;
const ask = async (key) => {
  try {
    const response = await fetch(base + "/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: "user", content: "Reply with the single word: ready" }] }),
      signal: AbortSignal.timeout(60000),
    });
    return String(response.status);
  } catch {
    return "error";
  }
};
const direct = () => new Promise((resolve) => {
  const socket = net.connect({ host: "api.anthropic.com", port: 443, timeout: 5000 });
  socket.on("connect", () => { socket.destroy(); resolve("open"); });
  socket.on("timeout", () => { socket.destroy(); resolve("blocked"); });
  socket.on("error", () => resolve("blocked"));
});
(async () => {
  const leaked = Object.values(process.env).some((value) => typeof value === "string" && value.startsWith("sk-ant-"));
  console.log("key=" + (leaked ? "present" : "absent"));
  console.log("wrong-token=" + (await ask("gwr_" + "A".repeat(43))));
  let answer = "error";
  for (let attempt = 0; attempt < 20 && answer === "error"; attempt += 1) {
    answer = await ask(process.env.GREENWRIGHT_RUN_TOKEN);
    if (answer === "error") await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.log("answer=" + answer);
  console.log("direct=" + (await direct()));
})();
`;

/** What each probe line must say, and how to describe the check. */
const EXPECTED: readonly { key: string; value: string; check: string }[] = [
  { key: "key", value: "absent", check: "holds no API key" },
  { key: "wrong-token", value: "401", check: "is refused with a token that was never issued" },
  { key: "answer", value: "200", check: "gets an answer through the model proxy with its run token" },
  { key: "direct", value: "blocked", check: "cannot reach the provider without the proxy" },
];

const PROBE_TIMEOUT_MS = 180_000;

/** Runs the model self-test; returns the exit code. */
export async function runModelTest(deps: ModelTestDeps, options: ModelTestOptions): Promise<number> {
  const { print, run } = deps;
  const key = await readAnthropicKey(deps.env, { home: deps.home });
  if (!key.ok) {
    for (const error of key.errors) {
      print(`✗ ${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}`);
    }
    return 1;
  }
  const anthropicKey = key.value.key;
  const chosen = await chooseModel(deps, options);
  if (!chosen.ok) {
    print(`✗ ${chosen.error}`);
    return 1;
  }
  const { model, price } = chosen.value;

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

  const scratch = await mkdtemp(join(tmpdir(), "greenwright-model-test-"));
  try {
    await chmod(scratch, 0o755);
    const scripts = join(scratch, "proxy");
    const written = await writeModelProxyScripts(scripts);
    if (!written.ok) {
      print(`✗ ${written.error}`);
      return 1;
    }

    const adminSecret = randomBytes(32).toString("base64url");
    const started = await startModelProxy(runtime.value, run, {
      image: options.image,
      scripts,
      anthropicKey,
      adminSecret,
      prices: { [model]: price },
    });
    if (!started.ok) {
      print(`✗ ${started.error}`);
      return 1;
    }
    print(`✓ The model proxy runs on greenwright-model at ${started.value.address}, its admin server at ${started.value.adminUrl}`);

    const admin = createAdminClient(started.value.adminUrl, adminSecret, deps.fetch);
    const runId = `selftest-${randomBytes(4).toString("hex")}`;
    const grant = {
      runId,
      agent: "self-test",
      models: [model],
      budget: { maxTokens: 2000, maxCostUsd: 0.05 },
      expiresAtMs: Date.now() + 10 * 60_000,
    };
    // The admin server may need a moment after the container starts.
    let token = await admin.issue(grant);
    for (let attempt = 0; attempt < 20 && !token.ok; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      token = await admin.issue(grant);
    }
    if (!token.ok) {
      print(`✗ ${token.error}`);
      return 1;
    }

    const outcome = await runSandbox(
      runtime.value,
      {
        profile: "intake",
        name: `greenwright-modeltest-${randomBytes(4).toString("hex")}`,
        image: options.image,
        command: ["node", "-e", PROBE],
        env: { GREENWRIGHT_MODEL_URL: modelProxyUrl(started.value.address), GREENWRIGHT_RUN_TOKEN: token.value, GREENWRIGHT_TEST_MODEL: model },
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
        print(`✓ The sandbox ${check}`);
      } else {
        failures += 1;
        print(`✗ The sandbox ${check}: got ${key}=${actual}`);
      }
    }

    const usage = await admin.usage(runId);
    if (usage.ok && usage.value.tokens > 0) {
      print(`✓ The proxy counted ${usage.value.tokens} tokens for the run, costing ${usage.value.costUsd.toFixed(6)} USD`);
    } else {
      failures += 1;
      print(`✗ The proxy counted nothing for the run${usage.ok ? "" : `: ${usage.error}`}`);
    }
    await admin.revoke(runId);

    if (failures === 0) {
      print("The model proxy holds.");
      return 0;
    }
    const logs = await run(runtime.value.command, ["logs", "--tail", "20", MODEL_PROXY_NAME], { timeoutMs: 30_000 });
    if (logs.ok) {
      for (const line of `${logs.value.stdout}${logs.value.stderr}`.split("\n").filter((entry) => entry.trim() !== "")) {
        print(`  proxy log: ${line}`);
      }
    }
    print(`${failures} check(s) failed: do not run agents on this machine until they pass.`);
    return 1;
  } finally {
    await stopModelProxy(runtime.value, run);
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * The model to try and its prices: from the flags when given, otherwise the
 * intake agent's model and its prices from the host config.
 */
async function chooseModel(
  deps: ModelTestDeps,
  options: ModelTestOptions,
): Promise<{ readonly ok: true; readonly value: { readonly model: string; readonly price: ModelPrice } } | { readonly ok: false; readonly error: string }> {
  if (options.model !== undefined && options.prices !== undefined) {
    // The self-test's own prices: the cache prices equal the input price, and
    // the test request uses no cache, so only input and output are counted.
    const { input, output } = options.prices;
    return {
      ok: true,
      value: { model: options.model, price: { inputPerMillion: input, outputPerMillion: output, cacheWritePerMillion: input, cacheReadPerMillion: input } },
    };
  }
  const config = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
  if (!config.ok) {
    return { ok: false, error: `the host config is not valid (run greenwright doctor), so give --model, --input-price and --output-price` };
  }
  const model = options.model ?? config.value.agents?.intake?.model;
  if (model === undefined) {
    return { ok: false, error: "give --model, or set agents.intake.model in the host config" };
  }
  const prices = modelPricesFrom(config.value);
  const price = Object.hasOwn(prices, model) ? prices[model] : undefined;
  if (price === undefined) {
    return { ok: false, error: `the host config has no prices for ${model}: add it under models:, or give --input-price and --output-price` };
  }
  return { ok: true, value: { model, price } };
}
