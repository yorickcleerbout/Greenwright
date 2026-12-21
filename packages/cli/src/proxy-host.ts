// The proxies a Greenwright process shares between the repositories it
// serves: started the first time an agent needs a model, and stopped once,
// when the process ends. They depend on the host config alone, so a change
// to a repository's config never restarts them.
import { modelPricesFrom, readAnthropicKey, type HostConfig } from "@greenwright/config";
import { describeRuntime, runProcess, type RunProcess } from "@greenwright/sandbox";
import { startProxies, type ProxiesOutcome, type ProxiesRequest, type RunningProxies } from "./proxies.js";

/** What the proxy host needs from the outside world. */
export interface ProxyHostDeps {
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly fetch: typeof fetch;
  readonly print: (line: string) => void;
  /** Runs the container runtime's command line; runProcess unless given. */
  readonly run?: RunProcess;
  /** Starts both proxies; startProxies unless given (tests give a fake). */
  readonly startProxies?: (request: ProxiesRequest) => Promise<ProxiesOutcome>;
}

/** Both proxies of one Greenwright process. */
export interface ProxyHost {
  /**
   * The running proxies, started on the first call, on `image` (the host
   * config's proxies.image) and with the API key. Returns undefined after
   * printing why they cannot run.
   */
  ensure(image: string): Promise<RunningProxies | undefined>;
  /** Stops the proxies, if they were started, and says so. */
  stop(): Promise<void>;
}

/**
 * The proxies of the process, named after `instance` (proxyInstance), so
 * that another Greenwright process on this machine never replaces them.
 */
export function createProxyHost(deps: ProxyHostDeps, hostConfig: HostConfig, instance: string): ProxyHost {
  const { print } = deps;
  let proxies: RunningProxies | undefined;
  // The start in progress, so that two repositories asking at once share it
  // instead of starting a second pair; cleared when it fails, so a later
  // call tries again.
  let starting: Promise<RunningProxies | undefined> | undefined;
  return {
    ensure(image) {
      if (proxies !== undefined) {
        return Promise.resolve(proxies);
      }
      starting ??= begin(image).finally(() => {
        starting = undefined;
      });
      return starting;
    },
    async stop() {
      if (proxies !== undefined) {
        await proxies.stop();
        print("Stopped the proxies.");
      }
    },
  };

  /** Starts both proxies on `image`, with the API key. */
  async function begin(image: string): Promise<RunningProxies | undefined> {
    const apiKey = await readAnthropicKey(deps.env, { home: deps.home });
    if (!apiKey.ok) {
      for (const error of apiKey.errors) {
        print(`✗ Anthropic API key: ${error.message}`);
      }
      return undefined;
    }
    const start = deps.startProxies ?? ((request: ProxiesRequest) => startProxies({ run: deps.run ?? runProcess, fetch: deps.fetch }, request));
    const started = await start({ image, anthropicKey: apiKey.value.key, prices: modelPricesFrom(hostConfig), instance });
    if (!started.ok) {
      print(`✗ Proxies: ${started.error}`);
      return undefined;
    }
    proxies = started.value;
    print(`✓ Model proxy and egress proxy running (${describeRuntime(proxies.runtime)})`);
    return proxies;
  }
}
