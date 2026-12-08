import { describe, expect, it } from "vitest";
import { findRunTrailer, renderRunTrailer, withRunTrailer } from "../src/index.js";

const TRAILER = { run: "7f3a2c", step: "cycle3.green" };

describe("renderRunTrailer", () => {
  it("names the run and the step", () => {
    expect(renderRunTrailer(TRAILER)).toEqual({ ok: true, value: "Greenwright-Run: 7f3a2c step=cycle3.green" });
  });

  it("refuses values that are not plain run ids and step names", () => {
    expect(renderRunTrailer({ run: "7F3A", step: "red" })).toMatchObject({ ok: false });
    expect(renderRunTrailer({ run: "7f3a2c", step: "red step=green" })).toMatchObject({ ok: false });
    expect(renderRunTrailer({ run: "7f3a2c", step: "" })).toMatchObject({ ok: false });
  });
});

describe("withRunTrailer", () => {
  it("adds the trailer as the last paragraph of the message", () => {
    expect(withRunTrailer("test(red): totals round to cents\n\nWhy it matters.\n", TRAILER)).toEqual({
      ok: true,
      value: "test(red): totals round to cents\n\nWhy it matters.\n\nGreenwright-Run: 7f3a2c step=cycle3.green\n",
    });
  });

  it("refuses a message that names a run itself, so no commit can claim another run's step", () => {
    expect(withRunTrailer("fix: x\n\ngreenwright-run: 0000 step=red", TRAILER)).toEqual({
      ok: false,
      error: "a commit message may not contain a Greenwright-Run trailer of its own",
    });
  });
});

describe("findRunTrailer", () => {
  it("reads back the trailer withRunTrailer wrote", () => {
    const message = withRunTrailer("feat(green): totals round to cents", TRAILER);
    expect(message.ok && findRunTrailer(message.value)).toEqual(TRAILER);
  });

  it("finds nothing in a commit Greenwright did not write", () => {
    expect(findRunTrailer("Merge pull request #69 from GreenWright/build/manifests\n")).toBeUndefined();
  });

  it("only reads the last line, so a quoted trailer earlier in the message does not count", () => {
    expect(findRunTrailer("Revert\n\nGreenwright-Run: 7f3a2c step=red\n\nSigned-off-by: A <a@b.c>\n")).toBeUndefined();
  });

  it("reads only what renderRunTrailer could have written", () => {
    expect(findRunTrailer("x\n\nGreenwright-Run: 7f3a2c step=red extra\n")).toBeUndefined();
    expect(findRunTrailer("x\n\nGreenwright-Run: 7F3A2C step=red\n")).toBeUndefined();
  });
});
