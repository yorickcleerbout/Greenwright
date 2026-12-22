# Running Greenwright as a service

`greenwright start` is meant to run for weeks: it serves every repository on this machine's list, in one process. `greenwright service install` sets it up to start on its own, restart after a crash, and keep a log you can read later, on Linux, macOS and Windows.

## Before you start

- **The setup works by hand.** [The setup guide](setup.md) is done, `greenwright doctor` shows only `✓` lines, and `greenwright start` has worked in a terminal.
- **Greenwright is installed with npm.** The service runs the Greenwright that `npm install -g greenwright` installed, with the Node.js that runs it; `service install` refuses to set up anything else, such as a clone of the repository.
- **The API key is in a file.** A service does not see the environment of your terminal, so `ANTHROPIC_API_KEY` set there is not set for it. Keep the key in `~/.greenwright/anthropic.key` (step 4 of the setup guide).
- **The service runs as you.** Rootless Podman, `~/.greenwright` and the key all belong to your account. `service install` refuses to run as root, or from an Administrator prompt on Windows.

## Install it

```sh
greenwright service install
```

```text
✓ Wrote /home/you/.config/systemd/user/greenwright.service
✓ The service runs greenwright start for every repository in ~/.greenwright/config.yml
  Its log: /home/you/.greenwright/logs/greenwright.log
  To keep it running while you are logged out, and to start it at boot, run once: loginctl enable-linger you
```

What it sets up, on each system:

| System | The service | Starts | After a crash |
|---|---|---|---|
| Linux | A systemd user unit, `~/.config/systemd/user/greenwright.service` | With your session; at boot once lingering is on (`loginctl enable-linger`, once) | Restarted after a minute |
| macOS | A launch agent, `~/Library/LaunchAgents/dev.greenwright.start.plist` | When you log in | Restarted after a minute |
| Windows | A scheduled task, `Greenwright` | When you log on; it starts Podman's machine first | Restarted after a minute |

Each runs `greenwright start --log ~/.greenwright/logs/greenwright.log` with the absolute paths of Node.js and of the installed Greenwright, and with Podman's folder on its `PATH`: a service starts with almost none.

- `--dry-run` prints the file and the commands, and does nothing.
- `--label <name>` and `--interval <seconds>` are passed on to `start`.
- Run `service install` again at any time: it writes the service anew and restarts it.
- **macOS:** Podman's machine must run too. Start it at login in Podman Desktop (Settings, Resources, *Autostart*).
- **Windows:** the task runs only while you are logged on, which Podman's machine needs, with your own rights, never elevated. `service install` registers it through Task Scheduler's own interface, so it works from Windows PowerShell and PowerShell 7 alike.

## Check it

```sh
greenwright service status
```

```text
greenwright.service: active
Its log: /home/you/.greenwright/logs/greenwright.log
```

Follow the log:

- Linux and macOS: `tail -f ~/.greenwright/logs/greenwright.log`
- Windows: `Get-Content "$HOME\.greenwright\logs\greenwright.log" -Wait -Tail 20`

Every line names its repository, and has the time it was printed:

```text
2026-12-21T10:41:00.000Z Watching the repositories in ~/.greenwright/config.yml for issues labelled "wright" (Ctrl+C to stop)
2026-12-21T10:41:01.204Z [acme/shop] Watching
2026-12-21T10:41:02.418Z [acme/shop] + picked up: #7 Discount codes (by dana) https://github.com/acme/shop/issues/7 [intake]; label added by tara (triage)
```

The log is readable by you alone. When it reaches 10 MB, the next start sets it aside as `greenwright.log.1` (replacing an older one) and begins a new one, so it never fills the disk. On macOS, `greenwright.stderr.log` beside it catches anything Node.js prints before the log is open. On Linux the journal has the same lines without times: `journalctl --user -u greenwright.service -f`.

**Or look at the dashboard,** which the service serves too: `greenwright dashboard` prints its address. It shows every run, and what each agent and the tests said, which the log leaves out ([The dashboard](dashboard.md)).

## Repositories come and go

`start` reads the host config again every few polls. A repository you list with `greenwright repo add` is watched from then on, and one you take off with `greenwright repo remove` is no longer: neither needs a restart. Any other change to the host config, such as a limit, a model or the dashboard's port, is reported in the log and applies at the next start: `greenwright service install` restarts it.

## How it stops

When the service manager stops it, or you press Ctrl+C, `start` stops the agents that are at work and leaves their runs where they are, gives up its issues, stops the dashboard and the proxies, and exits, within seconds. The next start goes on from there: only the step that was cut off is done again. If it is killed instead (a stop that takes too long, a crash, a power cut, or Windows, which ends the process at once), nothing is lost: the next start takes over the issues the dead process held, a build carries on from the commits it already pushed, and every issue carries on from the record in its status comment. At worst, the agent run that was cut off is run again.

## Upgrading

```sh
npm install -g greenwright@latest
greenwright --version
greenwright service install
```

Installing again writes the service with the new paths and restarts it, so it runs the new code. The first start of a version that changes the store's layout keeps a copy of the old store next to it ([what stays stable](compatibility.md#the-store)).

## Removing it

```sh
greenwright service uninstall
```

It stops the service and removes it. Nothing else is touched: `~/.greenwright`, the store and the log stay, and `greenwright start` still works in a terminal.

## From one service per repository (1.2 and earlier)

Before 1.3 this guide set up one service per repository, each running `greenwright watch --repo`. `greenwright doctor` warns about each one it still finds next to the new service, which would work on the same issues. Install the new service, then remove each old one:

- Linux: `systemctl --user disable --now greenwright-acme-shop.service`, then delete `~/.config/systemd/user/greenwright-acme-shop.service`.
- macOS: `launchctl bootout "gui/$(id -u)/dev.greenwright.acme-shop"`, then delete `~/Library/LaunchAgents/dev.greenwright.acme-shop.plist`.
- Windows: `Unregister-ScheduledTask -TaskName "Greenwright acme-shop"`.

Their logs, such as `~/.greenwright/logs/acme-shop.log`, are no longer written; delete them when you no longer need them.

## By hand

To set up the service yourself, or on a service manager `service install` does not know, run `greenwright service install --dry-run`: it prints the exact file and commands for this machine, which you can copy and adapt. `greenwright watch --repo <owner/name>` still serves a single repository, if you want one service per repository after all; give each its own `--log`.
