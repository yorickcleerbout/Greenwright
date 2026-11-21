// Reading and setting Windows access control lists with Windows' own tools
// (ADR-0015): PowerShell's Get-Acl to read a list with every account as a SID,
// icacls to set one. Node.js has no API for either. Paths never appear in a
// command line that is parsed as a script: PowerShell gets its script encoded,
// and the path through an environment variable.
import { execFile } from "node:child_process";
import { judgeAcl, parseAclReport, type AclReport, type PrivacyResult } from "./acl.js";

/** How a program ended, or why it could not start. */
export type ExecOutcome =
  | { readonly ok: true; readonly value: { readonly exitCode: number | null; readonly stdout: string; readonly stderr: string } }
  | { readonly ok: false; readonly error: string };

/** Runs a program with extra environment variables; tests pass a fake one. */
export type Exec = (file: string, args: readonly string[], env: Readonly<Record<string, string>>) => Promise<ExecOutcome>;

/**
 * The PowerShell script that reports a path's access control list as JSON:
 * the current user, the owner and every rule, all as SIDs, and whether the
 * list inherits from its folder. The path comes from GREENWRIGHT_ACL_PATH.
 */
export const ACL_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$type = [System.Security.Principal.SecurityIdentifier]",
  "$acl = Get-Acl -LiteralPath $env:GREENWRIGHT_ACL_PATH",
  "[pscustomobject]@{",
  "  user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
  "  owner = $acl.GetOwner($type).Value",
  "  protected = $acl.AreAccessRulesProtected",
  "  rules = @($acl.GetAccessRules($true, $true, $type) | ForEach-Object { [pscustomobject]@{ sid = $_.IdentityReference.Value; type = [string]$_.AccessControlType } })",
  "} | ConvertTo-Json -Compress -Depth 3",
].join("\n");

/** A script in the form `powershell -EncodedCommand` takes: UTF-16LE, in base64. Nothing in it is parsed by a shell. */
export function encodeCommand(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

/**
 * The access control list of `path`.
 *
 * Stub: reads nothing.
 */
export async function readAcl(_path: string, _exec: Exec = execFileProcess): Promise<{ readonly ok: true; readonly value: AclReport } | { readonly ok: false; readonly message: string }> {
  return { ok: false, message: "not implemented yet" };
}

/**
 * Whether `path` is private to the current user.
 *
 * Stub: nothing is.
 */
export async function checkWindowsPrivate(_path: string, _kind: "file" | "directory", _exec: Exec = execFileProcess): Promise<PrivacyResult> {
  return { ok: false, message: "not implemented yet" };
}

/**
 * Makes `path` private to the current user.
 *
 * Stub: changes nothing.
 */
export async function restrictToUser(_path: string, _kind: "file" | "directory", _exec: Exec = execFileProcess): Promise<PrivacyResult> {
  return { ok: false, message: "not implemented yet" };
}

/** Runs a program with child_process.execFile: no shell, a time limit, and bounded output. */
export const execFileProcess: Exec = (file, args, env) =>
  new Promise((resolve) => {
    execFile(file, [...args], { env: { ...process.env, ...env }, timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error !== null && typeof error.code !== "number") {
        resolve({ ok: false, error: `could not run ${file}: ${error.message}` });
        return;
      }
      resolve({ ok: true, value: { exitCode: error === null ? 0 : (error.code as number), stdout, stderr } });
    });
  });