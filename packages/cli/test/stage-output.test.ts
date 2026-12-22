import { describe, expect, it } from "vitest";
import { agentStep, printedLine } from "../src/stage-output.js";

describe("agentStep", () => {
  it.each([
    [
      { tool: "say", text: "The discount is missing.\nI will add it." },
      { kind: "say", text: "The discount is missing. I will add it." },
    ],
    [
      { tool: "list_files", text: "" },
      { kind: "read", text: "listed the files" },
    ],
    [
      { tool: "list_files", text: "src" },
      { kind: "read", text: "listed src" },
    ],
    [
      { tool: "read_file", text: "src/cart.js" },
      { kind: "read", text: "read src/cart.js" },
    ],
    [
      { tool: "search", text: '"total" in src' },
      { kind: "read", text: 'searched for "total" in src' },
    ],
    [
      { tool: "write_file", text: "src/new.js" },
      { kind: "write", text: "wrote src/new.js" },
    ],
    [
      { tool: "edit_file", text: "src/cart.js" },
      { kind: "write", text: "changed src/cart.js" },
    ],
    [
      { tool: "delete_file", text: "src/old.js" },
      { kind: "write", text: "deleted src/old.js" },
    ],
    [
      { tool: "read_file", text: "../secret", refused: true },
      { kind: "refused", text: "tried to read ../secret: refused" },
    ],
    [
      { tool: "no_such_tool", text: "x", refused: true },
      { kind: "refused", text: "asked for a tool there is not" },
    ],
  ])("says %j in words", (step, line) => {
    expect(agentStep(JSON.stringify(step))).toEqual(line);
  });

  it("cleans and shortens what the sandbox reports", () => {
    const step = agentStep(JSON.stringify({ tool: "read_file", text: `\u001b[2Ja\u202eb${"c".repeat(2_000)}` }));
    expect(step?.text ?? "").toMatch(/^read a\ufffdbc+…$/);
    expect(step?.text).toHaveLength(300);
  });

  it("leaves out anything that is not a step, and still reads one after it", () => {
    const lines = ["Warning: something", "", "[]", "null", '{"tool":7,"text":"x"}', '{"tool":"read_file"}', '{"tool":"constructor","text":"x"}'];
    expect([...lines, '{"tool":"read_file","text":"a.js"}'].map(agentStep)).toEqual([...lines.map(() => undefined), { kind: "read", text: "read a.js" }]);
  });
});

describe("printedLine", () => {
  it("keeps what a program prints, without its colours and commands to the terminal, and skips empty lines", () => {
    const lines = ["\u001b[32m ✓\u001b[39m adds an item \u001b[2m3ms\u001b[22m", "\tat cart.js:3", "\u001b]0;title\u0007done", "   ", "\u001b[0m"];
    expect(lines.map(printedLine)).toEqual([
      { kind: "print", text: " ✓ adds an item 3ms" },
      { kind: "print", text: "  at cart.js:3" },
      { kind: "print", text: "done" },
      undefined,
      undefined,
    ]);
  });
});
