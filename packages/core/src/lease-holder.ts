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
 * machine that is no longer running: a watch that crashed, or was stopped
 * without the chance to give its issues back. Such a lease would otherwise
 * keep its issue for up to ten minutes after a restart. `own` is this
 * process's holder name; `isRunning` tells whether a process id is in use.
 *
 * Only this machine's leases are judged, since only its processes can be
 * seen. One with this process's own id but not its name is left behind too:
 * the system reused the id of a process that stopped.
 */
export function isLeftBehind(holder: string, own: string, isRunning: (pid: number) => boolean): boolean {
  if (holder === own) return false;
  const theirs = readHolder(holder);
  const ours = readHolder(own);
  if (theirs === undefined || ours === undefined || theirs.host !== ours.host) return false;
  return theirs.pid === ours.pid || !isRunning(theirs.pid);
}

/** The host and process id of a holder name made by leaseHolderName, or undefined. */
function readHolder(name: string): { readonly host: string; readonly pid: number } | undefined {
  const parts = name.split(":");
  if (parts.length !== 3 || !/^\d+$/.test(parts[1]!)) return undefined;
  return { host: parts[0]!, pid: Number(parts[1]) };
}
