import { describe, expect, it } from "vitest";
import { parseBuildAnswer } from "../src/index.js";

/** A finished Messages response whose answer is `text`. */
const answer = (text: string) => ({ type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] });
const json = (value: unknown) => answer(JSON.stringify(value));

describe("parseBuildAnswer", () => {
  it.each([
    ["red", "test(red): SAVE10 takes 10% off"],
    ["green", "feat(green): SAVE10 takes 10% off"],
    ["green", "fix(green): totals round to cents"],
    ["refactor", "refactor: one place for the discount rules"],
  ] as const)("reads the %s phase's message", (phase, message) => {
    expect(parseBuildAnswer(json({ message }), phase)).toEqual({ ok: true, value: { message } });
  });

  it("cleans the message: invisible characters out, line breaks as \\n, no white space at the end", () => {
    expect(parseBuildAnswer(json({ message: "test(red): SAVE10​ takes 10% off\r\n\r\nWhy.\n\n " }), "red")).toEqual({
      ok: true,
      value: { message: "test(red): SAVE10 takes 10% off\n\nWhy." },
    });
  });

  it("refuses a message without the phase's prefix", () => {
    expect(parseBuildAnswer(json({ message: "feat(green): SAVE10 takes 10% off" }), "red")).toEqual({
      ok: false,
      error: 'the commit message of a red phase must start with "test(red): "',
    });
    expect(parseBuildAnswer(json({ message: "test(red): SAVE10" }), "green")).toEqual({
      ok: false,
      error: 'the commit message of a green phase must start with "feat(green): " or "fix(green): "',
    });
  });

  it("shortens a first line longer than 72 characters at a word, keeping the whole line as the body's first paragraph", () => {
    const long = "feat(green): discount(total, code) takes 10% off with SAVE10 and rounds half-up to cents";
    expect(parseBuildAnswer(json({ message: `${long}\n\nWhy it matters.` }), "green")).toEqual({
      ok: true,
      value: { message: `feat(green): discount(total, code) takes 10% off with SAVE10 and rounds…\n\n${long}\n\nWhy it matters.` },
    });
    // Without a space to cut at, the line is cut at 71 characters.
    const unbroken = `test(red): ${"x".repeat(80)}`;
    expect(parseBuildAnswer(json({ message: unbroken }), "red")).toEqual({ ok: true, value: { message: `${unbroken.slice(0, 71)}…\n\n${unbroken}` } });
  });

  it("refuses any other answer, saying where without repeating it", () => {
    expect(parseBuildAnswer(json({ message: "test(red): x", push: "main" }), "red")).toEqual({
      ok: false,
      error: "the model's answer is not in the expected form (at the answer: 1 key that was not asked for)",
    });
    expect(parseBuildAnswer(json({ message: "" }), "red")).toMatchObject({ ok: false, error: expect.stringContaining("at message") });
    expect(parseBuildAnswer(answer("Done!"), "red")).toEqual({ ok: false, error: "the model's answer is not one JSON object" });
  });
});
