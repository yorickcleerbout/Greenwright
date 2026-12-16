import { describe, expect, it } from "vitest";
import { containerArgs, type SandboxRequest } from "../src/index.js";

const IMAGE = `ghcr.io/greenwright/node@sha256:${"a".repeat(64)}`;
const BUILDER: SandboxRequest = {
  profile: "builder",
  name: "greenwright-run-7f3a9c",
  image: IMAGE,
  command: ["node", "/agent/main.js"],
  workspace: "/home/yorick/.greenwright/runs/7f3a9c/workspace",
  env: { GREENWRIGHT_PROXY_TOKEN: "run-token-for-tests" },
};

/** The arguments of a request that must be accepted; the test fails with an assertion if it is refused. */
function argsOf(request: SandboxRequest): readonly string[] {
  const result = containerArgs(request);
  expect(result).toMatchObject({ ok: true });
  if (!result.ok) throw new Error("unreachable: checked just above");
  return result.value;
}

/** The value after `flag` in `args`, for flags that take one. */
function valueOf(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

describe("containerArgs", () => {
  it("hardens every container in the same way", () => {
    const args = argsOf(BUILDER);
    expect(args.slice(0, 3)).toEqual(["--rm", "--name", "greenwright-run-7f3a9c"]);
    expect(valueOf(args, "--user")).toBe("10001:10001");
    expect(valueOf(args, "--cap-drop")).toBe("ALL");
    expect(valueOf(args, "--security-opt")).toBe("no-new-privileges");
    expect(args).toContain("--read-only");
    expect(valueOf(args, "--tmpfs")).toBe("/tmp:rw,noexec,nosuid,nodev,size=512m");
    expect(valueOf(args, "--pull")).toBe("never");
    expect([valueOf(args, "--cpus"), valueOf(args, "--memory"), valueOf(args, "--memory-swap"), valueOf(args, "--pids-limit")]).toEqual([
      "2",
      "2048m",
      "2048m",
      "512",
    ]);
  });

  it("ends with the image and the command, so nothing after them is read as an option", () => {
    expect(argsOf(BUILDER).slice(-3)).toEqual([IMAGE, "node", "/agent/main.js"]);
  });

  it.each([
    ["builder", "greenwright-model"],
    ["install", "greenwright-egress"],
    ["verifier", "none"],
  ] as const)("puts the %s on the network %s", (profile, network) => {
    const request: SandboxRequest =
      profile === "install"
        ? { profile, name: "greenwright-install-1", image: IMAGE, command: ["npm", "ci"], dependencies: "/srv/deps" }
        : profile === "verifier"
          ? {
              profile,
              name: "greenwright-verify-1",
              image: IMAGE,
              command: ["npm", "test"],
              workspace: "/srv/ws",
              dependencies: "/srv/deps",
              outputs: "/srv/out",
            }
          : BUILDER;
    expect(valueOf(argsOf(request), "--network")).toBe(network);
  });

  it("passes only the environment it is given, always as NAME=value", () => {
    const args = argsOf(BUILDER);
    expect(args.filter((_arg, index) => args[index - 1] === "--env")).toEqual(["GREENWRIGHT_PROXY_TOKEN=run-token-for-tests"]);
  });

  it("mounts the code read-only for the builder, and nothing else: no agent writes to the host or runs the code", () => {
    const builder = argsOf(BUILDER);
    expect(builder.filter((_arg, index) => builder[index - 1] === "--mount")).toEqual([
      "type=bind,source=/home/yorick/.greenwright/runs/7f3a9c/workspace,target=/workspace,readonly",
    ]);
    expect(valueOf(builder, "--workdir")).toBe("/workspace");
    expect(containerArgs({ ...BUILDER, dependencies: "/home/yorick/.greenwright/runs/7f3a9c/deps" })).toEqual({
      ok: false,
      error: "the builder profile does not mount the dependencies",
    });

    const reviewer = argsOf({ ...BUILDER, profile: "reviewer", name: "greenwright-review-1" });
    expect(reviewer.filter((_arg, index) => reviewer[index - 1] === "--mount")).toEqual([
      "type=bind,source=/home/yorick/.greenwright/runs/7f3a9c/workspace,target=/workspace,readonly",
    ]);
  });

  it("puts the dependencies at /deps for a sandbox without the code, the install, and runs it there, so the package manager reads the project's own settings", () => {
    const install = argsOf({ profile: "install", name: "greenwright-install-1", image: IMAGE, command: ["npm", "ci"], dependencies: "/srv/deps" });
    expect(install.filter((_arg, index) => install[index - 1] === "--mount")).toEqual(["type=bind,source=/srv/deps,target=/deps"]);
    expect(valueOf(install, "--workdir")).toBe("/deps");
  });

  it("gives the baseline the code and the dependencies read-only, and an outputs folder as its only writable mount", () => {
    const baseline = argsOf({
      profile: "baseline",
      name: "greenwright-baseline-1",
      image: IMAGE,
      command: ["npm", "test"],
      workspace: "/srv/ws",
      dependencies: "/srv/deps/node_modules",
      outputs: "/srv/out",
    });
    expect(baseline.filter((_arg, index) => baseline[index - 1] === "--mount")).toEqual([
      "type=bind,source=/srv/ws,target=/workspace,readonly",
      "type=bind,source=/srv/deps/node_modules,target=/workspace/node_modules,readonly",
      "type=bind,source=/srv/out,target=/outputs",
    ]);
  });

  it("mounts folders with the names people give them: spaces, accents, apostrophes and ~", () => {
    const args = argsOf({ ...BUILDER, workspace: "/mnt/c/Users/Jan Peeters/RUNNER~1/Zoë's work" });
    expect(args).toContain("type=bind,source=/mnt/c/Users/Jan Peeters/RUNNER~1/Zoë's work,target=/workspace,readonly");
  });

  it("maps the sandbox's user to the host's user when asked, so mounted folders behave as the user's own", () => {
    const mapped = containerArgs(BUILDER, { mapUserToHost: true });
    expect(mapped.ok && mapped.value.join(" ")).toContain("--userns keep-id:uid=10001,gid=10001");
    expect(argsOf(BUILDER).join(" ")).not.toContain("--userns");
  });

  it("keeps stdin open (--interactive) only for a request that has input", () => {
    expect(argsOf({ ...BUILDER, input: "{}" })).toContain("--interactive");
    expect(argsOf(BUILDER)).not.toContain("--interactive");
  });

  describe("refuses a request that is not exactly as expected", () => {
    it.each<[string, object]>([
      ["an image without a digest", { image: "ghcr.io/greenwright/node:latest" }],
      ["an image with a short digest", { image: `ghcr.io/greenwright/node@sha256:${"a".repeat(63)}` }],
      ["a name outside Greenwright's", { name: "web-server" }],
      ["no command", { command: [] }],
      ["a workspace path with a comma, which could add mount options", { workspace: "/srv/ws,readonly=false" }],
      ["a workspace path with a double quote, which the runtime reads as CSV", { workspace: '/srv/"ws' }],
      ["a workspace path with a line break", { workspace: "/srv/ws\nx" }],
      ["a relative workspace path", { workspace: "srv/ws" }],
      ["a workspace path that climbs out", { workspace: "/srv/ws/../../etc" }],
      ["no workspace for a profile that needs one", { workspace: undefined }],
      ["an environment name that is not one", { env: { "BAD NAME": "x" } }],
      ["an environment value with a line break", { env: { TOKEN: "a\nb" } }],
      ["too many processes", { limits: { pids: 100_000 } }],
      ["NaN as a limit", { limits: { cpus: Number.NaN } }],
      ["a profile that does not exist", { profile: "root" }],
    ])("%s", (_description, change) => {
      // Some of these cannot be written with the right types; the cast stands
      // in for a request built from data at run time.
      const attempt = { ...BUILDER, ...change } as SandboxRequest;
      expect(() => containerArgs(attempt)).not.toThrow();
      expect(containerArgs(attempt)).toMatchObject({ ok: false });
    });

    it.each([
      ["a baseline without an outputs folder", { profile: "baseline", dependencies: "/srv/deps" }, "the baseline profile needs the outputs"],
      ["an outputs folder for a profile that has none", { outputs: "/srv/out" }, "the builder profile does not mount the outputs"],
      [
        "an outputs path with a comma",
        { profile: "baseline", dependencies: "/srv/deps", outputs: "/srv/out,readonly=false" },
        "the baseline profile needs the outputs",
      ],
    ])("refuses %s", (_description, change, error) => {
      const attempt = { ...BUILDER, workspace: "/srv/ws", ...change } as SandboxRequest;
      expect(containerArgs(attempt)).toMatchObject({ ok: false, error: expect.stringContaining(error) });
    });

    it("refuses to mount a workspace into a profile that has none", () => {
      expect(
        containerArgs({
          profile: "install",
          name: "greenwright-install-1",
          image: IMAGE,
          command: ["npm", "ci"],
          dependencies: "/srv/deps",
          workspace: "/srv/ws",
        }),
      ).toMatchObject({ ok: false, error: "the install profile does not mount the workspace" });
    });
  });
});
