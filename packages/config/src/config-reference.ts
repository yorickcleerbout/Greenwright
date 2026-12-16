// The configuration reference (docs/config-reference.md), generated from the
// schemas themselves, so the documentation can never list a key the parser
// refuses or miss one it accepts.
import { z } from "zod";
import { HOST_NOTES, REPO_NOTES } from "./config-notes.js";
import { HostConfigSchema } from "./host-config.js";
import { RepoConfigSchema } from "./repo-config.js";

/** One key of a config file, as the reference lists it. */
export interface ConfigField {
  /** Its path, e.g. "tdd.enforce", "models.<model>.provider" or "review.reviewers[].name". */
  readonly key: string;
  /** What it takes, in words: "true or false", "whole number above 0", "section". */
  readonly type: string;
  /** Whether its section must have it. */
  readonly required: boolean;
}

/** The part of a JSON Schema this walk reads; zod writes the rest, unused here. */
interface JsonSchema {
  readonly type?: string;
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: JsonSchema | boolean;
  readonly items?: JsonSchema;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
}

/**
 * What the entries of each map are called in a key's path. A map's keys are
 * the user's own names (a model, a repository), so the path shows a
 * placeholder for them.
 */
const MAP_KEYS: Readonly<Record<string, string>> = {
  models: "<model>",
  repos: "<owner/name>",
};

/** Larger than any limit a config sets on purpose: zod's bound for a safe integer. */
const UNBOUNDED = Number.MAX_SAFE_INTEGER;

/**
 * Every key `schema` accepts, in the order the schema declares them, a
 * section before its keys. Refinements (two reviewers with one name, an
 * agent's model that has no prices) are not keys, so they are not listed.
 */
export function configFields(schema: z.ZodType): ConfigField[] {
  // zod's own JSON Schema is the structure the parser checks against; a
  // refinement cannot be written as JSON Schema, and "any" keeps it out.
  const json = z.toJSONSchema(schema, { unrepresentable: "any" }) as JsonSchema;
  const fields: ConfigField[] = [];
  addFields(json, "", fields);
  return fields;
}

/** Adds the keys of the object `json` at `prefix` to `fields`. */
function addFields(json: JsonSchema, prefix: string, fields: ConfigField[]): void {
  const required = new Set(json.required ?? []);
  for (const [name, property] of Object.entries(json.properties ?? {})) {
    const key = `${prefix}${name}`;
    fields.push({ key, type: describe(property), required: required.has(name) });
    addInner(property, key, fields);
  }
}

/** Adds what lies inside the value at `key`: a section's keys, a map's entries, a list's entries. */
function addInner(json: JsonSchema, key: string, fields: ConfigField[]): void {
  if (isSection(json)) {
    addFields(json, `${key}.`, fields);
  } else if (isMap(json)) {
    const entry = json.additionalProperties as JsonSchema;
    addInner(entry, `${key}.${MAP_KEYS[key] ?? "<name>"}`, fields);
  } else if (json.type === "array" && json.items !== undefined && isSection(json.items)) {
    addFields(json.items, `${key}[].`, fields);
  }
}

/** An object with keys of its own. */
function isSection(json: JsonSchema): boolean {
  return json.type === "object" && json.properties !== undefined;
}

/** An object whose keys are the user's names, all with one kind of value. */
function isMap(json: JsonSchema): boolean {
  return json.type === "object" && json.properties === undefined && typeof json.additionalProperties === "object";
}

/** What a value takes, in words. */
function describe(json: JsonSchema): string {
  if (json.const !== undefined) return `\`${String(json.const)}\``;
  if (json.enum !== undefined) return oneOf(json.enum.map((value) => `\`${String(value)}\``));
  if (isSection(json)) return "section";
  if (isMap(json)) return "map";
  switch (json.type) {
    case "boolean":
      return "true or false";
    case "integer":
      return `whole number${range(json)}`;
    case "number":
      return `number${range(json)}`;
    case "string":
      return "text";
    case "array": {
      const items = json.items === undefined ? "values" : isSection(json.items) ? "entries" : describe(json.items);
      const count = json.minItems !== undefined && json.maxItems !== undefined ? ` (${json.minItems} to ${json.maxItems})` : "";
      return `list of ${items}${count}`;
    }
    default:
      return "value";
  }
}

/** " above 0", " from 1 to 10", or nothing for a number without bounds. */
function range(json: JsonSchema): string {
  const maximum = json.maximum !== undefined && json.maximum < UNBOUNDED ? json.maximum : undefined;
  if (json.exclusiveMinimum !== undefined)
    return maximum === undefined ? ` above ${json.exclusiveMinimum}` : ` above ${json.exclusiveMinimum}, at most ${maximum}`;
  if (json.minimum !== undefined) return maximum === undefined ? ` of at least ${json.minimum}` : ` from ${json.minimum} to ${maximum}`;
  return maximum === undefined ? "" : ` of at most ${maximum}`;
}

/** "`a`", "`a` or `b`", "`a`, `b` or `c`". */
function oneOf(values: readonly string[]): string {
  return values.length <= 1 ? (values[0] ?? "") : `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`;
}

/**
 * docs/config-reference.md: both config files, one table row per key with
 * what it takes and what it means. The repository's file comes first: it is
 * the one most readers change.
 */
export function configReference(): string {
  return [
    "# Configuration reference",
    "",
    "Generated from the schemas by `pnpm docs:config`; do not edit it by hand. Greenwright reads two files: the repository's, which a maintainer merges, and the host's, on the machine that runs Greenwright. Both are YAML, and both are strict: a key that is not listed here is an error, so a typo never drops a setting quietly. A key marked **Required** must be there whenever its section is. The host config is the ceiling: a repository can make every limit stricter, never looser.",
    "",
    "## Repository config: `.greenwright/config.yml`",
    "",
    "Read from the repository's default branch. Every key is optional except `version`; `greenwright repo add` proposes a commented one in a pull request.",
    "",
    ...table(configFields(RepoConfigSchema), REPO_NOTES),
    "",
    "## Host config: `~/.greenwright/config.yml`",
    "",
    "Written by `greenwright init`, readable by its owner only. Every section is required except `models`, `proxies` and `agents`. API keys are never in this file: the Anthropic key comes from `ANTHROPIC_API_KEY` or `~/.greenwright/anthropic.key`.",
    "",
    ...table(configFields(HostConfigSchema), HOST_NOTES),
    "",
  ].join("\n");
}

/** A Markdown table of `fields`, one row each, with its note. */
function table(fields: readonly ConfigField[], notes: Readonly<Record<string, string>>): string[] {
  return [
    "| Key | Takes | Meaning |",
    "|---|---|---|",
    ...fields.map((field) => `| \`${field.key}\` | ${field.type} | ${field.required ? "**Required.** " : ""}${notes[field.key] ?? ""} |`),
  ];
}
