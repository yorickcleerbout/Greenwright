import { describe, expect, it } from "vitest";
import { serviceDefinition, type ServiceInputs } from "../src/service-files.js";

const LINUX: ServiceInputs = {
  platform: "linux",
  home: "/home/yorick",
  node: "/home/yorick/.nvm/versions/node/v24.22.3/bin/node",
  script: "/home/yorick/.npm-global/lib/node_modules/greenwright/bin/greenwright.mjs",
  podman: "/usr/bin/podman",
  log: "/home/yorick/.greenwright/logs/greenwright.log",
  startArgs: [],
  user: "yorick",
  uid: 1000,
};

describe("serviceDefinition", () => {
  describe("on Linux: a systemd user unit", () => {
    it("runs greenwright start with absolute paths, a PATH with node's and Podman's folders, restarts after a failure and has time to stop", () => {
      const service = serviceDefinition(LINUX);
      expect(service.ok && service.value.file).toEqual({
        path: "/home/yorick/.config/systemd/user/greenwright.service",
        content: [
          "# Written by greenwright service install: greenwright start, for every repository in ~/.greenwright/config.yml.",
          "# Run greenwright service install again to write it anew, greenwright service uninstall to remove it.",
          "[Unit]",
          "Description=Greenwright, for every repository in ~/.greenwright/config.yml",
          "Wants=network-online.target",
          "After=network-online.target",
          "",
          "[Service]",
          'ExecStart="/home/yorick/.nvm/versions/node/v24.22.3/bin/node" "/home/yorick/.npm-global/lib/node_modules/greenwright/bin/greenwright.mjs" "start" "--log" "/home/yorick/.greenwright/logs/greenwright.log"',
          'Environment="PATH=/home/yorick/.nvm/versions/node/v24.22.3/bin:/usr/bin:/usr/local/bin:/bin"',
          "Restart=on-failure",
          "RestartSec=60",
          "TimeoutStopSec=120",
          "",
          "[Install]",
          "WantedBy=default.target",
          "",
        ].join("\n"),
      });
      expect(service.ok && service.value.install).toEqual([
        { command: "systemctl", args: ["--user", "daemon-reload"] },
        { command: "systemctl", args: ["--user", "enable", "--now", "greenwright.service"] },
        // A unit written anew while it runs: restarted, so it runs what was written.
        { command: "systemctl", args: ["--user", "restart", "greenwright.service"] },
      ]);
      expect(service.ok && service.value.uninstall).toEqual([{ command: "systemctl", args: ["--user", "disable", "--now", "greenwright.service"] }]);
      expect(service.ok && service.value.afterUninstall).toEqual([{ command: "systemctl", args: ["--user", "daemon-reload"] }]);
      expect(service.ok && service.value.status).toEqual({ command: "systemctl", args: ["--user", "is-active", "greenwright.service"] });
      expect(service.ok && service.value.notes).toEqual([
        "To keep it running while you are logged out, and to start it at boot, run once: loginctl enable-linger yorick",
      ]);
    });

    it("passes start's label and interval on, and escapes what systemd would read: spaces, quotes, %, $ and backslashes", () => {
      const service = serviceDefinition({
        ...LINUX,
        home: "/home/a b",
        script: '/home/a b/50%/$HOME/"x"\\bin/greenwright.mjs',
        log: "/home/a b/.greenwright/logs/greenwright.log",
        startArgs: ["--label", "build-me", "--interval", "30"],
      });
      const line = service.ok ? service.value.file?.content.split("\n").find((text) => text.startsWith("ExecStart=")) : undefined;
      expect(line).toBe(
        'ExecStart="/home/yorick/.nvm/versions/node/v24.22.3/bin/node" "/home/a b/50%%/$$HOME/\\"x\\"\\\\bin/greenwright.mjs" "start" "--label" "build-me" "--interval" "30" "--log" "/home/a b/.greenwright/logs/greenwright.log"',
      );
    });

    it("refuses a path with a line break or another control character, which no unit file can hold", () => {
      expect(serviceDefinition({ ...LINUX, script: "/home/yorick/bin\n[Service]\nExecStart=/bin/sh" })).toEqual({
        ok: false,
        error: "a path for the service has a line break or another control character in it",
      });
    });
  });

  describe("on macOS: a launch agent", () => {
    const MAC: ServiceInputs = {
      ...LINUX,
      platform: "darwin",
      home: "/Users/yorick",
      node: "/opt/homebrew/bin/node",
      script: "/opt/homebrew/lib/node_modules/greenwright/bin/greenwright.mjs",
      podman: "/opt/homebrew/bin/podman",
      log: "/Users/yorick/.greenwright/logs/greenwright.log",
      uid: 501,
    };

    it("starts at login, is kept alive after a failure, and keeps what Node prints before the log is open", () => {
      const service = serviceDefinition({ ...MAC, startArgs: ["--label", "a&b<c>"] });
      const content = service.ok ? (service.value.file?.content ?? "") : "";
      expect(service.ok && service.value.file?.path).toBe("/Users/yorick/Library/LaunchAgents/dev.greenwright.start.plist");
      expect(content).toContain("<key>Label</key>\n  <string>dev.greenwright.start</string>");
      expect(content).toContain(
        [
          "  <key>ProgramArguments</key>",
          "  <array>",
          "    <string>/opt/homebrew/bin/node</string>",
          "    <string>/opt/homebrew/lib/node_modules/greenwright/bin/greenwright.mjs</string>",
          "    <string>start</string>",
          "    <string>--label</string>",
          "    <string>a&amp;b&lt;c&gt;</string>",
          "    <string>--log</string>",
          "    <string>/Users/yorick/.greenwright/logs/greenwright.log</string>",
          "  </array>",
        ].join("\n"),
      );
      expect(content).toContain("<key>PATH</key>\n    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>");
      expect(content).toContain("<key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key>\n    <false/>\n  </dict>");
      expect(content).toContain("<key>StandardErrorPath</key>\n  <string>/Users/yorick/.greenwright/logs/greenwright.stderr.log</string>");
      expect(service.ok && service.value.install).toEqual([
        // Unloaded first, in case an earlier one is loaded: bootstrap refuses a loaded agent. Its failure is expected.
        { command: "launchctl", args: ["bootout", "gui/501/dev.greenwright.start"], mayFail: true },
        { command: "launchctl", args: ["bootstrap", "gui/501", "/Users/yorick/Library/LaunchAgents/dev.greenwright.start.plist"] },
      ]);
      expect(service.ok && service.value.uninstall).toEqual([{ command: "launchctl", args: ["bootout", "gui/501/dev.greenwright.start"], mayFail: true }]);
      expect(service.ok && service.value.status).toEqual({ command: "launchctl", args: ["print", "gui/501/dev.greenwright.start"] });
      expect(service.ok && service.value.notes).toEqual([
        "Podman's machine must run as well: start it at login in Podman Desktop (Settings, Resources, Autostart).",
      ]);
    });
  });

  describe("on Windows: a scheduled task", () => {
    const WINDOWS: ServiceInputs = {
      ...LINUX,
      platform: "win32",
      home: "C:\\Users\\Yorick O'Neil",
      node: "C:\\Program Files\\nodejs\\node.exe",
      script: "C:\\Users\\Yorick O'Neil\\AppData\\Roaming\\npm\\node_modules\\greenwright\\bin\\greenwright.mjs",
      podman: "C:\\Program Files\\RedHat\\Podman\\podman.exe",
      log: "C:\\Users\\Yorick O'Neil\\.greenwright\\logs\\greenwright.log",
      user: "DESKTOP-1\\Yorick O'Neil",
    };

    it("registers through Task Scheduler's own interface, with the definition and nothing else passed as data", () => {
      const service = serviceDefinition(WINDOWS);
      expect(service.ok && service.value.file).toBeUndefined();
      const install = service.ok ? service.value.install : [];
      expect(install).toHaveLength(1);
      expect(install[0]?.command).toBe("powershell.exe");
      expect(install[0]?.args.slice(0, 6)).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand"]);
      const script = Buffer.from(install[0]?.args[6] ?? "", "base64").toString("utf16le");
      // .NET and COM only, no cmdlet: started from PowerShell 7, Windows PowerShell cannot load its own modules (ADR-0015).
      expect(script).toContain('[Type]::GetTypeFromProgID("Schedule.Service")');
      expect(script).toContain("$env:GREENWRIGHT_TASK_XML");
      expect(script).toContain("IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)");
      expect(script).not.toContain("Yorick");

      const xml = install[0]?.env?.GREENWRIGHT_TASK_XML ?? "";
      expect(xml).toContain("<UserId>DESKTOP-1\\Yorick O&apos;Neil</UserId>");
      expect(xml).toContain("<LogonType>InteractiveToken</LogonType>");
      expect(xml).toContain("<RunLevel>LeastPrivilege</RunLevel>");
      expect(xml).toContain("<RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>");
      expect(xml).toContain("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>");
      expect(xml).toContain("<Exec><Command>C:\\Program Files\\RedHat\\Podman\\podman.exe</Command><Arguments>machine start</Arguments></Exec>");
      // PowerShell's single quotes, doubled inside, then XML's escapes.
      expect(xml).toContain(
        "<Exec><Command>powershell.exe</Command><Arguments>-NoProfile -WindowStyle Hidden -Command &amp; &apos;C:\\Program Files\\nodejs\\node.exe&apos; &apos;C:\\Users\\Yorick O&apos;&apos;Neil\\AppData\\Roaming\\npm\\node_modules\\greenwright\\bin\\greenwright.mjs&apos; &apos;start&apos; &apos;--log&apos; &apos;C:\\Users\\Yorick O&apos;&apos;Neil\\.greenwright\\logs\\greenwright.log&apos;</Arguments></Exec>",
      );
      expect(service.ok && service.value.uninstall.map((step) => step.command)).toEqual(["powershell.exe"]);
      expect(service.ok && service.value.status.command).toBe("powershell.exe");
    });
  });
});
