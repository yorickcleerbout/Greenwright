import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAppJwt } from "../src/index.js";

/**
 * A fresh RSA key pair for this test run, generated in memory. No real key,
 * and no test key, is ever stored in the repository.
 */
const { privateKey: PRIVATE_KEY, publicKey: PUBLIC_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

/** 14 November 2026, 12:00:00 UTC, in milliseconds, and the same moment in seconds. */
const NOW_MS = Date.UTC(2026, 10, 14, 12, 0, 0);
const NOW = NOW_MS / 1000;

/** Splits a JWT into its decoded header and payload, and its signature check. */
function decode(jwt: string) {
  const [header = "", payload = "", signature = ""] = jwt.split(".");
  return {
    header: JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as unknown,
    payload: JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown,
    verifies: verify("sha256", Buffer.from(`${header}.${payload}`), PUBLIC_KEY, Buffer.from(signature, "base64url")),
  };
}

/** The JWT from a successful result; the test fails clearly if there is none. */
function jwtFrom(result: ReturnType<typeof createAppJwt>): string {
  expect(result).toMatchObject({ ok: true });
  return result.ok ? result.value : "";
}

describe("createAppJwt", () => {
  it("is an RS256 JWT whose signature the App's public key verifies", () => {
    const jwt = decode(jwtFrom(createAppJwt(123456, PRIVATE_KEY, NOW_MS)));

    expect(jwt.header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(jwt.verifies).toBe(true);
  });

  it("also accepts a key in PKCS#8 form", () => {
    const pkcs8 = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    }).privateKey;
    expect(createAppJwt(123456, pkcs8, NOW_MS)).toMatchObject({ ok: true });
  });

  it("names the App, is dated a minute early, and expires within GitHub's ten minutes", () => {
    const jwt = decode(jwtFrom(createAppJwt(123456, PRIVATE_KEY, NOW_MS)));

    expect(jwt.payload).toEqual({ iat: NOW - 60, exp: NOW + 9 * 60, iss: "123456" });
  });

  it("names the App by its client ID when given one, as GitHub recommends", () => {
    for (const clientId of ["Iv23liAbCdEf12345678", "Iv1.0123456789abcdef"]) {
      expect(decode(jwtFrom(createAppJwt(clientId, PRIVATE_KEY, NOW_MS))).payload).toMatchObject({ iss: clientId });
    }
    for (const notOne of ["", "Iv", "Iv23 li", "ab1234", "Iv23li\"}", `Iv${"x".repeat(80)}`]) {
      expect(createAppJwt(notOne, PRIVATE_KEY, NOW_MS)).toMatchObject({ ok: false });
    }
  });

  
  describe("refuses what cannot make a valid token, without throwing", () => {
    const ecKey = generateKeyPairSync("ec", {
      namedCurve: "P-256",
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    }).privateKey;

    it.each([
      ["a key that is not a key", 123456, "-----BEGIN RSA PRIVATE KEY-----\nnot a key\n-----END RSA PRIVATE KEY-----\n"],
      ["an EC key instead of an RSA key", 123456, ecKey],
      ["an App ID of 0", 0, PRIVATE_KEY],
      ["a fractional App ID", 1.5, PRIVATE_KEY],
      ["NaN as App ID", Number.NaN, PRIVATE_KEY],
    ])("%s", (_description, appId, key) => {
      expect(() => createAppJwt(appId, key, NOW_MS)).not.toThrow();
      expect(createAppJwt(appId, key, NOW_MS)).toMatchObject({ ok: false });
    });

    it("never repeats the key in its error", () => {
      const broken = "-----BEGIN RSA PRIVATE KEY-----\nSECRET-LOOKING-CONTENT\n-----END RSA PRIVATE KEY-----\n";
      expect(() => createAppJwt(123456, broken, NOW_MS)).not.toThrow();
      expect(JSON.stringify(createAppJwt(123456, broken, NOW_MS))).not.toContain("SECRET-LOOKING-CONTENT");
    });
  });
});