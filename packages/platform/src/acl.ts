// Windows access control lists (ADR-0015). On Windows, "only you can read
// this" is not a matter of permission bits but of the list of accounts a file
// grants access to. Accounts are handled by their security identifier (SID),
// which is the same in every language, never by their name.

/** The operating system's own accounts, which can take any file anyway. */
export const SYSTEM_SID = "S-1-5-18";
export const ADMINISTRATORS_SID = "S-1-5-32-544";

/** What a file's or directory's access control list says, with every account as a SID. */
export interface AclReport {
  /** The account running Greenwright. */
  readonly user: string;
  readonly owner: string;
  /** True when the list does not inherit entries from the parent folder. */
  readonly protected: boolean;
  readonly rules: readonly { readonly sid: string; readonly type: "Allow" | "Deny" }[];
}

/** Private, or why not. */
export type PrivacyResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** A security identifier: "S-1-" and dash-separated numbers. */
const SID = /^S-1-[0-9]+(-[0-9]+)+$/;

/**
 * Reads the JSON report printed by the PowerShell script, checking every
 * field: anything unexpected means "unknown", never "private". Never throws.
 */
export function parseAclReport(text: string): AclReport | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const { user, owner, protected: isProtected, rules } = value as Record<string, unknown>;
  if (typeof user !== "string" || !SID.test(user) || typeof owner !== "string" || !SID.test(owner) || typeof isProtected !== "boolean") {
    return undefined;
  }
  if (!Array.isArray(rules)) {
    return undefined;
  }
  const checked: { sid: string; type: "Allow" | "Deny" }[] = [];
  for (const rule of rules as unknown[]) {
    const { sid, type } = (typeof rule === "object" && rule !== null ? rule : {}) as Record<string, unknown>;
    if (typeof sid !== "string" || !SID.test(sid) || (type !== "Allow" && type !== "Deny")) {
      return undefined;
    }
    checked.push({ sid, type });
  }
  return { user, owner, protected: isProtected, rules: checked };
}

/**
 * Whether the access control list in `report` is private to its user: owned
 * by the user or the system, inheriting nothing from its folder, and granting
 * access to no one but the user, SYSTEM and Administrators. Deny entries only
 * take access away, so they never make a list less private. Every refusal
 * says how to fix it, with the user's SID, which works in every shell.
 */
export function judgeAcl(report: AclReport, path: string, kind: "file" | "directory"): PrivacyResult {
  const trusted = new Set([report.user, SYSTEM_SID, ADMINISTRATORS_SID]);
  const rights = kind === "directory" ? "(OI)(CI)F" : "F";
  const fix = `fix it with: icacls "${path}" /inheritance:r /grant:r "*${report.user}:${rights}"`;

  if (!trusted.has(report.owner)) {
    return { ok: false, message: `${path} is owned by another account (${report.owner})` };
  }
  if (!report.protected) {
    return { ok: false, message: `${path} inherits permissions from its folder, so others may read it; ${fix}` };
  }
  const others = report.rules.filter((rule) => rule.type === "Allow" && !trusted.has(rule.sid)).map((rule) => rule.sid);
  if (others.length > 0) {
    return { ok: false, message: `${path} grants access to other accounts (${[...new Set(others)].join(", ")}); ${fix}` };
  }
  if (!report.rules.some((rule) => rule.type === "Allow" && rule.sid === report.user)) {
    return { ok: false, message: `${path} grants you no access; ${fix}` };
  }
  return { ok: true };
}
