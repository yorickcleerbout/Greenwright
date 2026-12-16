// Host paths as the container runtime sees them (ADR-0015). On Linux the
// runtime shares the host's file system. On macOS, Podman's machine and
// Docker Desktop share /Users and the temporary folders at the same paths.
// On Windows, Podman's machine (a WSL 2 distribution) sees drive C: under
// /mnt/c, so C:\Users\me\x becomes /mnt/c/Users/me/x. The translated path is
// checked again with the same rule as every mount (isMountSource).
import { isMountSource } from "./container-args.js";
import type { Runtime } from "./runtime.js";

/** A path the runtime can mount, or why there is none. */
export type RuntimePathOutcome = { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string };

/** A Windows path on a drive: the letter, then the rest after "X:\". */
const DRIVE_PATH = /^([A-Za-z]):[\\/](.*)$/;

/**
 * The path under which the runtime sees `hostPath`, checked with the rule for
 * every mount. Never throws.
 */
export function runtimePath(hostPath: string, platform: NodeJS.Platform): RuntimePathOutcome {
  let translated = hostPath;
  if (platform === "win32") {
    const drive = DRIVE_PATH.exec(hostPath);
    if (drive === null) {
      // Network shares (\\server\share) and relative paths are not on a drive
      // the virtual machine can see.
      return { ok: false, error: `${hostPath} is not on a drive the container runtime can see; use a folder on a local drive` };
    }
    const segments = (drive[2] ?? "").split(/[\\/]/).filter((segment, index, all) => segment !== "" || index < all.length - 1);
    if (segments.some((segment) => segment === "")) {
      return { ok: false, error: `${hostPath} has an empty folder name` };
    }
    translated = ["/mnt", (drive[1] ?? "").toLowerCase(), ...segments].join("/");
  }
  return isMountSource(translated)
    ? { ok: true, value: translated }
    : { ok: false, error: `${hostPath} cannot be shared with a container: it needs an absolute path without commas, "=", double quotes or "." segments` };
}

/** The host path for a path the runtime sees: the opposite of runtimePath. */
export function hostPathFrom(path: string, platform: NodeJS.Platform): string {
  const mounted = /^\/mnt\/([a-z])(?:\/(.*))?$/.exec(path);
  if (platform !== "win32" || mounted === null) {
    return path;
  }
  return `${(mounted[1] ?? "").toUpperCase()}:\\${(mounted[2] ?? "").split("/").join("\\")}`;
}

/** The path under which `runtime` sees `hostPath` (see runtimePath); a runtime without a platform is on Linux. */
export function sharedPath(runtime: Runtime, hostPath: string): RuntimePathOutcome {
  return runtimePath(hostPath, runtime.platform ?? "linux");
}
