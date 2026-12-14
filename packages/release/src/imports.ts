// The workspace's packages import each other by name ("@greenwright/config").
// In the published package they all live under lib/, so each such import is
// rewritten to a relative path. Nothing else in the code is touched.
import { posix } from "node:path";

/** The rewritten code, or why it could not be rewritten. */
export type RewriteResult = { readonly ok: true; readonly code: string } | { readonly ok: false; readonly error: string };

/**
 * A module specifier of a workspace package, where code imports it: after
 * `from`, after `import(` or right after `import` (an import for its effects
 * alone). The same text anywhere else, in a string, is left alone.
 */
const WORKSPACE_IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(@greenwright\/[^"'\s]*)\2/g;

/**
 * `code`, from the file at `from`, with every import of a workspace package
 * pointing at its file in the published package. `targets` maps each
 * specifier ("@greenwright/config", "@greenwright/platform/testing") to its
 * path; both paths are relative to the package's root, with "/". Never throws.
 */
export function rewriteWorkspaceImports(code: string, from: string, targets: Readonly<Record<string, string>>): RewriteResult {
  let missing: string | undefined;
  const rewritten = code.replace(WORKSPACE_IMPORT, (whole, before: string, quote: string, specifier: string) => {
    // Object.hasOwn: a specifier such as "@greenwright/constructor" must not
    // find something the object inherits.
    const target = Object.hasOwn(targets, specifier) ? targets[specifier] : undefined;
    if (target === undefined) {
      missing ??= specifier;
      return whole;
    }
    const relative = posix.relative(posix.dirname(from), target);
    // A relative import must start with "./" or "../"; "testing.js" alone
    // would be read as a package name.
    const path = relative.startsWith("../") ? relative : `./${relative}`;
    return `${before}${quote}${path}${quote}`;
  });
  if (missing !== undefined) {
    return { ok: false, error: `${from} imports "${missing}", which the published package does not have` };
  }
  return { ok: true, code: rewritten };
}
