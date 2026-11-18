// The egress proxy runs in its own container, from a stock Node.js image. Its
// code is this package's own egress-policy.ts and egress-proxy.ts, turned into
// plain JavaScript by Node's built-in type stripping (no build tool, no extra
// dependency), plus a small entry point. The files are mounted read-only.
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

/** The port the proxy listens on inside its container. */
export const EGRESS_PROXY_PORT = 3128;

/** Written, or why not. */
export type ScriptsOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** The source files the proxy is made of, next to this file. */
const SOURCES = ["egress-policy", "egress-proxy"] as const;

/**
 * The entry point: reads the allowlist from the environment, listens, and
 * logs one JSON line per decision (the container runtime keeps the log).
 */
const MAIN = `// Written by Greenwright: the egress proxy's entry point inside its container.
import { createEgressProxy } from "./egress-proxy.mjs";

const allowlist = (process.env.GREENWRIGHT_EGRESS_ALLOWLIST ?? "").split(",").filter((name) => name !== "");
const port = Number(process.env.GREENWRIGHT_EGRESS_PORT ?? "${EGRESS_PROXY_PORT}");
const log = (entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));

const server = createEgressProxy({ allowlist, log });
server.listen(port, "0.0.0.0", () => log({ listening: server.address().port, allowlist }));
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
`;

/**
 * Writes the proxy's JavaScript files into `directory`, readable by the
 * container's unprivileged user. Never throws.
 */
export async function writeEgressProxyScripts(directory: string): Promise<ScriptsOutcome> {
  try {
    await mkdir(directory, { recursive: true });
    await chmod(directory, 0o755);
    for (const name of SOURCES) {
      const source = await readFile(new URL(`./${name}.ts`, import.meta.url), "utf8");
      // Type stripping only removes types; the relative imports then point at
      // the .mjs files written next to each other.
      const code = stripTypeScriptTypes(source).replace(/from "\.\/(egress-[a-z]+)\.js"/g, 'from "./$1.mjs"');
      await writeFile(join(directory, `${name}.mjs`), code, { mode: 0o644 });
    }
    await writeFile(join(directory, "main.mjs"), MAIN, { mode: 0o644 });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: `could not write the egress proxy's files: ${error instanceof Error ? error.message : String(error)}` };
  }
}