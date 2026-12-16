// Public entry point of @greenwright/platform: what differs between Linux, macOS and Windows (ADR-0015).
export { ADMINISTRATORS_SID, SYSTEM_SID, judgeAcl, parseAclReport } from "./acl.js";
export type { AclReport, PrivacyResult } from "./acl.js";
export { ACL_SCRIPT, checkWindowsPrivate, encodeCommand, execFileProcess, readAcl, restrictToUser } from "./windows.js";
export type { Exec, ExecOutcome } from "./windows.js";
export { makePrivate } from "./private-files.js";
export type { PlatformOptions } from "./private-files.js";
export { readRegularFile } from "./regular-file.js";
export type { RegularFileRead } from "./regular-file.js";
