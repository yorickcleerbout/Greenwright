import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { transition, type IssueState } from "../src/index.js";
import { event, state } from "./arbitraries.js";

const FINISHED = ["merged", "declined", "cancelled"];

describe("transition properties", () => {
  it("never throws, whatever the state and event", () => {
    fc.assert(
      fc.property(state, event, (s, e) => {
        expect(() => transition(s, e)).not.toThrow();
      }),
    );
  });

  it("changes nothing once a run is over", () => {
    const finished = fc.constantFrom<IssueState>({ kind: "merged" }, { kind: "declined" }, { kind: "cancelled" });
    fc.assert(
      fc.property(finished, event, (s, e) => {
        expect(transition(s, e).ok).toBe(false);
      }),
    );
  });

  it("always lets a maintainer cancel a run that is not over", () => {
    fc.assert(
      fc.property(state, (s) => {
        if (!FINISHED.includes(s.kind)) {
          expect(transition(s, { type: "command.cancel" })).toEqual({ ok: true, state: { kind: "cancelled" } });
        }
      }),
    );
  });

  it("only ever builds the spec that was approved or needed no approval", () => {
    fc.assert(
      fc.property(state, event, (s, e) => {
        const next = transition(s, e);
        if (next.ok && next.state.kind === "build" && s.kind === "awaiting-spec-approval") {
          expect(next.state.specHash).toBe(s.specHash);
          expect(e.type === "command.approve" && s.specHash.startsWith(e.specHash) && e.specHash.length >= 12).toBe(true);
        }
      }),
    );
  });
});
