// The result of an operation that can fail for reasons a person can fix.

/** Never thrown: functions in this package return one of these two shapes. */
export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };
