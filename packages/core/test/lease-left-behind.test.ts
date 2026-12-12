import { describe, expect, it } from "vitest";
import { isLeftBehind } from "../src/index.js";

const OWN = "build-box:4100:a1b2";
const running = (pids: readonly number[]) => (pid: number) => pids.includes(pid);

describe("isLeftBehind", () => {
  it("finds a lease left by a process on this machine that is no longer running", () => {
    expect(isLeftBehind("build-box:3900:c3d4", OWN, running([4100]))).toBe(true);
  });

  it("finds one left by an earlier process that had this process's id, which the system has since reused", () => {
    expect(isLeftBehind("build-box:4100:e5f6", OWN, running([4100]))).toBe(true);
  });

  it("leaves alone this process's own lease, one of a process still running, one of another machine, and a name it cannot read", () => {
    const anyRunning = running([4100, 3900]);
    expect([
      isLeftBehind(OWN, OWN, anyRunning),
      isLeftBehind("build-box:3900:c3d4", OWN, anyRunning),
      isLeftBehind("laptop:3800:c3d4", OWN, running([4100])),
      isLeftBehind("build-box:not-a-pid:c3d4", OWN, running([4100])),
      isLeftBehind("build-box", OWN, running([4100])),
    ]).toEqual([false, false, false, false, false]);
    // A dead process on this machine still is, so the rule is about the holder.
    expect(isLeftBehind("build-box:3900:c3d4", OWN, running([4100]))).toBe(true);
  });
});
