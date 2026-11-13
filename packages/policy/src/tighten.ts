import type { Tightened } from "./types.js";

/**
 * Applies a requested maximum (a budget, a limit) on top of the current one.
 * A layer may lower a maximum, never raise it.
 *
 * Stub: keeps the current value and ignores every request. Never changing
 * anything is the safest possible default for a security limit.
 */
export function tightenMaximum(current: number, requested: number): Tightened<number> {
  // "Not lower-or-equal" instead of "higher" on purpose: every comparison with
  // NaN is false, so this form also refuses NaN. "requested > current" would
  // let NaN through, and a NaN budget never runs out ("used > NaN" is false).
  if (!(requested <= current)) {
    return { value: current, ignored: requested };
  }
  return { value: requested };
}

/**
 * Applies a requested gate (an approval or check that can be on or off) on
 * top of the current one. A layer may switch a gate on, never off.
 *
 * Stub: keeps the current value and ignores every request.
 */
export function tightenGate(current: boolean, requested: boolean): Tightened<boolean> {
  if (current && !requested) {
    return { value: true, ignored: false };
  }
  return { value: current || requested };
}


/**
 * Applies a requested allowlist (providers, models, domains) on top of the
 * current one. A layer may remove entries, never add them.
 *
 * Stub: keeps the current value and ignores every request.
 */
export function tightenAllowlist(
  current: readonly string[],
  requested: readonly string[],
): Tightened<readonly string[]> {
  const value = requested.filter((entry) => current.includes(entry));
  const ignored = requested.filter((entry) => !current.includes(entry));
  return ignored.length > 0 ? { value, ignored } : { value };
}

/**
 * Applies a requested protected list (paths agents may not touch, packages
 * that may not be installed) on top of the current one. A layer may add
 * entries, never remove them.
 *
 * Stub: keeps the current value and ignores every request.
 */
export function tightenProtectedList(
  current: readonly string[],
  requested: readonly string[],
): Tightened<readonly string[]> {
  // A Set keeps the first occurrence of each entry, in insertion order:
  // all current entries first, then the new ones, without duplicates.
  return { value: [...new Set([...current, ...requested])] };
}

/**
 * Applies a requested level on top of the current one, for settings whose
 * values go from loosest to strictest (e.g. tdd.enforce: off < advisory < strict).
 * A layer may move to a stricter level, never to a looser one.
 *
 * Stub: keeps the current value and ignores every request.
 */
export function tightenLevel<Level extends string>(
  levels: readonly Level[],
  current: NoInfer<Level>,
  requested: NoInfer<Level>,
): Tightened<Level> {
  // indexOf returns -1 for a value that is not in the list, so an unknown
  // requested level always counts as looser than the current one.
  if (levels.indexOf(requested) < levels.indexOf(current)) {
    return { value: current, ignored: requested };
  }
  return { value: requested };
}