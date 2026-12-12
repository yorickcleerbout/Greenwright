// Why a model request failed, in words a person can act on.

/** The reason for a model request that did not answer HTTP 200, from the status and body the sandbox printed. */
export function describeModelFailure(status: number, body: unknown): string {
  return `the model proxy answered HTTP ${status}`;
}
