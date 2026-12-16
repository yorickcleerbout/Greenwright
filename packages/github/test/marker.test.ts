import { describe, expect, it } from "vitest";
import { findMarker, renderMarker, findOwnMarker } from "../src/index.js";

const MARKER = { run: "7f3a9c", issue: 42, step: "spec.r2" };
const TEXT = "<!-- greenwright:v1 run=7f3a9c issue=42 step=spec.r2 -->";

describe("findMarker", () => {
  it("finds the marker in a comment, wherever it is", () => {
    expect(findMarker(`## Spec ready\n\nPlease review.\n\n${TEXT}`)).toEqual(MARKER);
  });

  it.each([
    ["a text without a marker", "Just a comment."],
    ["two markers (a quote of another comment)", `${TEXT}\n> ${TEXT.replace("spec.r2", "spec.r1")}`],
    ["a marker of another version", TEXT.replace("greenwright:v1", "greenwright:v2")],
    ["a marker with an extra field", TEXT.replace(" -->", " admin=yes -->")],
    ["a marker with a leading zero in the issue number", TEXT.replace("issue=42", "issue=042")],
  ])("finds none in %s", (_description, body) => {
    expect(findMarker(body)).toBeUndefined();
  });
});

describe("renderMarker", () => {
  it("writes the marker as an HTML comment", () => {
    expect(renderMarker(MARKER)).toEqual({ ok: true, value: TEXT });
  });

  it.each([
    ["a run id that could end the comment", { ...MARKER, run: "x-->y" }],
    ["a step with a space, which could fake another field", { ...MARKER, step: "spec issue=1" }],
    ["a step in upper case", { ...MARKER, step: "SPEC" }],
    ["an issue number of 0", { ...MARKER, issue: 0 }],
    ["a fractional issue number", { ...MARKER, issue: 1.5 }],
  ])("refuses %s", (_description, marker) => {
    expect(renderMarker(marker)).toMatchObject({ ok: false });
  });
});

describe("findOwnMarker", () => {
  it("trusts a marker on a comment the App wrote", () => {
    expect(findOwnMarker({ body: TEXT, author: "greenwright-yorick[bot]" }, "greenwright-yorick")).toEqual(MARKER);
  });

  it.each([
    ["a person who copied the marker", "mallory"],
    ["another App", "other-app[bot]"],
    ["a person whose name looks like the App's", "greenwright-yorick"],
  ])("ignores a marker on a comment by %s", (_description, author) => {
    expect(findOwnMarker({ body: TEXT, author }, "greenwright-yorick")).toBeUndefined();
  });
});
