import { describe, expect, it } from "vitest";
import { ADMINISTRATORS_SID, SYSTEM_SID, judgeAcl, parseAclReport, type AclReport } from "../src/index.js";

const USER = "S-1-5-21-1004336348-1177238915-682003330-1001";
const OTHER = "S-1-5-21-1004336348-1177238915-682003330-1002";
const EVERYONE = "S-1-1-0";
const USERS = "S-1-5-32-545";
const PATH = "C:\\Users\\Yoric\\.greenwright\\app.pem";

/** A list that is private: the user, SYSTEM and Administrators, nothing inherited. */
const PRIVATE: AclReport = {
  user: USER,
  owner: USER,
  protected: true,
  rules: [
    { sid: USER, type: "Allow" },
    { sid: SYSTEM_SID, type: "Allow" },
    { sid: ADMINISTRATORS_SID, type: "Allow" },
  ],
};

describe("judgeAcl", () => {
  it("accepts a list for the user, SYSTEM and Administrators only, inheriting nothing", () => {
    expect(judgeAcl(PRIVATE, PATH, "file")).toEqual({ ok: true });
  });

  it("accepts a file owned by Administrators, as files made by an elevated account are", () => {
    expect(judgeAcl({ ...PRIVATE, owner: ADMINISTRATORS_SID }, PATH, "file")).toEqual({ ok: true });
  });

  it("ignores entries that deny access: they only take access away", () => {
    expect(judgeAcl({ ...PRIVATE, rules: [...PRIVATE.rules, { sid: EVERYONE, type: "Deny" }] }, PATH, "file")).toEqual({ ok: true });
  });

  it.each([
    ["granted to Everyone", { rules: [...PRIVATE.rules, { sid: EVERYONE, type: "Allow" as const }] }, "grants access to other accounts (S-1-1-0)"],
    ["granted to all local users", { rules: [...PRIVATE.rules, { sid: USERS, type: "Allow" as const }] }, "grants access to other accounts (S-1-5-32-545)"],
    ["granted to another person", { rules: [...PRIVATE.rules, { sid: OTHER, type: "Allow" as const }] }, `grants access to other accounts (${OTHER})`],
    ["inheriting from its folder", { protected: false }, "inherits permissions from its folder"],
    ["owned by another person", { owner: OTHER }, `is owned by another account (${OTHER})`],
    ["granting the user nothing", { rules: [{ sid: SYSTEM_SID, type: "Allow" as const }] }, "grants you no access"],
  ])("refuses a file %s", (_description, change, reason) => {
    const result = judgeAcl({ ...PRIVATE, ...change }, PATH, "file");
    expect(result).toEqual({ ok: false, message: expect.stringContaining(reason) });
  });

  it("says how to fix it, with the user's SID, for a file and for a directory", () => {
    expect(judgeAcl({ ...PRIVATE, protected: false }, PATH, "file")).toMatchObject({
      message: expect.stringContaining(`fix it with: icacls "${PATH}" /inheritance:r /grant:r "*${USER}:F"`),
    });
    expect(judgeAcl({ ...PRIVATE, protected: false }, "C:\\Users\\Yoric\\.greenwright", "directory")).toMatchObject({
      message: expect.stringContaining(`/grant:r "*${USER}:(OI)(CI)F"`),
    });
  });
});

describe("parseAclReport", () => {
  const report = { user: USER, owner: USER, protected: true, rules: [{ sid: USER, type: "Allow" }] };

  it("reads the report the PowerShell script prints", () => {
    expect(parseAclReport(JSON.stringify(report))).toEqual(report);
  });

  it.each([
    ["text that is not JSON", "Get-Acl : Cannot find path"],
    ["an account given by name instead of SID", JSON.stringify({ ...report, owner: "BUILTIN\\Administrators" })],
    ["a rule of an unknown type", JSON.stringify({ ...report, rules: [{ sid: USER, type: "Audit" }] })],
    ["rules that are not a list", JSON.stringify({ ...report, rules: { sid: USER, type: "Allow" } })],
    ["no answer about inheritance", JSON.stringify({ user: USER, owner: USER, rules: [] })],
  ])("refuses %s, so nothing unexpected is ever taken as private", (_description, text) => {
    expect(parseAclReport(text)).toBeUndefined();
  });
});
