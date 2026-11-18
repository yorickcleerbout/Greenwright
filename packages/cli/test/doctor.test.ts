import { generateKeyPairSync } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { renderHostConfig, writeNewHostConfig, writeNewPrivateKey } from "@greenwright/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runDoctor, type DoctorDeps } from "../src/doctor.js";

/** A fresh RSA key for this test run, in memory. */
const { privateKey: PRIVATE_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const APP = { id: 123456, slug: "greenwright-test", name: "Greenwright (test)", html_url: "https://github.com/apps/greenwright-test", owner: { login: "acme" }, installations_count: 1 };

/** A temporary home with the files `greenwright init` would have written. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-doctor-"));
  await writeNewPrivateKey("~/.greenwright/app.pem", PRIVATE_KEY, { home });
  await writeNewHostConfig(
    "~/.greenwright/config.yml",
    renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }),
    { home },
  );
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** Doctor's outside world: a fake GitHub that answers GET /app with `status`, and a recorded terminal. */
function world(status = 200, nodeVersion = "24.11.0") {
  const printed: string[] = [];
  const asked: string[] = [];
  const deps: DoctorDeps = {
    home,
    env: {},
    nodeVersion,
    print: (line) => printed.push(line),
    fetch: async (input) => {
      asked.push(String(input));
      return new Response(JSON.stringify(status === 200 ? APP : { message: "A JSON web token could not be decoded" }), { status });
    },
  };
  return { deps, printed, asked };
}

describe("runDoctor", () => {
  it("checks everything and reports all is well", async () => {
    const { deps, printed } = world();
    expect(await runDoctor(deps)).toBe(0);
    expect(printed).toEqual([
      "✓ Node.js 24.11.0",
      "✓ ~/.greenwright is private to you",
      "✓ No store yet at ~/.greenwright/state.db; greenwright watch creates it",
      "✓ Host config is valid",
      "✓ Private key ~/.greenwright/app.pem is readable by its owner only",
      "✓ GitHub recognises Greenwright (test) (App ID 123456), installed on 1 account(s)",
      "All checks passed.",
    ]);
  });

  it("keeps checking after a problem, and reports every one", async () => {
    await chmod(join(home, ".greenwright"), 0o777);
    const { deps, printed } = world(200, "22.12.0");

    expect(await runDoctor(deps)).toBe(1);
    expect(printed.filter((line) => line.startsWith("✗"))).toEqual([
      "✗ Node.js 22.12.0 is too old; Greenwright needs 24 or later",
      expect.stringContaining("~/.greenwright can be changed by other users (mode 777)"),
    ]);
    expect(printed).toContain("✓ Host config is valid");
    expect(printed.at(-1)).toBe("2 problem(s) found.");
  });

  it("passes with a warning when others can list the directory", async () => {
    await chmod(join(home, ".greenwright"), 0o755);
    const { deps, printed } = world();

    expect(await runDoctor(deps)).toBe(0);
    expect(printed.at(-1)).toBe("All checks passed, with 1 warning(s).");
  });

  it("does not ask GitHub anything when the host config is missing", async () => {
    await rm(join(home, ".greenwright", "config.yml"));
    const { deps, printed, asked } = world();

    expect(await runDoctor(deps)).toBe(1);
    expect(printed.join("\n")).toContain("run greenwright init first");
    expect(asked).toEqual([]);
  });

  it("checks an existing store, and refuses one from another version", async () => {
    const other = new DatabaseSync(join(home, ".greenwright", "state.db"));
    other.exec("PRAGMA user_version = 99");
    other.close();
    await chmod(join(home, ".greenwright", "state.db"), 0o600);
    const { deps, printed } = world();

    expect(await runDoctor(deps)).toBe(1);
    expect(printed.find((line) => line.startsWith("✗ Store:"))).toContain("different version");
  });

  it("warns about a store others can read", async () => {
    await writeFile(join(home, ".greenwright", "state.db"), "");
    await chmod(join(home, ".greenwright", "state.db"), 0o644);
    const { deps, printed } = world();

    expect(await runDoctor(deps)).toBe(0);
    expect(printed).toContain(
      `! Store ~/.greenwright/state.db can be read by other users (mode 644); fix it with: chmod 600 ${join(home, ".greenwright", "state.db")}`,
    );
  });

  it("reports GitHub's refusal of the App's key", async () => {
    const { deps, printed } = world(401);
    expect(await runDoctor(deps)).toBe(1);
    expect(printed.some((line) => line.startsWith("✗") && line.includes("401"))).toBe(true);
  });
});