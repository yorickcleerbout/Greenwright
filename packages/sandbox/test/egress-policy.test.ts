import { describe, expect, it } from "vitest";
import { DEFAULT_REGISTRIES, isAllowedDestination, parseConnectTarget } from "../src/index.js";

describe("parseConnectTarget", () => {
  it.each([
    ["registry.npmjs.org:443", { host: "registry.npmjs.org", port: 443 }],
    ["Registry.NPMJS.org.:443", { host: "registry.npmjs.org", port: 443 }],
    ["pypi.org:80", { host: "pypi.org", port: 80 }],
  ])("reads %s", (target, destination) => {
    expect(parseConnectTarget(target)).toEqual(destination);
  });

  it.each(["registry.npmjs.org", "registry.npmjs.org:", ":443", "[::1]:443", "registry.npmjs.org:99999", "evil.com:443/path", "a b:443", "registry.npmjs.org:443\r\nX: y"])(
    "refuses %j",
    (target) => {
      expect(parseConnectTarget(target)).toBeUndefined();
    },
  );
});

describe("isAllowedDestination", () => {
  it("allows HTTPS to a registry on the list", () => {
    expect(isAllowedDestination({ host: "registry.npmjs.org", port: 443 }, DEFAULT_REGISTRIES)).toBe(true);
  });

  it.each([
    ["a host that is not on the list", { host: "example.com", port: 443 }],
    ["a subdomain of a host on the list", { host: "evil.registry.npmjs.org", port: 443 }],
    ["a host that only ends like one on the list", { host: "notpypi.org", port: 443 }],
    ["a host on the list, on another port", { host: "registry.npmjs.org", port: 80 }],
    ["an IP address, even with an allowed port", { host: "104.16.0.35", port: 443 }],
  ])("refuses %s", (_description, destination) => {
    expect(isAllowedDestination(destination, DEFAULT_REGISTRIES)).toBe(false);
  });
});