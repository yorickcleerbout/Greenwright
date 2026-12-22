// `greenwright dashboard`: prints the address that opens the dashboard
// (ADR-0024). The address holds the token, so first the program on the port
// has to show that it knows the token already: while Greenwright does not
// run, another user's program could listen there and collect it. The address
// is printed, never opened from here: a browser started with it would show
// the token to every user of the machine, in the list of processes.
import { DEFAULT_HOST_CONFIG_PATH, dashboardSettings, readDashboardToken, readHostConfig } from "@greenwright/config";
import { DASHBOARD_ADDRESS, probeDashboard } from "@greenwright/dashboard";

/** What `greenwright dashboard` needs from the outside world. */
export interface DashboardDeps {
  /** The directory "~" stands for. */
  readonly home: string;
  readonly print: (line: string) => void;
  /** Who answers on the dashboard's port; the real check unless given. */
  readonly probe?: typeof probeDashboard;
}

/** Runs `greenwright dashboard`; returns the exit code. */
export async function runDashboard(deps: DashboardDeps): Promise<number> {
  const { print } = deps;
  const config = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
  if (!config.ok) {
    for (const error of config.errors) {
      print(`✗ Host config${error.path === "" ? "" : ` (${error.path})`}: ${error.message}`);
    }
    return 1;
  }
  const { enabled, port } = dashboardSettings(config.value);
  if (!enabled) {
    print(`✗ The dashboard is turned off (dashboard.enabled in ${DEFAULT_HOST_CONFIG_PATH})`);
    return 1;
  }
  const token = await readDashboardToken({ home: deps.home });
  if (!token.ok) {
    for (const error of token.errors) {
      print(`✗ ${error.message}`);
    }
    return 1;
  }
  if (token.value === undefined) {
    print("✗ The dashboard has no token yet: greenwright start makes it when it first serves the dashboard");
    return 1;
  }

  switch (await (deps.probe ?? probeDashboard)(port, token.value)) {
    case "ours":
      print("Open this in a browser on this machine. It holds the dashboard's token, so keep it to yourself:");
      // After #: a browser never sends that part to a server.
      print(`http://${DASHBOARD_ADDRESS}:${port}/#${token.value}`);
      return 0;
    case "free":
      print(`✗ Nothing answers on port ${port}: greenwright start serves the dashboard while it runs`);
      print("  (run greenwright start, or greenwright service install to keep it running)");
      return 1;
    case "other":
      print(
        `✗ Port ${port} is answered by something that does not know the dashboard's token: another program, or a start that runs since before the token was replaced`,
      );
      print(`  (restart greenwright start; if it says the port is in use, set another dashboard.port in ${DEFAULT_HOST_CONFIG_PATH})`);
      return 1;
  }
}
