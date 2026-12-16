// The result type shared by every tighten* function in this package.

/**
 * The outcome of applying one configuration layer's requested value on top
 * of the value that applies so far (from the host, or an earlier layer).
 */
export interface Tightened<T> {
  /** The value that applies after this layer. Never looser than before. */
  readonly value: T;
  /**
   * The part of the request that would have loosened the limit. It is not
   * applied, but reported (in the status comment) so nobody is surprised.
   * Absent when the whole request was applied.
   */
  readonly ignored?: T;
}
