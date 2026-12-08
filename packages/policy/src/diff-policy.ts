// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { Manifest } from "./manifest.js";

export const DEFAULT_PROTECTED_PATHS: readonly string[] = [];

export interface DiffPolicy {
  readonly issue: number;
  readonly protectedPaths: readonly string[];
}

export function checkManifest(_manifest: Manifest, _policy: DiffPolicy): readonly string[] {
  return [];
}