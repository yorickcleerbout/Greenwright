// Stub (ADR-0011): the declaration the tests need, nothing behind it yet.
import type { Manifest } from "./manifest.js";

export function findSecrets(_manifest: Manifest): readonly string[] {
  return [];
}