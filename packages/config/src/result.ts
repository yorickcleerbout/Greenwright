// The result of reading a configuration file: the validated value, or every problem found.

/** One problem in a configuration file, and where it is. */
export interface ConfigError {
  /** Dotted path to the offending key, e.g. "budgets.max_cost_usd_per_issue"; "" for the file as a whole. */
  readonly path: string;
  /** What is wrong, in words a maintainer can act on. */
  readonly message: string;
}

/** Reading a config file never throws: it returns one of these two shapes. */
export type ConfigResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly ConfigError[] };