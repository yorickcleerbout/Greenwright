import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { leaseHolderName, openStore } from "../src/index.js";

describe("leaseHolderName", () => {
  it("joins host, process id and random part", () => {
    expect(leaseHolderName("laptop.local", 4242, "9f3a1c2e")).toBe("laptop.local:4242:9f3a1c2e");
  });

  it.each([
    ["a host name with spaces and symbols", ["my laptop!", 7, "ab"], "my-laptop-:7:ab"],
    ["an empty host name", ["", 7, "ab"], "host:7:ab"],
    ["a negative process id", ["box", -1, "ab"], "box:0:ab"],
  ] as const)("makes %s safe", (_description, [host, pid, random], expected) => {
    expect(leaseHolderName(host, pid, random)).toBe(expected);
  });

  it("always gives a name the store accepts as a lease holder", async () => {
    const opened = await openStore(":memory:");
    if (!opened.ok) throw new Error(opened.error);
    const store = opened.value;
    store.track({ repo: "acme/shop", number: 1 });

    fc.assert(
      fc.property(fc.string(), fc.integer(), fc.string(), (host, pid, random) => {
        const holder = leaseHolderName(host, pid, random);
        expect(store.acquire({ repo: "acme/shop", number: 1 }, holder, 1000)).toMatchObject({ ok: true });
        expect(store.release({ repo: "acme/shop", number: 1 }, holder)).toMatchObject({ ok: true });
      }),
    );
    store.close();
  });
});
