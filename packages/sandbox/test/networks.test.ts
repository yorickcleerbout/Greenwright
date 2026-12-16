import { describe, expect, it } from "vitest";
import { ensureNetworks, checkNetworks, type RunProcess } from "../src/index.js";

const PODMAN = { command: "podman" } as const;

/** A fake runtime command line: networks that exist, with what `network inspect` prints for them. */
function fakeRuntime(existing: Record<string, string>, { createFails = false } = {}) {
  const asked: string[] = [];
  const run: RunProcess = async (_command, args) => {
    asked.push(args.join(" "));
    const reply = (exitCode: number, stdout = "", stderr = "") => ({
      ok: true as const,
      value: { exitCode, stdout, stderr, timedOut: false, truncated: false },
    });
    const name = args.at(-1) ?? "";
    if (args[1] === "inspect") {
      return name in existing ? reply(0, `${existing[name]}\n`) : reply(125, "", `Error: network ${name}: unable to find network\n`);
    }
    return createFails ? reply(125, "", "Error: subnet already in use\n") : reply(0, `${name}\n`);
  };
  return { run, asked };
}

describe("ensureNetworks", () => {
  it("creates both networks as internal and without DNS under Podman", async () => {
    const { run, asked } = fakeRuntime({});
    expect(await ensureNetworks(PODMAN, run)).toEqual({ ok: true });
    expect(asked).toEqual([
      "network inspect --format {{.Internal}} {{.DNSEnabled}} greenwright-model",
      "network create --internal --disable-dns greenwright-model",
      "network inspect --format {{.Internal}} {{.DNSEnabled}} greenwright-egress",
      "network create --internal --disable-dns greenwright-egress",
    ]);
  });

  it("creates them as internal under Docker, which cannot switch a network's DNS off", async () => {
    const { run, asked } = fakeRuntime({});
    expect(await ensureNetworks({ command: "docker" }, run)).toEqual({ ok: true });
    expect(asked.filter((call) => call.includes("create"))).toEqual([
      "network create --internal greenwright-model",
      "network create --internal greenwright-egress",
    ]);
  });

  it("uses networks that exist already as they should", async () => {
    const { run, asked } = fakeRuntime({ "greenwright-model": "true false", "greenwright-egress": "true false" });
    expect(await ensureNetworks(PODMAN, run)).toEqual({ ok: true });
    expect(asked.filter((call) => call.includes("create"))).toEqual([]);
  });

  it("refuses an existing network with its own DNS, as an earlier Greenwright made them", async () => {
    const { run } = fakeRuntime({ "greenwright-model": "true false", "greenwright-egress": "true true" });
    expect(await ensureNetworks(PODMAN, run)).toEqual({
      ok: false,
      error: expect.stringContaining("podman network rm greenwright-egress"),
    });
  });

  it("refuses an existing network that is not internal, and says how to fix it", async () => {
    const { run } = fakeRuntime({ "greenwright-model": "false false" });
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

describe("checkNetworks", () => {
  it("reports each network as ready, missing or wrong, and changes nothing", async () => {
    const { run, asked } = fakeRuntime({ "greenwright-model": "true false", "greenwright-egress": "true true" });
    expect(await checkNetworks(PODMAN, run)).toEqual({ ok: true, value: { "greenwright-model": "ready", "greenwright-egress": "wrong" } });
    expect(asked.filter((call) => !call.startsWith("network inspect"))).toEqual([]);
  });

  it("reports missing networks", async () => {
    const { run } = fakeRuntime({});
    expect(await checkNetworks(PODMAN, run)).toEqual({ ok: true, value: { "greenwright-model": "missing", "greenwright-egress": "missing" } });
  });
});
