// The model proxy runs in its own container from a stock Node.js image, like
// the egress proxy: its code is this package's own TypeScript, turned into
// plain JavaScript by Node's built-in type stripping, plus a small entry point.
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

/** The ports inside the container: the proxy for sandboxes, the admin server for the host. */
export const MODEL_PROXY_PORT = 8080;
export const MODEL_ADMIN_PORT = 8081;

/** Written, or why not. */
export type ScriptsOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** The source files the proxy is made of, next to this file. */
const SOURCES = ["run-tokens", "budget", "retry", "model-proxy", "admin"] as const;

/**
 * The entry point. It reads the key, the admin secret and the prices from its
 * environment, removes them from it, and starts both servers. It logs one
 * JSON line per decision, never a key, a token or a message.
 */
const MAIN = `// Written by Greenwright: the model proxy's entry point inside its container.
import { createAdminServer } from "./admin.mjs";
import { createModelProxy } from "./model-proxy.mjs";
import { createRunTokens } from "./run-tokens.mjs";

const anthropicKey = process.env.GREENWRIGHT_ANTHROPIC_KEY ?? "";
const secret = process.env.GREENWRIGHT_ADMIN_SECRET ?? "";
const prices = JSON.parse(process.env.GREENWRIGHT_MODEL_PRICES ?? "{}");
for (const name of ["GREENWRIGHT_ANTHROPIC_KEY", "GREENWRIGHT_ADMIN_SECRET"]) {
  delete process.env[name];
}
const log = (entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));
if (anthropicKey === "" || secret.length < 32) {
  log({ error: "the model proxy needs an API key and an admin secret of at least 32 characters" });
  process.exit(1);
}

const tokens = createRunTokens();
const proxy = createModelProxy({ tokens, prices, anthropicKey, log });
const admin = createAdminServer({ tokens, usage: (runId) => proxy.usage(runId), secret });
proxy.server.listen(Number(process.env.GREENWRIGHT_MODEL_PORT ?? "${MODEL_PROXY_PORT}"), "0.0.0.0", () =>
  admin.listen(Number(process.env.GREENWRIGHT_ADMIN_PORT ?? "${MODEL_ADMIN_PORT}"), "0.0.0.0", () =>
    log({ listening: proxy.server.address().port, admin: admin.address().port, models: Object.keys(prices) }),
  ),
);
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => proxy.server.close(() => admin.close(() => process.exit(0))));
}
`;

/**
 * Writes the model proxy's JavaScript files into `directory`, readable by the
 * container's unprivileged user. Never throws.
 */
export async function writeModelProxyScripts(directory: string): Promise<ScriptsOutcome> {
  try {
    await mkdir(directory, { recursive: true });
    await chmod(directory, 0o755);
    for (const name of SOURCES) {
      const source = await readFile(new URL(`./${name}.ts`, import.meta.url), "utf8");
      const code = stripTypeScriptTypes(source).replace(/from "\.\/([a-z-]+)\.js"/g, 'from "./$1.mjs"');
      await writeFile(join(directory, `${name}.mjs`), code, { mode: 0o644 });
    }
    await writeFile(join(directory, "main.mjs"), MAIN, { mode: 0o644 });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: `could not write the model proxy's files: ${error instanceof Error ? error.message : String(error)}` };
  }
}