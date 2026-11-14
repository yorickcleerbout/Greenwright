// The `greenwright` command: reads the command line and runs the right command.
import { parseInitArgs } from "./args.js";
import { runInit, type InitDeps } from "./init.js";
import { runCheck } from "./check.js";

const USAGE = [
  "Usage:",
  "  greenwright init --user <your-github-login>   create your own Greenwright App",
  "  greenwright init --org <organization>         create it for an organization",
  "  greenwright check                             check this machine's setup with GitHub",
].join("\n");

/**
 * Runs the command line `args` and returns the process exit code:
 * 0 for success, 1 when a command failed, 2 when the command line was wrong.
 */
export async function runCli(args: readonly string[], deps: InitDeps): Promise<number> {
  const [command, ...rest] = args;

  if (command === "init") {
    const options = parseInitArgs(rest);
    if (!options.ok) {
      deps.print(`✗ ${options.error}`);
      deps.print(USAGE);
      return 2;
    }
    return runInit(options.value, deps);
  }

  if (command === "check" && rest.length === 0) {
    return runCheck(deps);
  }

  deps.print(USAGE);
  return command === undefined || command === "help" || command === "--help" ? 0 : 2;
}