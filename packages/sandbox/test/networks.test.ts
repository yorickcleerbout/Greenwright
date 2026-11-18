import { describe, expect, it } from "vitest";
import { ensureNetworks, type RunProcess } from "../src/index.js";

const PODMAN = { command: "podman" } as const;

/** A fake runtime command line: networks that exist, with whether they are internal. */
function fakeRuntime(existing: Record<string, boolean>, { createFails = false } = {}) {
  const asked: string[] = [];
  const run: RunProcess = async (_command, args) => {
    asked.push(args.join(" "));
    const reply = (exitCode: number, stdout = "", stderr = "") => ({ ok: true as const, value: { exitCode, stdout, stderr, timedOut: false, truncated: false } });
    const name = args.at(-1) ?? "";
    if (args[1] === "inspect") {
      return name in existing ? reply(0, `${String(existing[name])}\n`) : reply(125, "", `Error: network ${name}: unable to find network\n`);
    }
    return createFails ? reply(125, "", "Error: subnet already in use\n") : reply(0, `${name}\n`);
  };
  return { run, asked };
}

describe("ensureNetworks", () => {
  it("creates both networks as internal when they do not exist", async () => {
    const { run, asked } = fakeRuntime({});
    expect(await ensureNetworks(PODMAN, run)).toEqual({ ok: true });
    expect(asked).toEqual([
      "network inspect --format {{.Internal}} greenwright-model",
      "network create --internal greenwright-model",
      "network inspect --format {{.Internal}} greenwright-egress",
      "network create --internal greenwright-egress",
    ]);
  });

  it("uses internal networks that exist already", async () => {
    const { run, asked } = fakeRuntime({ "greenwright-model": true, "greenwright-egress": true });
    expect(await ensureNetworks(PODMAN, run)).toEqual({ ok: true });
    expect(asked.filter((call) => call.includes("create"))).toEqual([]);
  });

  it("refuses an existing network that is not internal, and says how to fix it", async () => {
    const { run } = fakeRuntime({ "greenwright-model": false });
    expect(await ensureNetworks(PODMAN, run)).toEqual({
      ok: false,
      error: expect.stringContaining("podman network rm greenwright-model"),
    });
  });

  it("reports a network it could not create", async () => {
    const { run } = fakeRuntime({}, { createFails: true });
    expect(await ensureNetworks(PODMAN, run)).toEqual({ ok: false, error: expect.stringContaining("subnet already in use") });
  });
});