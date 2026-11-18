import { describe, expect, it } from "vitest";
import { containerArgs, type SandboxRequest } from "../src/index.js";

const IMAGE = `ghcr.io/greenwright/node@sha256:${"a".repeat(64)}`;
const BUILDER: SandboxRequest = {
  profile: "builder",
  name: "greenwright-run-7f3a9c",
  image: IMAGE,
  command: ["node", "/agent/main.js"],
  workspace: "/home/yorick/.greenwright/runs/7f3a9c/workspace",
  dependencies: "/home/yorick/.greenwright/runs/7f3a9c/deps",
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
          ? { profile, name: "greenwright-verify-1", image: IMAGE, command: ["npm", "test"], workspace: "/srv/ws", dependencies: "/srv/deps" }
          : BUILDER;
    expect(valueOf(argsOf(request), "--network")).toBe(network);
  });

  it("passes only the environment it is given, always as NAME=value", () => {
    const args = argsOf(BUILDER);
    expect(args.filter((_arg, index) => args[index - 1] === "--env")).toEqual(["GREENWRIGHT_PROXY_TOKEN=run-token-for-tests"]);
  });

  it("mounts the workspace and the dependencies as the profile says", () => {
    const builder = argsOf(BUILDER);
    expect(builder.filter((_arg, index) => builder[index - 1] === "--mount")).toEqual([
      "type=bind,source=/home/yorick/.greenwright/runs/7f3a9c/workspace,target=/workspace",
      "type=bind,source=/home/yorick/.greenwright/runs/7f3a9c/deps,target=/deps,readonly",
    ]);
    expect(valueOf(builder, "--workdir")).toBe("/workspace");

    const { dependencies: _noDependencies, ...withoutDependencies } = BUILDER;
    const reviewer = argsOf({ ...withoutDependencies, profile: "reviewer", name: "greenwright-review-1" });
    expect(reviewer.filter((_arg, index) => reviewer[index - 1] === "--mount")).toEqual([
      "type=bind,source=/home/yorick/.greenwright/runs/7f3a9c/workspace,target=/workspace,readonly",
    ]);
  });
});