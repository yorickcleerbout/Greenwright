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
 *
 * It uses .NET only, never a cmdlet: started from PowerShell 7, Windows
 * PowerShell inherits PS7's PSModulePath and then fails to load its own
 * modules (the one with Get-Acl, the one with ConvertTo-Json). The JSON is
 * built by hand from SIDs and fixed words, which parseAclReport checks. An
 * error is written to the error stream as plain text, not as the CLIXML that
 * PowerShell uses for errors when its output is not a console.
 */
export const ACL_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "try {",
  "  $path = $env:GREENWRIGHT_ACL_PATH",
  "  if ([System.IO.Directory]::Exists($path)) { $acl = [System.IO.Directory]::GetAccessControl($path) } else { $acl = [System.IO.File]::GetAccessControl($path) }",
  "  $type = [System.Security.Principal.SecurityIdentifier]",
  '  $rules = @(foreach ($rule in $acl.GetAccessRules($true, $true, $type)) { \'{"sid":"\' + $rule.IdentityReference.Value + \'","type":"\' + $rule.AccessControlType + \'"}\' })',
  "  $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
  "  $protected = if ($acl.AreAccessRulesProtected) { 'true' } else { 'false' }",
  "  [Console]::Out.Write('{\"user\":\"' + $user + '\",\"owner\":\"' + $acl.GetOwner($type).Value + '\",\"protected\":' + $protected + ',\"rules\":[' + ($rules -join ',') + ']}')",
  "} catch {",
  "  [Console]::Error.WriteLine($_.Exception.Message)",
  "  exit 1",
  "}",
].join("\n");

/** A script in the form `powershell -EncodedCommand` takes: UTF-16LE, in base64. Nothing in it is parsed by a shell. */
export function encodeCommand(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

/** The first line of a program's error output, enough to recognise the problem. */
const firstLine = (text: string) => text.trim().split(/\r?\n/)[0] ?? "";

/**
 * The access control list of `path`, every account as a SID. Never throws;
 * an answer that is not exactly as expected is an error, never "private".
 */
export async function readAcl(
  path: string,
  exec: Exec = execFileProcess,
): Promise<{ readonly ok: true; readonly value: AclReport } | { readonly ok: false; readonly message: string }> {
  const result = await exec(
    "powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodeCommand(ACL_SCRIPT)],
    { GREENWRIGHT_ACL_PATH: path },
  );
  if (!result.ok) {
    return { ok: false, message: result.error };
  }
  if (result.value.exitCode !== 0) {
    return { ok: false, message: `cannot read the permissions of ${path}: ${firstLine(result.value.stderr)}` };
  }
  const report = parseAclReport(result.value.stdout.trim());
  return report === undefined ? { ok: false, message: `Windows gave an unexpected answer about the permissions of ${path}` } : { ok: true, value: report };
}

/** Whether `path` is private to the current user (see judgeAcl). Never throws. */
export async function checkWindowsPrivate(path: string, kind: "file" | "directory", exec: Exec = execFileProcess): Promise<PrivacyResult> {
  const acl = await readAcl(path, exec);
  return acl.ok ? judgeAcl(acl.value, path, kind) : { ok: false, message: acl.message };
}

/**
 * Makes `path` private to the current user: inherited entries are removed and
 * the user is granted full control (a directory passes that on to what is
 * created in it), then the result is checked. Meant for files and directories
 * Greenwright has just created, which have only inherited entries. Never throws.
 */
export async function restrictToUser(path: string, kind: "file" | "directory", exec: Exec = execFileProcess): Promise<PrivacyResult> {
  const acl = await readAcl(path, exec);
  if (!acl.ok) {
    return { ok: false, message: acl.message };
  }
  const rights = kind === "directory" ? "(OI)(CI)F" : "F";
  const result = await exec("icacls", [path, "/inheritance:r", "/grant:r", `*${acl.value.user}:${rights}`], {});
  if (!result.ok) {
    return { ok: false, message: result.error };
  }
  if (result.value.exitCode !== 0) {
    return { ok: false, message: `cannot make ${path} private: ${firstLine(result.value.stdout || result.value.stderr)}` };
  }
  return checkWindowsPrivate(path, kind, exec);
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
