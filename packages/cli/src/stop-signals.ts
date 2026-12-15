// Which signals stop a command gently: watch finishes the poll it is in,
// releases its leases, stops the proxies and says goodbye. Every other
// command is short, and keeps Node's default of stopping at once.

/**
 * The signals `command` handles itself.
 *
 * Stub: none.
 */
export function stopSignals(command: string | undefined): readonly NodeJS.Signals[] {
  void command;
  return [];
}
