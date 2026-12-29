# Security Policy

## Supported versions

Only the latest published version of ImportGuard receives security fixes.

## Reporting a vulnerability

Please do **not** open a public GitHub issue for security problems.

Instead, report it privately to the maintainer,
[@khushwant666](https://github.com/khushwant666), via GitHub's private
vulnerability reporting on this repository (Security tab → "Report a
vulnerability"), or by contacting the maintainer directly.

Include what you found, how to reproduce it, and the impact you believe it
has. You should get an acknowledgement within a few days.

## Scope notes

ImportGuard runs locally in VS Code, has no runtime dependencies, makes no
network requests, and sends no telemetry. The only external process it
starts is the Python interpreter you configure via
`importguard.pythonPath`, invoked with a fixed script and module names
passed as arguments (never through a shell). Reports about that surface —
or about a crafted workspace (manifests, tsconfigs, source files) causing
the extension to misbehave — are in scope and welcome.
