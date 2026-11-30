---
name: Portable npm lockfile URLs
description: Prevent workspace-only registry URLs from breaking GitHub Actions installs.
---

Keep npm lockfile tarball URLs reachable from GitHub Actions; do not commit workspace-internal registry hosts.

**Why:** The package installation tool rewrote an existing public tarball URL to `package-firewall.replit.internal`. GitHub Actions could not resolve that hostname and dependency installation failed.

**How to apply:** After installing dependencies, inspect only the lockfile diff and restore public npm registry URLs where a workspace proxy was substituted, preserving package versions and integrity hashes.
