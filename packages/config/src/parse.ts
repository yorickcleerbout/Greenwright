import { parseDocument } from "yaml";
import type { z } from "zod";
import type { ConfigResult } from "./result.js";

/** Config files are small; anything bigger is a mistake or an attack, and is not parsed at all. */
export const MAX_CONFIG_LENGTH = 65_536;

/**
 * Reads YAML text and validates it against a zod schema, with every safety
 * rule Greenwright applies to configuration files: a size limit, no guessing
 * on YAML errors, no aliases, and every problem reported with its path.
 * Never throws: every outcome is a ConfigResult.
 */
export function parseYamlWith<Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): ConfigResult<z.output<Schema>> {
  // Check the size before doing any work on the text.
  if (text.length > MAX_CONFIG_LENGTH) {
    return {
      ok: false,
      errors: [{ path: "", message: `the file is larger than ${MAX_CONFIG_LENGTH} characters` }],
    };
  }

  const document = parseDocument(text);

  // The YAML parser recovers from mistakes and guesses what was meant. For
  // security settings a guess is not good enough: any YAML error rejects the file.
  if (document.errors.length > 0) {
    const errors = document.errors.map((error) => ({
      path: "",
      // Keep the first line ("... at line 2, column 1:"); the rest is a code excerpt.
      message: (error.message.split("\n")[0] ?? error.message).replace(/:$/, ""),
    }));
    return { ok: false, errors };
  }

  let data: unknown;
  try {
    // Anchors and aliases (&name, *name) are switched off entirely. A config file
    // never needs them, and they are how a few hundred bytes of YAML can expand
    // to gigabytes in memory ("billion laughs"). toJS throws when it meets one.
    data = document.toJS({ maxAliasCount: 0 });
  } catch {
    return {
      ok: false,
      errors: [{ path: "", message: "anchors and aliases (&name, *name) are not allowed in config files" }],
    };
  }

  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => ({
      // A path like ["policy", "protected_paths", 0] becomes "policy.protected_paths.0".
      path: issue.path.map(String).join("."),
      message: issue.message,
    }));
    return { ok: false, errors };
  }
  return { ok: true, value: parsed.data };
}