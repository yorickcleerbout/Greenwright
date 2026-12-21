import { describe, expect, it } from "vitest";
import { createRunSlots } from "../src/run-slots.js";

describe("createRunSlots", () => {
  it("gives out at most max slots at once, and a slot again once one is given back", () => {
    const slots = createRunSlots(2);
    const first = slots.take();
    const second = slots.take();
    expect(first).toBeTypeOf("function");
    expect(second).toBeTypeOf("function");
    expect(slots.take()).toBeUndefined();
    expect(slots.inUse()).toBe(2);
    expect(slots.max).toBe(2);

    first?.();
    expect(slots.inUse()).toBe(1);
    expect(slots.take()).toBeTypeOf("function");
    expect(slots.take()).toBeUndefined();
  });

  it("frees a slot once, however often it is given back", () => {
    const slots = createRunSlots(1);
    const release = slots.take();
    release?.();
    release?.();
    expect(slots.inUse()).toBe(0);
    expect(slots.take()).toBeTypeOf("function");
    expect(slots.take()).toBeUndefined();
  });
});
