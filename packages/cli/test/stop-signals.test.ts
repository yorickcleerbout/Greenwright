import { describe, expect, it } from "vitest";
import { stopSignals } from "../src/stop-signals.js";

describe("stopSignals", () => {
  it("lets watch and start stop gently on Ctrl+C, on a service manager's stop and on a closed terminal", () => {
    // SIGTERM is what systemd and launchd send; SIGHUP comes when the terminal
    // (or, on Windows, the console window) closes.
    for (const command of ["watch", "start"]) {
      expect(stopSignals(command)).toEqual(["SIGINT", "SIGTERM", "SIGHUP"]);
    }
    for (const command of ["init", "check", "doctor", "dashboard", "service", "repo", "sandbox", "--version", undefined]) {
      expect(stopSignals(command)).toEqual([]);
    }
  });
});
