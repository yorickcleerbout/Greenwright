// What every end-to-end replay shares: a home with the host config, the
// fake GitHub with acme/shop, the fake machine with a script of model
// answers, fake proxies, and `greenwright watch` itself, run until it has
// polled as often as the replay says.
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addRepoToHostConfig, renderHostConfig, writeNewHostConfig, writeNewPrivateKey } from "@greenwright/config";
import { openStore, type StateChange, type StoredIssue } from "@greenwright/core";
import type { AdminClient } from "@greenwright/proxy";
import type { RunningProxies } from "../../src/proxies.js";
import { createRepoWatcher, type RepoWatcher } from "../../src/repo-watcher.js";
import { openWatchProcess } from "../../src/watch-process.js";
import { runWatch, type WatchDeps } from "../../src/watch.js";
import { createFakeGitHub, type FakeGitHub, type FakeIssue } from "./fake-github.js";
import { createFakeMachine, type Answer, type ScriptedAgent } from "./fake-machine.js";

const { privateKey: PRIVATE_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const MODEL = "claude-sonnet-5-5";
const EXTRA = `
models:
  ${MODEL}:
    provider: anthropic
    prices: { input: 3, output: 15, cache_write: 3.75, cache_read: 0.3 }
agents:
  intake: { model: ${MODEL} }
  spec_writer: { model: ${MODEL} }
  planner: { model: ${MODEL} }
  builder: { model: ${MODEL} }
  reviewer: { model: ${MODEL} }
proxies:
  image: ${NODE}
`;

/** acme/shop's main branch: an npm project with a cart, its test, and the repository's own config. */
export const SHOP: Readonly<Record<string, string>> = {
  "package.json": '{ "name": "shop", "scripts": { "test": "vitest run" } }\n',
  "package-lock.json": "{}\n",
  "src/cart.js": "export const total = (cart, code) => cart.sum;\n",
  "src/cart.test.js": 'check("total adds up the cart", "src/cart.js", "export const total")\n',
  ".greenwright/config.yml": "version: 1\n",
};

/** The issue every replay works on: a feature request with the trigger label, added by a triager. */
export const ISSUE_7 = {
  number: 7,
  title: "Discount codes",
  body: "Customers want to pay less with the code SAVE10.",
  author: "dana",
  labelledBy: "tara",
} as const;

export interface Replay {
  readonly github: FakeGitHub;
  readonly machine: ReturnType<typeof createFakeMachine>;
  /** Every line watch printed. */
  readonly printed: string[];
  /** What each stage said while it worked: "#7 build print: ✓ adds an item". */
  readonly output: string[];
  /** The issue's status comment, as it stands. */
  status(): string;
  /** The spec hash, as short as /wright approve takes it, from the status comment. */
  shownHash(): string;
  /** What the store holds of the issue, and its history, while watch is not running. */
  stored(): Promise<{ readonly issue: StoredIssue | undefined; readonly history: readonly StateChange[] }>;
  /** Deletes the store, as a user who lost ~/.greenwright/state.db would. */
  forgetStore(): Promise<void>;
  /** Runs watch until it has polled `polls` times; may be called again, as a restart. */
  watch(polls: number): Promise<number>;
  /** The repository's watcher, started, for a test that polls it itself; `run` replaces the machine's, and `signal` stops the process. */
  open(run?: WatchDeps["run"], signal?: AbortSignal): Promise<{ readonly watcher: RepoWatcher; close(): Promise<void> }>;
  cleanUp(): Promise<void>;
}

/** Sets up a replay: acme/shop with `files` and `issue` (#7 by default), and the model answers in `script`. */
export async function replay(
  script: Partial<Record<ScriptedAgent, Answer[]>>,
  files: Readonly<Record<string, string>> = SHOP,
  issue: Omit<FakeIssue, "comments"> = ISSUE_7,
): Promise<Replay> {
  const home = await mkdtemp(join(tmpdir(), "greenwright-e2e-"));
  await writeNewPrivateKey("~/.greenwright/app.pem", PRIVATE_KEY, { home });
  await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }) + EXTRA, { home });
  await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home });

  const github = createFakeGitHub(files);
  github.openIssue(issue);
  const machine = createFakeMachine(github, script);
  const printed: string[] = [];
  const output: string[] = [];
  const admin: AdminClient = {
    issue: async () => ({ ok: true, value: "gwr_test-only-run-token" }),
    usage: async () => ({ ok: true, value: { tokens: 1000, costUsd: 0.01 } }),
    revoke: async () => ({ ok: true, value: undefined }),
  };
  const proxies: RunningProxies = {
    runtime: { command: "podman", platform: process.platform },
    admin,
    modelUrl: "http://10.89.0.7:8080",
    egressEnv: { HTTPS_PROXY: "http://10.89.1.2:3128" },
    stop: async () => {},
  };

  const depsFor = (signal: AbortSignal): WatchDeps => ({
    home,
    env: { ANTHROPIC_API_KEY: "sk-ant-test-only-not-a-real-key-0123456789" },
    fetch: github.fetch,
    print: (line) => printed.push(line),
    sleep: async () => {},
    signal,
    leaseHolder: "e2e-host:1:abcd",
    isRunning: (pid) => pid === 1,
    startProxies: async () => ({ ok: true, value: proxies }),
    run: machine.run,
    output: (number, stage, { kind, text }) => output.push(`#${number} ${stage} ${kind}: ${text}`),
  });

  const status = () => github.issues.get(7)?.comments.find((comment) => comment.body.includes(" step=status -->"))?.body ?? "";
  return {
    github,
    machine,
    printed,
    output,
    status,
    shownHash: () => /\/wright approve ([0-9a-f]{12})/.exec(status())?.[1] ?? "",
    watch: (polls) => runWatch(depsFor(github.pollTimes(polls)), { repo: { owner: "acme", name: "shop" }, label: "wright", intervalMs: 60_000 }),
    open: async (run, signal = new AbortController().signal) => {
      github.pollFreely();
      const deps = { ...depsFor(signal), ...(run === undefined ? {} : { run }) };
      const opened = await openWatchProcess(deps, "all");
      if (opened === undefined) throw new Error(printed.join("\n"));
      const watcher = createRepoWatcher({ ...opened.shared, deps }, { owner: "acme", name: "shop" }, "wright");
      if (!(await watcher.start())) throw new Error(printed.join("\n"));
      return { watcher, close: () => opened.close() };
    },
    stored: async () => {
      const store = await openStore(join(home, ".greenwright", "state.db"));
      if (!store.ok) throw new Error(store.error);
      const key = { repo: "acme/shop", number: issue.number };
      const found = store.value.get(key);
      const history = store.value.history(key);
      store.value.close();
      return { issue: found.ok ? found.value : undefined, history: history.ok ? history.value : [] };
    },
    forgetStore: () => rm(join(home, ".greenwright", "state.db"), { force: true }),
    cleanUp: () => rm(home, { recursive: true, force: true }),
  };
}
