// What `greenwright service install` writes and runs on each system
// (ADR-0023): a systemd user unit, a launch agent, or a scheduled task, that
// runs `greenwright start` as the current user. Pure text, so every
// system's service is tested on every system.
import { posix, win32 } from "node:path";

/** What the service is made of on this machine. */
export interface ServiceInputs {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  /** The Node.js that runs Greenwright now, as an absolute path. */
  readonly node: string;
  /** The installed bin/greenwright.mjs, as an absolute path with no links in it. */
  readonly script: string;
  /** Podman, as an absolute path, if it is on the PATH. */
  readonly podman: string | undefined;
  /** The log, as an absolute path. */
  readonly log: string;
  /** What start is given besides --log: its label and interval, if not the defaults. */
  readonly startArgs: readonly string[];
  /** The account it runs as: its name (DOMAIN\name on Windows) and, elsewhere, its id. */
  readonly user: string;
  readonly uid: number;
}

/** A program to run, with its arguments, never through a shell. */
export interface ServiceStep {
  readonly command: string;
  readonly args: readonly string[];
  /** Extra environment variables: how data reaches a script, never in its text. */
  readonly env?: Readonly<Record<string, string>>;
  /** Whether a failure is expected and harmless (unloading what may not be loaded). */
  readonly mayFail?: boolean;
}

/** The service: its file, if it has one, and the steps to install, uninstall and ask for its status. */
export interface ServiceDefinition {
  readonly file: { readonly path: string; readonly content: string } | undefined;
  readonly install: readonly ServiceStep[];
  readonly uninstall: readonly ServiceStep[];
  /** Run after the file is removed. */
  readonly afterUninstall: readonly ServiceStep[];
  readonly status: ServiceStep;
  /** What the person should know, or do once, after installing. */
  readonly notes: readonly string[];
}

/** The systemd unit, launch agent and scheduled task are all named after start. */
const UNIT = "greenwright.service";
const AGENT = "dev.greenwright.start";
export const TASK = "Greenwright";

/** Where the host config is, as the person knows it. */
const CONFIG = "~/.greenwright/config.yml";

/** The service for `inputs`, or why there cannot be one. Never throws. */
export function serviceDefinition(
  inputs: ServiceInputs,
): { readonly ok: true; readonly value: ServiceDefinition } | { readonly ok: false; readonly error: string } {
  // A line break would end the line it is on in every one of these files.
  const values = [inputs.home, inputs.node, inputs.script, inputs.podman ?? "", inputs.log, inputs.user, ...inputs.startArgs];
  if (values.some((value) => /[\u0000-\u001f\u007f]/.test(value))) {
    return { ok: false, error: "a path for the service has a line break or another control character in it" };
  }
  const command = [inputs.node, inputs.script, "start", ...inputs.startArgs, "--log", inputs.log];
  switch (inputs.platform) {
    case "win32":
      return { ok: true, value: scheduledTask(inputs, command) };
    case "darwin":
      return { ok: true, value: launchAgent(inputs, command) };
    default:
      return { ok: true, value: systemdUnit(inputs, command) };
  }
}

/** The folders a service needs on its PATH: node's, Podman's, then the system's, each once. */
function searchPath(inputs: ServiceInputs, system: readonly string[]): string {
  const folders = [posix.dirname(inputs.node), ...(inputs.podman === undefined ? [] : [posix.dirname(inputs.podman)]), ...system];
  return [...new Set(folders)].join(":");
}

/** A systemd user unit: started with the user's session or, with lingering, at boot. */
function systemdUnit(inputs: ServiceInputs, command: readonly string[]): ServiceDefinition {
  // systemd's own quoting: a word in double quotes, with \ and " escaped,
  // and its specifiers (%) and variables ($) doubled so they stay literal.
  const quote = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;
  const path = searchPath(inputs, ["/usr/local/bin", "/usr/bin", "/bin"]);
  const content = [
    `# Written by greenwright service install: greenwright start, for every repository in ${CONFIG}.`,
    "# Run greenwright service install again to write it anew, greenwright service uninstall to remove it.",
    "[Unit]",
    `Description=Greenwright, for every repository in ${CONFIG}`,
    "Wants=network-online.target",
    "After=network-online.target",
    "",
    "[Service]",
    `ExecStart=${command.map(quote).join(" ")}`,
    `Environment=${quote(`PATH=${path}`)}`,
    // After a crash, a minute's wait; on stop, time to finish the poll it is in.
    "Restart=on-failure",
    "RestartSec=60",
    "TimeoutStopSec=120",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
  const systemctl = (...args: string[]): ServiceStep => ({ command: "systemctl", args: ["--user", ...args] });
  return {
    file: { path: posix.join(inputs.home, ".config", "systemd", "user", UNIT), content },
    install: [systemctl("daemon-reload"), systemctl("enable", "--now", UNIT), systemctl("restart", UNIT)],
    uninstall: [systemctl("disable", "--now", UNIT)],
    afterUninstall: [systemctl("daemon-reload")],
    status: systemctl("is-active", UNIT),
    notes: [`To keep it running while you are logged out, and to start it at boot, run once: loginctl enable-linger ${inputs.user}`],
  };
}

/** XML's escapes, for the launch agent and the scheduled task. */
const xml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** A launch agent: started at login, and started again by launchd when it fails. */
function launchAgent(inputs: ServiceInputs, command: readonly string[]): ServiceDefinition {
  const plist = posix.join(inputs.home, "Library", "LaunchAgents", `${AGENT}.plist`);
  const stderr = posix.join(posix.dirname(inputs.log), "greenwright.stderr.log");
  const content = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    "<!-- Written by greenwright service install: greenwright start, for every repository in ~/.greenwright/config.yml. -->",
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${AGENT}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...command.map((part) => `    <string>${xml(part)}</string>`),
    "  </array>",
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    "    <key>PATH</key>",
    `    <string>${xml(searchPath(inputs, ["/usr/local/bin", "/usr/bin", "/bin"]))}</string>`,
    "  </dict>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <dict>",
    "    <key>SuccessfulExit</key>",
    "    <false/>",
    "  </dict>",
    "  <key>ThrottleInterval</key>",
    "  <integer>60</integer>",
    // What Node.js prints before the log is open, such as an error loading Greenwright.
    "  <key>StandardErrorPath</key>",
    `  <string>${xml(stderr)}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
  const domain = `gui/${inputs.uid}`;
  const bootout: ServiceStep = { command: "launchctl", args: ["bootout", `${domain}/${AGENT}`], mayFail: true };
  return {
    file: { path: plist, content },
    install: [bootout, { command: "launchctl", args: ["bootstrap", domain, plist] }],
    uninstall: [bootout],
    afterUninstall: [],
    status: { command: "launchctl", args: ["print", `${domain}/${AGENT}`] },
    notes: ["Podman's machine must run as well: start it at login in Podman Desktop (Settings, Resources, Autostart)."],
  };
}

/**
 * The PowerShell around Task Scheduler's own COM interface. .NET and COM
 * only, no cmdlet: started from PowerShell 7, Windows PowerShell cannot load
 * its own modules (ADR-0015). The task's definition comes in through
 * GREENWRIGHT_TASK_XML, never in the script's text. Refuses to run elevated:
 * the task would then run with administrator rights.
 */
const TASK_SCRIPT = (action: "install" | "uninstall" | "status") =>
  [
    "$ErrorActionPreference = 'Stop'",
    "try {",
    "  $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())",
    "  if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { [Console]::Error.WriteLine('run it as yourself, not as Administrator'); exit 3 }",
    '  $service = [Activator]::CreateInstance([Type]::GetTypeFromProgID("Schedule.Service"))',
    "  $service.Connect()",
    "  $folder = $service.GetFolder('\\')",
    ...(action === "install"
      ? [
          // 6: create or update; 3: run with the token of the logged-on user, who is the user in the definition.
          `  $task = $folder.RegisterTask('${TASK}', $env:GREENWRIGHT_TASK_XML, 6, $null, $null, 3)`,
          "  $running = $task.GetInstances(0)",
          "  if ($running.Count -gt 0) { $task.Stop(0) }",
          "  [void]$task.Run($null)",
          "  [Console]::Out.Write('registered and started')",
        ]
      : action === "uninstall"
        ? [
            `  try { $task = $folder.GetTask('${TASK}') } catch { [Console]::Out.Write('not registered'); exit 0 }`,
            "  $task.Stop(0)",
            `  $folder.DeleteTask('${TASK}', 0)`,
            "  [Console]::Out.Write('removed')",
          ]
        : [
            `  try { $task = $folder.GetTask('${TASK}') } catch { [Console]::Out.Write('not registered'); exit 0 }`,
            "  $states = @{ 0 = 'unknown'; 1 = 'disabled'; 2 = 'queued'; 3 = 'ready'; 4 = 'running' }",
            "  [Console]::Out.Write($states[[int]$task.State])",
          ]),
    "} catch {",
    "  [Console]::Error.WriteLine($_.Exception.Message)",
    "  exit 1",
    "}",
  ].join("\n");

/** How powershell.exe runs a script that no shell parses. */
const powershell = (action: "install" | "uninstall" | "status", env?: Record<string, string>): ServiceStep => ({
  command: "powershell.exe",
  args: [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-EncodedCommand",
    Buffer.from(TASK_SCRIPT(action), "utf16le").toString("base64"),
  ],
  ...(env === undefined ? {} : { env }),
});

/** A scheduled task: started at the user's logon, as the user, and started again when it fails. */
function scheduledTask(inputs: ServiceInputs, command: readonly string[]): ServiceDefinition {
  // Started through Windows PowerShell, so it runs without a window; each
  // part in PowerShell's single quotes, with any single quote in it doubled.
  const quoted = command.map((part) => `'${part.replace(/'/g, "''")}'`);
  const start = `-NoProfile -WindowStyle Hidden -Command & ${quoted.join(" ")}`;
  const actions = [
    // Podman's machine first; an error when it runs already is harmless.
    ...(inputs.podman === undefined ? [] : [`<Exec><Command>${xml(inputs.podman)}</Command><Arguments>machine start</Arguments></Exec>`]),
    `<Exec><Command>powershell.exe</Command><Arguments>${xml(start)}</Arguments></Exec>`,
  ];
  const definition = [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    `<RegistrationInfo><Description>${xml(`Greenwright, for every repository in ${CONFIG}. Written by greenwright service install.`)}</Description></RegistrationInfo>`,
    `<Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(inputs.user)}</UserId></LogonTrigger></Triggers>`,
    `<Principals><Principal id="Author"><UserId>${xml(inputs.user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>`,
    "<Settings>",
    "<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>",
    "<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
    "<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>",
    "<StartWhenAvailable>true</StartWhenAvailable>",
    "<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>",
    "<RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>",
    "<Enabled>true</Enabled>",
    "</Settings>",
    `<Actions Context="Author">${actions.join("")}</Actions>`,
    "</Task>",
  ].join("\n");
  return {
    file: undefined,
    install: [powershell("install", { GREENWRIGHT_TASK_XML: definition })],
    uninstall: [powershell("uninstall")],
    afterUninstall: [],
    status: powershell("status"),
    notes: [`It starts at every logon; the log is ${win32.normalize(inputs.log)}.`],
  };
}
