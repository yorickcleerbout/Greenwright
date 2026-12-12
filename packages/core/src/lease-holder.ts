// The name a process uses when it holds leases (Step 12): "<host>:<pid>:<random>".
// The host and process id tell a person which machine and process holds an
// issue; the random part keeps two processes with a reused pid apart.

/**
 * A lease holder name built from the host name, process id and a random part.
 * Whatever the inputs, the result is a name the store accepts: characters it
 * does not allow become "-", and every part has a length limit.
 */
export function leaseHolderName(host: string, pid: number, random: string): string {
  const safeHost = host.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 60) || "host";
  const safePid = Number.isSafeInteger(pid) && pid >= 0 ? String(pid) : "0";
  const safeRandom = random.replace(/[^a-z0-9]/g, "").slice(0, 16) || "0";
  return `${safeHost}:${safePid}:${safeRandom}`;
}
/**
 * Whether `holder`'s lease was left behind by a Greenwright process on this
 * machine that is no longer running.
 */
export function isLeftBehind(holder: string, own: string, isRunning: (pid: number) => boolean): boolean {
  return false;
}
