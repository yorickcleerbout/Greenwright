// `greenwright service install | uninstall | status` (ADR-0023): sets up the
// system's service manager to run `greenwright start` as the current user,
// with the Node.js and the installed Greenwright that run this command.
import { constants } from "node:fs";
import { access, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { RunProcess } from "@greenwright/sandbox";
import { serviceDefinition, TASK, type ServiceStep } from "./service-files.js";

/** What the service commands need from the outside world. */
export interface ServiceDeps {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly print: (line: string) => void;
  /** The Node.js running this, as an absolute path (process.execPath). */
  readonly node: string;
  /** The script running this, as Node was given it (process.argv[1]). */
  readonly script: string | undefined;
  /** The account running this: its name (DOMAIN\name on Windows) and, elsewhere, its id. */
  readonly user: { readonly name: string; readonly uid: number };
  /** Whether this runs as root. */
  readonly isRoot: boolean;
  /** A program's absolute path, found on the PATH, or undefined. */
  readonly findProgram: (name: string) => Promise<string | undefined>;
  readonly run: RunProcess;
}

/** What to do: install (or write anew), uninstall, or say whether it runs. */
export interface ServiceCommand {
  readonly action: "install" | "uninstall" | "status";
  /** Show what would be written and run, and do nothing. */
  readonly dryRun: boolean;
  /** What start is given besides --log: its label and interval, if not the defaults. */
  readonly startArgs: readonly string[];
}

/** How long one step may take: service managers answer in seconds. */
const STEP_TIMEOUT_MS = 60_000;

/** Runs `greenwright service <action>`; returns the exit code. */
export async function runService(deps: ServiceDeps, command: ServiceCommand): Promise<number> {
  const { print } = deps;
  if (deps.isRoot && deps.platform !== "win32") {
    print(`✗ Run greenwright service ${command.action} as yourself, not as root: the service runs as the account that installs it`);
    return 1;
  }
  // The installed package's entry point, with npm's links resolved: a
  // service must not run a development checkout, nor a link that moves.
  const script = deps.script === undefined ? undefined : await realpath(deps.script).catch(() => undefined);
  if (script === undefined || basename(script) !== "greenwright.mjs" || basename(dirname(script)) !== "bin") {
    print(
      `✗ greenwright service ${command.action} sets up the installed Greenwright: install it with npm install -g greenwright, then run greenwright service ${command.action} from it`,
    );
    return 1;
  }
  const podman = await deps.findProgram("podman");
  const log = join(deps.home, ".greenwright", "logs", "greenwright.log");
  const definition = serviceDefinition({
    platform: deps.platform,
    home: deps.home,
    node: deps.node,
    script,
    podman,
    log,
    startArgs: command.startArgs,
    user: deps.user.name,
    uid: deps.user.uid,
  });
  if (!definition.ok) {
    print(`✗ ${definition.error}`);
    return 1;
  }
  const service = definition.value;
  const name = deps.platform === "win32" ? `${TASK} (scheduled task)` : deps.platform === "darwin" ? "dev.greenwright.start" : "greenwright.service";

  if (command.action === "status") {
    const answer = await deps.run(service.status.command, service.status.args, { timeoutMs: STEP_TIMEOUT_MS, ...envOf(service.status) });
    if (!answer.ok) {
      print(`✗ ${answer.error}`);
      return 1;
    }
    const status = describeStatus(deps.platform, answer.value.exitCode, answer.value.stdout);
    // When the manager could not tell, what it said instead: no session to ask, say.
    const why = status === "unknown" ? firstLine(answer.value.stderr) : "";
    print(`${name}: ${status}${why === "" ? "" : ` (${why})`}`);
    print(`Its log: ${log}`);
    return 0;
  }

  if (command.dryRun) {
    const steps = command.action === "install" ? service.install : [...service.uninstall, ...service.afterUninstall];
    if (service.file !== undefined) {
      if (command.action === "install") {
        print(`Would write ${service.file.path}:`);
        for (const line of service.file.content.trimEnd().split("\n")) print(`  ${line}`);
      } else {
        print(`Would remove ${service.file.path}`);
      }
    }
    for (const step of steps) {
      print(`Would run: ${describeStep(step)}`);
    }
    return 0;
  }

  if (command.action === "install") {
    if (podman === undefined) {
      print("! Podman is not on your PATH: the service will not find it either");
    }
    if (service.file !== undefined) {
      await mkdir(dirname(service.file.path), { recursive: true });
      await writeFile(service.file.path, service.file.content);
      print(`✓ Wrote ${service.file.path}`);
    }
    if (!(await runSteps(deps, service.install))) {
      return 1;
    }
    print("✓ The service runs greenwright start for every repository in ~/.greenwright/config.yml");
    print(`  Its log: ${log}`);
    for (const note of service.notes) print(`  ${note}`);
    return 0;
  }

  if (!(await runSteps(deps, service.uninstall))) {
    return 1;
  }
  if (service.file !== undefined) {
    await rm(service.file.path, { force: true });
    print(`✓ Removed ${service.file.path}`);
  }
  if (!(await runSteps(deps, service.afterUninstall))) {
    return 1;
  }
  print("✓ The service is stopped and removed");
  return 0;
}

/** Runs the steps in order; false after printing the first that failed (but for one whose failure is expected). */
async function runSteps(deps: ServiceDeps, steps: readonly ServiceStep[]): Promise<boolean> {
  for (const step of steps) {
    const answer = await deps.run(step.command, step.args, { timeoutMs: STEP_TIMEOUT_MS, ...envOf(step) });
    if (step.mayFail === true) {
      continue;
    }
    const failed = !answer.ok
      ? answer.error
      : answer.value.exitCode !== 0
        ? firstLine(answer.value.stderr || answer.value.stdout) || `exit code ${String(answer.value.exitCode)}`
        : undefined;
    if (failed !== undefined) {
      deps.print(`✗ ${step.command === "powershell.exe" ? "Registering the scheduled task" : describeStep(step)} failed: ${failed}`);
      return false;
    }
  }
  return true;
}

/** A step's environment, for the program runner. */
const envOf = (step: ServiceStep) => (step.env === undefined ? {} : { env: step.env });

/** A step as a person would type it; a PowerShell script is named, not shown. */
function describeStep(step: ServiceStep): string {
  return step.command === "powershell.exe" ? "powershell.exe with Task Scheduler's interface" : [step.command, ...step.args].join(" ");
}

/** The first line of a program's output. */
const firstLine = (text: string) => text.trim().split(/\r?\n/)[0] ?? "";

/** What the service manager's answer says about the service. */
function describeStatus(platform: NodeJS.Platform, exitCode: number | null, stdout: string): string {
  if (platform === "darwin") {
    if (exitCode !== 0) return "not loaded";
    return /^\s*state = (.+)$/m.exec(stdout)?.[1]?.trim() ?? "loaded";
  }
  // systemctl is-active prints the state, with a non-zero exit code when it is not active.
  return firstLine(stdout) || "unknown";
}

/** The absolute path of the program `name` on `env`'s PATH (with PATHEXT's endings on Windows), or undefined. Never throws. */
export async function findOnPath(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Promise<string | undefined> {
  const folders = (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : ":").filter((folder) => isAbsolute(folder));
  const endings = platform === "win32" ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((ending) => ending !== "") : [""];
  for (const folder of folders) {
    for (const ending of endings) {
      const candidate = join(folder, `${name}${ending.toLowerCase()}`);
      try {
        // Executable where that means something; on Windows, there is.
        await access(candidate, platform === "win32" ? constants.F_OK : constants.X_OK);
        return candidate;
      } catch {
        // Not here: the next folder.
      }
    }
  }
  return undefined;
}
