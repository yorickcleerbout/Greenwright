// The proxies run their own code in a container, from a stock Node.js image:
// this package's TypeScript files, as plain JavaScript. The published package
// ships that JavaScript next to each file, stripped of its types at build
// time (ADR-0021), so it is read as it is. Only when Greenwright runs from its
// sources is there none, and the types are stripped here, by Node itself.
// Node warns, on its first use, that type stripping is experimental: the
// package never strips at run time, so an installed Greenwright never says it.
// The egress proxy, in @greenwright/sandbox, has the same few lines: neither package
// depends on the other.
import { readFile } from "node:fs/promises";

/**
 * The JavaScript of `name`, a TypeScript file next to `base` (a module's
 * import.meta.url): its .js twin when there is one, otherwise the .ts file
 * with its types stripped.
 */
export async function scriptSource(name: string, base: string): Promise<string> {
  try {
    return await readFile(new URL(`./${name}.js`, base), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  const { stripTypeScriptTypes } = await import("node:module");
  return stripTypeScriptTypes(await readFile(new URL(`./${name}.ts`, base), "utf8"));
}
