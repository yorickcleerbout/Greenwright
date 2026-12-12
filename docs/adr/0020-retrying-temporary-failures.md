# 0020. Retrying temporary failures of the model provider and GitHub

- Status: Accepted
- Date: 2026-12-12

## Context

Real runs failed on moments, not on mistakes: the provider overloaded (Anthropic's 529) or rate-limited (429) for a few seconds, GitHub answering a 502, a connection reset. Each ended a run that had already spent its tokens, and some ended it halfway through a build. The agent loop also gave up waiting for an answer after four minutes, which a builder turn writing whole files with 32,000 tokens of output can take, so a slow answer looked like an unreachable proxy.

A retry is only safe when sending the request again cannot do anything twice, and only worth it when the failure is likely to pass.

## Decision

- **The model proxy retries the provider**, because it is the one place that talks to it, knows the provider's status apart from its own refusals, and holds the run's one request in flight. Retried: 408, 429, 500, 502, 503, 504, 529 and no connection; Anthropic's `x-should-retry` wins over the status. Never retried: any other refusal, which says the request is wrong. Four retries at most, 2 s doubling with jitter or the provider's `retry-after` (up to a minute), and none starting more than two minutes after the first attempt. Only an answer is counted against the budget.
- **Every wait outside the proxy is longer than the proxy can take** (twelve minutes): 15 minutes in the agent loop and the intake program, more for each sandbox. A test holds that order.
- **GitHub calls are retried by a wrapper around fetch**, given to every command, for `api.github.com` only. A rate-limit refusal is retried for any method, since GitHub did not start the request. A 5xx, a network failure or a timeout is retried for GET, HEAD, PUT and DELETE only. A failed POST or PATCH is never repeated, because GitHub may have done it already (a comment posted, a branch moved); the orchestrator's idempotent writes (ADR-0007) handle what comes next. Four retries, 1 s doubling with jitter, each with its own time limit, and a printed line per retry.
- **Sandboxes do not retry the proxy.** The proxy is local and either runs or does not; retrying in two layers would multiply the waits.

## Consequences

- Positive: a busy provider or a GitHub hiccup costs seconds instead of a failed run.
- Positive: a failure that is not temporary fails as fast as before, with the same message.
- Negative: an attempt the provider did process before the connection broke may be paid for without being counted; this is rare, and bounded by the provider's own limit on the API key.
- Negative: a run can now wait longer before it fails: up to twelve minutes for one model answer, about half a minute for a GitHub call.

## Alternatives considered

- **Retry in the agent loop inside the sandbox:** it cannot tell the proxy's refusals from the provider's, and every agent program would need its own copy.
- **Retry every GitHub request, writes included:** a repeated POST can post a second comment or a second pull request; the markers would find duplicates later, but not prevent them.
- **A retry library:** a few lines of policy do not justify a dependency, and the proxy runs on Node.js built-ins only.
