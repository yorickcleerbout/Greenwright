// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.

export const MAX_FILES_PER_MANIFEST = 100;
export const MAX_FILE_LENGTH = 1_000_000;

export type FileMode = "100644" | "100755";

export type ManifestFile =
  | { readonly path: string; readonly mode: FileMode; readonly content: string }
  | { readonly path: string; readonly deleted: true };

export interface Manifest {
  readonly message: string;
  readonly files: readonly ManifestFile[];
}

export function parseManifest(_value: unknown): { readonly ok: true; readonly value: Manifest } | { readonly ok: false; readonly error: string } {
  return { ok: false, error: "" };
}