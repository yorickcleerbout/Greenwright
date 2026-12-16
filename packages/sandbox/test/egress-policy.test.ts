import { describe, expect, it } from "vitest";
import { DEFAULT_REGISTRIES, isAllowedDestination, parseConnectTarget, isPublicAddress } from "../src/index.js";

describe("parseConnectTarget", () => {
  it.each([
    ["registry.npmjs.org:443", { host: "registry.npmjs.org", port: 443 }],
    ["Registry.NPMJS.org.:443", { host: "registry.npmjs.org", port: 443 }],
    ["pypi.org:80", { host: "pypi.org", port: 80 }],
  ])("reads %s", (target, destination) => {
    expect(parseConnectTarget(target)).toEqual(destination);
  });

  it.each([
    "registry.npmjs.org",
    "registry.npmjs.org:",
    ":443",
    "[::1]:443",
    "registry.npmjs.org:99999",
    "evil.com:443/path",
    "a b:443",
    "registry.npmjs.org:443\r\nX: y",
  ])("refuses %j", (target) => {
    expect(parseConnectTarget(target)).toBeUndefined();
  });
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

describe("isPublicAddress", () => {
  it.each(["104.16.24.35", "151.101.1.69", "2606:4700::6810:1823"])("accepts the public address %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    ["this machine", "127.0.0.1"],
    ["this machine, in IPv6", "::1"],
    ["a private network", "10.1.2.3"],
    ["a private network", "172.20.0.5"],
    ["a home network", "192.168.1.1"],
    ["a cloud metadata service", "169.254.169.254"],
    ["a carrier-grade shared network", "100.64.0.1"],
    ["an IPv4 address hidden in IPv6", "::ffff:127.0.0.1"],
    ["an IPv6 private network", "fd12:3456::1"],
    ["IPv6 link-local", "fe80::1"],
    ["multicast", "224.0.0.1"],
    ["the unspecified address", "0.0.0.0"],
    ["something that is not an address", "registry.npmjs.org"],
  ])("refuses %s (%s)", (_description, address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});
