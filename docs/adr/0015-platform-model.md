# 0015. Linux, macOS and Windows: one platform model

- Status: Accepted
- Date: 2026-11-21
- Supersedes: the open item "Windows hosts: supported only through WSL2 at v1"

## Context

Greenwright was built and tested on Linux (including WSL2). Its security rests on a few assumptions that hold there but not everywhere: files holding secrets are protected by Unix permission bits and owners; `O_NOFOLLOW` refuses symbolic links when a secret is opened; containers run on a rootless runtime that shares the host's kernel. The maintainer wants Greenwright to run natively on Linux, macOS and Windows, with its files in `.greenwright` in the user's home directory on each.

## Decision

- **One home, everywhere.** `~/.greenwright` means `.greenwright` in the directory Node.js reports as the user's home (`os.homedir()`): `/home/<user>` on Linux, `/Users/<user>` on macOS, `C:\Users\<user>` on Windows. WSL2 counts as Linux, with its own home.
- **"Private" is defined per platform, with the same meaning:** only the user running Greenwright can read or change a secret.
  - Linux and macOS: the existing checks (owner is the current user; no permission bits for group or others; the directory not writable by others).
  - Windows: the file's or directory's access control list grants access to the current user only, apart from the operating system's own accounts (SYSTEM and the Administrators group, who can take any file anyway); inheritance from the parent folder is switched off; the owner is the user, SYSTEM or Administrators. Greenwright creates secrets with exactly that list and refuses any file whose list grants anyone else access. Accounts are always handled by their security identifier (SID), never by name: names are translated into the system's language ("BUILTIN\Administrators" is "VORDEFINIERT\Administratoren" on a German Windows), so parsing them would break on most machines.
- **No symbolic links for secrets, on every platform.** Where `O_NOFOLLOW` exists, it is used. On Windows, a secret is refused if it is a symbolic link or junction, and the file that was opened must be the file that was checked (same volume and file id), so it cannot be swapped in between.
- **A container escape must never land with root on the host.** On Linux this means a rootless runtime, as before. On macOS and Windows, Podman and Docker run containers inside a Linux virtual machine; there, the virtual machine is the wall between a container and the host. The hardening of every container (unprivileged user, no capabilities, read-only system, internal networks without DNS, the proxies) is the same on every platform. Per runtime:
  - Podman must be rootless everywhere, inside its machine too (`podman machine set --rootful=false`).
  - Docker on Linux must run in rootless mode. Docker on macOS always runs inside a virtual machine, as root inside it, and is accepted for that reason.
  - Docker on Windows is not supported yet: Docker Desktop shares host paths differently from Podman's machine, and that path has not been built or tested. Windows uses Podman.
- **Host paths are translated, never trusted.** Paths that are mounted into containers are converted to the form the runtime's virtual machine understands, and checked again after conversion with the same rule as on Linux. On Linux and macOS, the runtime sees the host's paths unchanged (Podman's machine and Docker Desktop share the user's home and the temporary folders at the same paths). On Windows, Podman's machine is a WSL 2 distribution that sees each drive under `/mnt`: `C:\Users\me\x` becomes `/mnt/c/Users/me/x`. Network shares and relative paths are refused.
- **Folder names as people give them.** A mounted path may hold letters in any script, digits, spaces, apostrophes and `~` (as in Windows' short names such as `RUNNER~1`), but never a comma or `=` (they would end the `--mount` option or add one), a double quote (the runtime reads the option as CSV), a backslash, a colon, a control character, or a `.` or `..` segment.
- **Every platform is proven in CI.** The test suite runs on Linux, macOS and Windows. Tests that exercise a platform's own mechanism (permission bits, access control lists) run on that platform; everything else runs everywhere. A platform becomes supported when its CI job is required for merging. (Amended after 1.1: macOS is required for releasing instead. GitHub's macOS runners are too scarce to wait for on every pull request, so macOS runs on `main` after each merge, every day, on pull requests labelled `macos`, and in the release workflow, which publishes nothing that fails there.)

## Consequences

- Positive: Greenwright runs where its users work, without WSL as a requirement on Windows.
- Positive: the security rules keep one meaning, written down once, with a separate, tested mechanism per platform.
- Negative: Windows access control lists can only be read and changed through Windows' own tools (Node.js has no API for them). Greenwright sets a list with `icacls`, addressing accounts by SID, and reads one with PowerShell's `Get-Acl`, printed as JSON with every account as a SID; the script is passed encoded (`-EncodedCommand`) and the path through an environment variable, so no path is ever parsed as a command. A pure function judges the result, and is tested on every platform. Each check starts a process, which takes up to a second.
- Negative: on macOS and Windows, the container runtime is a virtual machine that must be set up (`podman machine init`, or Docker Desktop), and mount paths depend on how that machine shares the host's files.
- Negative: until a platform's CI job is green and required, that platform is not supported, whatever the code does.

## Alternatives considered

- **WSL2 only on Windows** (the earlier plan): simpler, but leaves Windows users outside WSL unserved, and was not what the maintainer wants.
- **Skipping the permission checks on Windows:** would leave secrets readable by any program of any user on the machine. Refused.
- **A Node.js package for Windows access control lists:** adds a native dependency, compiled per platform, to the most security-sensitive code. `icacls` ships with every Windows version Greenwright supports.
