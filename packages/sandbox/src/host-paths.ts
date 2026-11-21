// Host paths as the container runtime sees them (ADR-0015). On Linux the
// runtime shares the host's file system. On macOS, Podman's machine and
// Docker Desktop share /Users and the temporary folders at the same paths.
// On Windows, Podman's machine (a WSL 2 distribution) sees drive C: under
// /mnt/c, so C:\Users\me\x becomes /mnt/c/Users/me/x. The translated path is
// checked again with the same rule as every mount (isMountSource).
import { isMountSource } from "./container-args.js";

/** A path the runtime can mount, or why there is none. */
export type RuntimePathOutcome = { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string };

/**
 * The path under which the runtime sees `hostPath`.
 *
 * Stub: translates nothing.
 */
export function runtimePath(hostPath: string, _platform: NodeJS.Platform): RuntimePathOutcome {
  return { ok: true, value: hostPath };
}

/**
 * The host path for a path the runtime sees.
 *
 * Stub: translates nothing.
 */
export function hostPathFrom(path: string, _platform: NodeJS.Platform): string {
  return path;
}