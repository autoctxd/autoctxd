# Smoke test for npm install path

Run these manually before publishing a new version.

## Test 1: With Bun installed

1. Fresh terminal where Bun is on PATH.
2. `npm install -g autoctxd@<version>`
3. `autoctxd --help` → should show CLI help.

## Test 2: Without Bun

1. Fresh terminal where Bun is NOT on PATH (or temporarily remove it from PATH).
2. `npm install -g autoctxd@<version>`
3. `autoctxd --help` → should show a helpful message about installing Bun, NOT a crash about `bun.exe not found`.

## Test 3: Install via the official installer

1. Fresh machine (or VM).
2. Run the one-command installer:
   - Windows: `irm https://raw.githubusercontent.com/autoctxd/autoctxd/main/scripts/install.ps1 | iex`
   - macOS / Linux: `curl -fsSL https://raw.githubusercontent.com/autoctxd/autoctxd/main/scripts/install.sh | bash`
3. Verify Bun is installed, the repo is cloned, and hooks are registered.
