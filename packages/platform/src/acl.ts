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

/**
 * Reads the JSON report printed by the PowerShell script.
 *
 * Stub: reads nothing.
 */
export function parseAclReport(_text: string): AclReport | undefined {
  return undefined;
}

/**
 * Whether the access control list in `report` is private to its user.
 *
 * Stub: nothing is private.
 */
export function judgeAcl(_report: AclReport, _path: string, _kind: "file" | "directory"): PrivacyResult {
  return { ok: false, message: "not implemented yet" };
}