// Which signals stop a command gently: watch finishes the poll it is in,
// releases its leases, stops the proxies and says goodbye. Every other
// command is short, and keeps Node's default of stopping at once.

/**
 * The signals `command` handles itself: for watch, Ctrl+C (SIGINT), a
 * service manager's stop (SIGTERM, from systemd and launchd) and a closed
 * terminal or console window (SIGHUP). None for any other command.
 */
export function stopSignals(command: string | undefined): readonly NodeJS.Signals[] {
  return command === "watch" ? ["SIGINT", "SIGTERM", "SIGHUP"] : [];
}
