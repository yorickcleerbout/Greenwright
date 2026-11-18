// What the egress proxy lets through (ADR-0003): HTTPS to a short list of
// package registries, named exactly, and nothing else. Pure code, so every
// rule can be tested without a network.

/** The registries the install sandbox may reach unless the host config says otherwise. */
export const DEFAULT_REGISTRIES: readonly string[] = [
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "repo.maven.apache.org",
  "proxy.golang.org",
  "api.nuget.org",
];

/** Where a CONNECT request wants to go. */
export interface Destination {
  readonly host: string;
  readonly port: number;
}

/**
 * Reads the target of a CONNECT request ("host:port").
 *
 * Stub: reads nothing.
 */
export function parseConnectTarget(_target: string): Destination | undefined {
  return undefined;
}

/**
 * Whether the proxy may open a tunnel to `destination`.
 *
 * Stub: nothing is allowed.
 */
export function isAllowedDestination(_destination: Destination, _allowlist: readonly string[]): boolean {
  return false;
}