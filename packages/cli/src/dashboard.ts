// `greenwright dashboard`: prints the address that opens the dashboard.
import type { probeDashboard } from "@greenwright/dashboard";

/** What `greenwright dashboard` needs from the outside world. */
export interface DashboardDeps {
  /** The directory "~" stands for. */
  readonly home: string;
  readonly print: (line: string) => void;
  /** Who answers on the dashboard's port; the real check unless given. */
  readonly probe?: typeof probeDashboard;
}

/** Runs `greenwright dashboard`; returns the exit code. */
export async function runDashboard(_deps: DashboardDeps): Promise<number> {
  return 1;
}
