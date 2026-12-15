import { describe, expect, it } from "vitest";
import { colourChoice } from "../src/colour.js";

/** A terminal as Node describes one; hasColors already says no for NO_COLOR, TERM=dumb and a terminal without colours. */
const terminal = (colours: boolean) => ({ isTTY: true, hasColors: () => colours });

describe("colourChoice", () => {
  it("paints only in a terminal with colours, and never after --no-color, which it takes out of the arguments wherever it is", () => {
    expect(colourChoice(["watch", "--repo", "o/r"], terminal(true))).toEqual({ args: ["watch", "--repo", "o/r"], colour: true });
    expect(colourChoice(["watch", "--no-color", "--repo", "o/r"], terminal(true))).toEqual({ args: ["watch", "--repo", "o/r"], colour: false });
    expect(colourChoice(["--no-color", "doctor"], terminal(true))).toEqual({ args: ["doctor"], colour: false });
    // NO_COLOR, TERM=dumb, or a terminal that has none:
    expect(colourChoice(["doctor"], terminal(false))).toEqual({ args: ["doctor"], colour: false });
    // A pipe, a file, a service manager's log: no terminal at all.
    expect(colourChoice(["doctor"], { isTTY: false })).toEqual({ args: ["doctor"], colour: false });
    expect(colourChoice(["doctor"], {})).toEqual({ args: ["doctor"], colour: false });
  });
});
