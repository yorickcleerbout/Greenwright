// An agent's definition as a Markdown file (packages/agents/agents/<name>.md):
// a short frontmatter with what the code needs to know about the agent (its
// name, what it is for, how long its answers and its runs may be), then its
// fixed instructions, which become the system prompt as written. Pure: no
// I/O, never throws.
//
// The frontmatter is a deliberately small subset of YAML: one `key: value`
// per line, no nesting, no quoting. That keeps the parser a few lines with
// no dependency, and a file that strays from it is refused with the reason
// rather than read in some surprising way. Every agent file ships inside
// the package, so a refusal is a bug caught by the tests, never at a run.

/** One agent, as its file defines it. */
export interface AgentDefinition {
  readonly name: string;
  readonly description: string;
  /** The most tokens of one model turn. */
  readonly maxTokens: number;
  /** For agents that run the agent loop: how many turns, and how many characters of reading. */
  readonly maxTurns?: number;
  readonly readBudget?: number;
  /** The fixed instructions: the system prompt, exactly as the file has it. */
  readonly instructions: string;
}

type Parsed = { readonly ok: true; readonly value: AgentDefinition } | { readonly ok: false; readonly error: string };

const KEYS = ["name", "description", "max_tokens", "max_turns", "read_budget"] as const;
type Key = (typeof KEYS)[number];
const NUMBERS: readonly Key[] = ["max_tokens", "max_turns", "read_budget"];
const MAX_NUMBER = 1_000_000;

export function parseAgentFile(text: string, name: string): Parsed {
  const file = `${name}.md`;
  const fail = (error: string): Parsed => ({ ok: false, error });
  // A file saved on Windows has \r\n; the instructions must not depend on that.
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const close = lines.indexOf("---", 1);
  if (lines[0] !== "---" || close === -1) return fail(`${file} must start with a frontmatter between --- lines`);

  const fields = new Map<Key, string>();
  for (const line of lines.slice(1, close)) {
    if (line.trim() === "") continue;
    const colon = line.indexOf(":");
    const key = (colon === -1 ? line : line.slice(0, colon)).trim();
    if (!(KEYS as readonly string[]).includes(key)) return fail(`${file} has a key that is not known: "${key}"`);
    if (fields.has(key as Key)) return fail(`${file} has "${key}" twice`);
    fields.set(key as Key, line.slice(colon + 1).trim());
  }

  const numbers = new Map<Key, number>();
  for (const key of NUMBERS) {
    const raw = fields.get(key);
    if (raw === undefined) continue;
    // Underscores group digits, as in the code: 400_000.
    const value = /^\d[\d_]*$/.test(raw) ? Number(raw.replaceAll("_", "")) : NaN;
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_NUMBER) return fail(`${file}: ${key} must be a whole number from 1 to ${MAX_NUMBER}`);
    numbers.set(key, value);
  }

  const named = fields.get("name");
  if (named !== name) return fail(named === undefined || named === "" ? `${file} has no name` : `${file} names the agent "${named}"`);
  const description = fields.get("description") ?? "";
  if (description === "") return fail(`${file} has no description`);
  const maxTokens = numbers.get("max_tokens");
  if (maxTokens === undefined) return fail(`${file} has no max_tokens`);
  const maxTurns = numbers.get("max_turns");
  const readBudget = numbers.get("read_budget");
  if ((maxTurns === undefined) !== (readBudget === undefined)) return fail(`${file}: max_turns and read_budget go together`);

  // The body as written, without the blank lines around it.
  const instructions = lines
    .slice(close + 1)
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");
  if (instructions === "") return fail(`${file} has no instructions`);

  return {
    ok: true,
    value: {
      name,
      description,
      maxTokens,
      ...(maxTurns !== undefined && readBudget !== undefined ? { maxTurns, readBudget } : {}),
      instructions,
    },
  };
}
