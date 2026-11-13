import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseCommand, type Command } from "../src/index.js";

const SPEC_HASH = /^[0-9a-f]{12,64}$/;

/** Any line, but biased towards the pieces that matter to the parser. */
const commentLine = fc.oneof(
  fc.string({ unit: "binary", maxLength: 80 }),
  fc.constantFrom("```", "~~~", "````", "```ts", "> quoted", "    indented", ""),
  fc.constantFrom("retry", "cancel", "status", "approve", "revise", "deploy").chain((name) =>
    fc.string({ unit: "binary", maxLength: 40 }).map((rest) => `/wright ${name} ${rest}`),
  ),
);

/** A whole comment made of such lines, joined with a mix of line endings. */
const commentBody = fc
  .array(fc.tuple(commentLine, fc.constantFrom("\n", "\r\n", "\r")), { maxLength: 20 })
  .map((parts) => parts.map(([line, ending]) => line + ending).join(""));

describe("parseCommand properties", () => {
  it("never throws and always returns a well-formed result", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary" }), commentBody), (body) => {
        const result = parseCommand(body);
        expect(typeof result.ok).toBe("boolean");
        if (result.ok) {
          expect(result.command.name).toMatch(/^(approve|revise|retry|cancel|status)$/);
        }
      }),
    );
  });

  it("only ever approves a well-formed spec hash", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 80 }), (args) => {
        const result = parseCommand(`/wright approve ${args}`);
        if (result.ok && result.command.name === "approve") {
          expect(result.command.specHash).toMatch(SPEC_HASH);
        }
      }),
    );
  });

  it("never finds a command inside a closed code fence", () => {
    const codeLine = commentLine.filter((line) => !/^ {0,3}(`{3,}|~{3,})/.test(line) && !/[\r\n]/.test(line));
    fc.assert(
      fc.property(fc.array(codeLine, { maxLength: 10 }), (code) => {
        const body = ["```", ...code, "```"].join("\n");
        expect(parseCommand(body)).toEqual({ ok: false, error: { reason: "no-command" } });
      }),
    );
  });

  it("parses back every command it can express, whatever chatter comes before it", () => {
    const word = fc.stringMatching(/^[a-z]{1,10}$/);
    const sentence = fc.array(word, { minLength: 1, maxLength: 8 }).map((words) => words.join(" "));
    const command: fc.Arbitrary<Command> = fc.oneof(
      fc.constantFrom<Command>({ name: "retry" }, { name: "cancel" }, { name: "status" }),
      fc.stringMatching(SPEC_HASH).map((specHash): Command => ({ name: "approve", specHash })),
      fc
        .array(sentence, { minLength: 1, maxLength: 5 })
        .map((lines): Command => ({ name: "revise", notes: lines.join("\n") })),
    );
    const render = (c: Command): string => {
      switch (c.name) {
        case "approve":
          return `/wright approve ${c.specHash}`;
        case "revise":
          return `/wright revise ${c.notes}`;
        default:
          return `/wright ${c.name}`;
      }
    };

    fc.assert(
      fc.property(fc.array(sentence, { maxLength: 3 }), command, (chatter, expected) => {
        const body = [...chatter, render(expected)].join("\n");
        expect(parseCommand(body)).toEqual({ ok: true, command: expected });
      }),
    );
  });

  it("never reports a known command as unknown, whatever follows its name", () => {
    // Letters mixed with characters that are easy to get wrong: tabs,
    // non-breaking spaces, zero-width spaces and Unicode line separators.
    const tricky = fc.constantFrom(" ", "\t", "\u00a0", "\u200b", "\u2028", "\u2029", "\u0085");
    const args = fc
    .array(fc.oneof(fc.constantFrom("a", "b", "1", "f"), tricky), { maxLength: 20 })
    .map((chars) => chars.join(""));
    const name = fc.constantFrom("retry", "cancel", "status", "approve", "revise");

    fc.assert(
    fc.property(name, args, (commandName, rest) => {
        const result = parseCommand(`/wright ${commandName} ${rest}`);
        expect(result).not.toMatchObject({ ok: false, error: { reason: "unknown-command" } });
    }),
    );
  });
});