# Running Greenwright as a service

`greenwright watch` is meant to run for weeks. This guide sets it up to start on its own, restart after a crash, and keep a log you can read later, on Linux, macOS and Windows.

## Before you start

- **The setup works by hand.** [The setup guide](setup.md) is done, `greenwright doctor` shows only `✓` lines, and `greenwright watch --repo <owner/name>` has worked in a terminal.
- **The API key is in a file.** A service does not see the environment of your terminal, so `ANTHROPIC_API_KEY` set there is not set for it. Keep the key in `~/.greenwright/anthropic.key` (step 4 of the setup guide).
- **The service runs as you.** Rootless Podman, `~/.greenwright` and the key all belong to your account. Never run Greenwright as root or as a system service.
- **One service per repository.** `watch` serves one repository per process. Give each its own service and its own log; they share the store safely, since every issue is held by one process at a time, and each runs its own pair of proxies, named after its repository (from 1.0.0-rc.2).

Every example below watches `acme/shop`; replace it with your repository, and `acme-shop` in names with something that tells your services apart.

## How watch stops

When the service manager stops it, or the terminal closes, `watch` finishes the poll it is in, gives up its issues, stops the proxies and exits. If it is killed instead (a stop that takes too long, a crash, a power cut), nothing is lost: the next start takes over the issues the dead process held, a build carries on from the commits it already pushed, and every issue carries on from the record in its status comment. At worst, the agent run that was cut off is run again.

## Where the log goes

`watch --log <file>` appends every line it prints to the file, with the time it was printed:

```text
2026-12-15T10:41:00.000Z Watching acme/shop for issues labelled "wright" (Ctrl+C to stop)
2026-12-15T10:41:02.418Z + picked up: #7 Discount codes (by dana) https://github.com/acme/shop/issues/7 [intake]; label added by tara (triage)
```

The file is readable by you alone. When it reaches 10 MB, the next start sets it aside as `<file>.1` (replacing an older one) and begins a new one, so it never fills the disk. The path must be absolute or start with `~/`.

## Linux: systemd

A user service starts at boot, without anyone logging in, once lingering is on.

1. Find the full paths of `greenwright` and `node`, and Podman's folder:

   ```sh
   command -v greenwright node podman
   ```

2. Create `~/.config/systemd/user/greenwright-acme-shop.service`, with your paths in `ExecStart` and `PATH`:

   ```ini
   [Unit]
   Description=Greenwright watching acme/shop
   Wants=network-online.target
   After=network-online.target

   [Service]
   ExecStart=/home/you/.npm-global/bin/greenwright watch --repo acme/shop --log %h/.greenwright/logs/acme-shop.log
   # The folders of node and podman: a service starts with almost no PATH.
   Environment=PATH=/home/you/.npm-global/bin:/usr/local/bin:/usr/bin:/bin
   Restart=on-failure
   RestartSec=60
   # Time to finish the poll it is in; after that it is killed, which is safe.
   TimeoutStopSec=120

   [Install]
   WantedBy=default.target
   ```

3. Start it, and keep it running when you are logged out:

   ```sh
   systemctl --user daemon-reload
   systemctl --user enable --now greenwright-acme-shop.service
   loginctl enable-linger "$USER"
   ```

4. Check it:

   ```sh
   systemctl --user status greenwright-acme-shop.service
   tail -f ~/.greenwright/logs/acme-shop.log
   ```

   The journal has the same lines without times: `journalctl --user -u greenwright-acme-shop.service -f`.

To stop it: `systemctl --user stop greenwright-acme-shop.service`. To stop it for good: `systemctl --user disable --now greenwright-acme-shop.service`.

## macOS: launchd

A launch agent starts when you log in, and launchd restarts it if it stops.

1. Find the paths, and make sure the Podman machine starts at login (in Podman Desktop: Settings, Resources, *Autostart*; or a second launch agent that runs `podman machine start`):

   ```sh
   command -v greenwright node podman
   ```

2. Create `~/Library/LaunchAgents/dev.greenwright.acme-shop.plist`, with your paths and your user name:

   ```xml
   <?xml version="1.0" encoding="UTF-8"?>
   <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
   <plist version="1.0">
   <dict>
     <key>Label</key>
     <string>dev.greenwright.acme-shop</string>
     <key>ProgramArguments</key>
     <array>
       <string>/opt/homebrew/bin/greenwright</string>
       <string>watch</string>
       <string>--repo</string>
       <string>acme/shop</string>
       <string>--log</string>
       <string>/Users/you/.greenwright/logs/acme-shop.log</string>
     </array>
     <key>EnvironmentVariables</key>
     <dict>
       <!-- The folders of node and podman: launchd starts with almost no PATH. -->
       <key>PATH</key>
       <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
     </dict>
     <key>RunAtLoad</key>
     <true/>
     <key>KeepAlive</key>
     <dict>
       <key>SuccessfulExit</key>
       <false/>
     </dict>
     <key>ThrottleInterval</key>
     <integer>60</integer>
     <key>StandardErrorPath</key>
     <string>/Users/you/.greenwright/logs/acme-shop.stderr.log</string>
   </dict>
   </plist>
   ```

3. Load and start it:

   ```sh
   launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/dev.greenwright.acme-shop.plist
   launchctl print "gui/$(id -u)/dev.greenwright.acme-shop" | grep state
   tail -f ~/.greenwright/logs/acme-shop.log
   ```

To stop it: `launchctl bootout "gui/$(id -u)/dev.greenwright.acme-shop"`, which sends `watch` the signal to finish its poll. `StandardErrorPath` catches anything Node itself prints before the log is open, such as a missing `node` on the `PATH`.

## Windows: Task Scheduler

A scheduled task starts when you log in, and the Task Scheduler restarts it if it fails. Run this once in PowerShell:

```powershell
$greenwright = (Get-Command greenwright.cmd).Source
$podman = (Get-Command podman.exe).Source
$log = "$HOME\.greenwright\logs\acme-shop.log"

# First the Podman machine (an error when it is running already is harmless), then watch, without a window.
$actions = @(
  (New-ScheduledTaskAction -Execute $podman -Argument "machine start"),
  (New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -Command & '$greenwright' watch --repo acme/shop --log '$log'")
)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName "Greenwright acme-shop" -Action $actions -Trigger $trigger -Settings $settings -Principal $principal
Start-ScheduledTask -TaskName "Greenwright acme-shop"
```

Check it:

```powershell
Get-ScheduledTask -TaskName "Greenwright acme-shop" | Select-Object TaskName, State
Get-Content "$HOME\.greenwright\logs\acme-shop.log" -Wait -Tail 20
```

The Task Scheduler keeps no output of its own, so the log is the only record: keep `--log`. `-LogonType Interactive` runs the task only while you are logged in, which the Podman machine needs; it runs with your rights, never elevated.

To stop it: `Stop-ScheduledTask -TaskName "Greenwright acme-shop"`. Windows ends the process at once rather than signalling it, which is safe (see *How watch stops*). To remove it: `Unregister-ScheduledTask -TaskName "Greenwright acme-shop"`.

## Upgrading

Install the new version, then restart each service, so it runs the new code:

```sh
npm install -g greenwright@latest
greenwright --version
```

- Linux: `systemctl --user restart greenwright-acme-shop.service`
- macOS: `launchctl kickstart -k "gui/$(id -u)/dev.greenwright.acme-shop"`
- Windows: `Stop-ScheduledTask -TaskName "Greenwright acme-shop"; Start-ScheduledTask -TaskName "Greenwright acme-shop"`

The first start of a new version that changes the store's layout keeps a copy of the old store next to it ([what stays stable](compatibility.md#the-store)).
