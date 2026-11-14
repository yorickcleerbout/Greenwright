import { describe, expect, it } from "vitest";
import { createState } from "../src/index.js";

describe("createState", () => {
  it("is 256 random bits, written with URL-safe characters", () => {
    expect(createState()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("is different every time", () => {
    const states = new Set(Array.from({ length: 1_000 }, () => createState()));
    expect(states.size).toBe(1_000);
  });
});