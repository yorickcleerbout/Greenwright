import { describe, expect, it } from "vitest";
import { checkCallback, createState } from "../src/index.js";

describe("createState", () => {
  it("is 256 random bits, written with URL-safe characters", () => {
    expect(createState()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("is different every time", () => {
    const states = new Set(Array.from({ length: 1_000 }, () => createState()));
    expect(states.size).toBe(1_000);
  });
});

describe("checkCallback", () => {
  const state = "c3RhdGUtZm9yLXRoaXMtcnVuLW9mLWdyZWVud3JpZ2h0";
  const callback = (query: string) => new URL(`http://127.0.0.1:43210/callback?${query}`);

  it("returns the code when the state matches", () => {
    expect(checkCallback(callback(`code=a180b1a3d263c81bc6441d7b990bae27d4c10679&state=${state}`), state)).toEqual({
      ok: true,
      value: "a180b1a3d263c81bc6441d7b990bae27d4c10679",
    });
  });

  it.each([
    ["no state", "code=abc123"],
    ["a different state", "code=abc123&state=somebody-else"],
  ])("refuses a callback with %s", (_description, query) => {
    expect(checkCallback(callback(query), state)).toMatchObject({ ok: false });
  });

  
  it.each([
    ["no code", `state=${state}`],
    ["an empty code", `code=&state=${state}`],
    ["a code that could change the API path", `code=..%2F..%2Fuser&state=${state}`],
    ["two codes", `code=abc123&code=def456&state=${state}`],
    ["two states", `code=abc123&state=${state}&state=${state}`],
  ])("refuses a callback with %s", (_description, query) => {
    expect(checkCallback(callback(query), state)).toMatchObject({ ok: false });
  });
});