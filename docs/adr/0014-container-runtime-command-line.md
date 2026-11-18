# 0014. Driving the container runtime through its command line

- Status: Accepted
- Date: 2026-11-18

## Context

The architecture planned to drive Podman or Docker through dockerode, a library that talks to the runtime's API socket. Access to that socket is access to everything the runtime can do: whoever holds it can start privileged containers or mount any host path. Greenwright starts containers with untrusted code in them, so the boundary between "what Greenwright asks for" and "what the runtime does" should be as narrow and as visible as possible.

## Decision

- Greenwright runs the runtime's **command line** (`podman` or `docker`) as a child process, **without a shell**: arguments are passed as a list and never parsed as shell syntax.
- Every `run` uses the arguments produced by `containerArgs`, the one function that applies the sandbox profile and the common hardening, and refuses anything unusual. A property test checks that no accepted request ever produces privileged mode, host namespaces, devices, extra capabilities, environment files or a host network.
- Only a **rootless** runtime is used. Podman is preferred; Docker is accepted in rootless mode. An installed runtime that runs as root is refused, never silently replaced by another.
- The two sandbox networks are created with `--internal`; an existing network with one of these names that is not internal is refused rather than used.
- Every run has a wall-clock limit; when it runs out, the container is removed by name.
- `greenwright sandbox test --image <image@sha256:...>` starts a real sandbox and checks from inside that it holds (user, read-only system and workspace, no execution from `/tmp`, no network, process and memory limits).

## Consequences

- Positive: no API socket is opened or needed by Greenwright, and no library dependency is added; what Greenwright asks the runtime to do is a visible, tested list of arguments.
- Positive: the same arguments work for Podman and Docker.
- Negative: output must be parsed from text (`--format` templates are used to keep it small and stable), and each operation starts a process.
- Negative: resource limits depend on the host: rootless runtimes need cgroups v2 with delegation to enforce them. On WSL this means enabling systemd. The self-test reports limits that are not enforced.

## Alternatives considered

- **dockerode over the API socket** (previous plan): structured responses, but full runtime power behind one socket, and a dependency.
- **The Podman REST API through `podman system service`:** the same socket concern, plus a long-running service to manage.
