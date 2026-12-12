// Why a model request failed, in words a person can act on. The sandbox
// prints the status and body it got from the model proxy; this turns them
// into the run's failure reason, which watch prints and the status comment
// shows. Only Greenwright's own words are repeated: the model proxy's
// refusal reasons, which it writes itself, and a provider's error type, a
// fixed name such as "overloaded_error"; never a provider's message.

/** One line of plain printable text, short enough for a status comment. */
const PRINTABLE = /^[\x20-\x7E]{1,300}$/;
/** A provider error type: lower-case words joined by "_". */
const ERROR_TYPE = /^[a-z][a-z_]{0,39}$/;

/** The reason for a model request that did not answer HTTP 200, from the status and body the sandbox printed. */
export function describeModelFailure(status: number, body: unknown): string {
  const error = isRecord(body) && body.type === "error" && isRecord(body.error) ? body.error : undefined;
  if (error?.type === "greenwright_proxy") {
    // During a run, the proxy refuses the run's own token only once it has
    // expired: the run's time limit is over.
    if (status === 401) {
      return "the model proxy no longer accepts this run's token: the run took longer than its time limit (limits.max_runtime_minutes)";
    }
    if (typeof error.message === "string" && PRINTABLE.test(error.message)) {
      return `the model proxy refused the request: ${error.message}`;
    }
  } else if (typeof error?.type === "string" && ERROR_TYPE.test(error.type)) {
    // The proxy passes the provider's answer on only after its retries (ADR-0020).
    return `the model provider answered HTTP ${status} (${error.type}), also after the model proxy's retries`;
  }
  return `the model proxy answered HTTP ${status}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
