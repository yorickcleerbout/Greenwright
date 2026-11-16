// The name a process uses when it holds leases (Step 12): "<host>:<pid>:<random>".
// The host and process id tell a person which machine and process holds an
// issue; the random part keeps two processes with a reused pid apart.

/**
 * A lease holder name built from the host name, process id and a random part.
 *
 * Stub: an empty name, which the store refuses.
 */
export function leaseHolderName(_host: string, _pid: number, _random: string): string {
  return "";
}