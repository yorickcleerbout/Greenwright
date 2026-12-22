// Which signals stop a command gently: watch and start stop the agents at
// work, leave their runs where they are, release their leases, stop the
// proxies and say goodbye. Every other
// command is short, and keeps Node's default of stopping at once.

/**
 * The signals `command` handles itself: for watch and start, Ctrl+C (SIGINT), a
 * service manager's stop (SIGTERM, from systemd and launchd) and a closed
 * terminal or console window (SIGHUP). None for any other command.
 */
export function stopSignals(command: string | undefined): readonly NodeJS.Signals[] {
  return command === "watch" || command === "start" ? ["SIGINT", "SIGTERM", "SIGHUP"] : [];
}

/** Said at once on Ctrl+C: stopping takes a few seconds, for the containers. */
export const STOPPING = "Stopping: the agents at work, then the proxies. Their runs go on at the next start. (Ctrl+C again stops without cleaning up)";
