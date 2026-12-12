import { describe, expect, it } from "vitest";
import { parseAgentFile } from "../src/index.js";

const FILE = [
  "---",
  "name: planner",
  "description: Plans an approved spec as a list of tests, simplest first.",
  "max_tokens: 8192",
  "max_turns: 25",
  "read_budget: 400_000",
  "---",
  "You are the planner of Greenwright.",
  "",
  "Answer with one JSON object and nothing else:",
  '{"tests": []}',
  "",
].join("\n");

describe("parseAgentFile", () => {
  it("reads the frontmatter, and the instructions exactly as written, without the last line break", () => {
    expect(parseAgentFile(FILE, "planner")).toEqual({
      ok: true,
      value: {
        name: "planner",
        description: "Plans an approved spec as a list of tests, simplest first.",
        maxTokens: 8192,
        maxTurns: 25,
        readBudget: 400_000,
        instructions: 'You are the planner of Greenwright.\n\nAnswer with one JSON object and nothing else:\n{"tests": []}',
      },
    });
  });

  it("reads an agent without a loop, which has no turns or reading budget", () => {
    const intake = "---\nname: intake\ndescription: Decides whether an issue is ready.\nmax_tokens: 1024\n---\nYou are the intake step.\n";
    expect(parseAgentFile(intake, "intake")).toEqual({
      ok: true,
      value: { name: "intake", description: "Decides whether an issue is ready.", maxTokens: 1024, instructions: "You are the intake step." },
    });
  });

  it("takes Windows line breaks as plain ones, so a file edited on Windows gives the same instructions", () => {
    const parsed = parseAgentFile(FILE.replaceAll("\n", "\r\n"), "planner");
    expect(parsed.ok && parsed.value.instructions).toBe('You are the planner of Greenwright.\n\nAnswer with one JSON object and nothing else:\n{"tests": []}');
  });

  it.each([
    ["no frontmatter", "You are the planner.\n", "planner.md must start with a frontmatter between --- lines"],
    ["another agent's name", FILE.replace("name: planner", "name: builder"), 'planner.md names the agent "builder"'],
    ["a key that is not known", FILE.replace("max_turns: 25", "max_turn: 25"), 'planner.md has a key that is not known: "max_turn"'],
    ["a key twice", FILE.replace("max_turns: 25", "max_turns: 25\nmax_turns: 30"), 'planner.md has "max_turns" twice'],
    ["a number that is not one", FILE.replace("max_tokens: 8192", "max_tokens: lots"), "planner.md: max_tokens must be a whole number from 1 to 1000000"],
    ["no description", FILE.replace(/description: .*\n/, ""), "planner.md has no description"],
    ["turns without a reading budget", FILE.replace("read_budget: 400_000\n", ""), "planner.md: max_turns and read_budget go together"],
    ["no instructions", "---\nname: planner\ndescription: x\nmax_tokens: 1\n---\n\n", "planner.md has no instructions"],
  ])("refuses %s, naming the file", (_description, text, error) => {
    expect(parseAgentFile(text, "planner")).toEqual({ ok: false, error });
  });
});
