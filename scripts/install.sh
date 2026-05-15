#!/usr/bin/env bash
# autoctxd one-command installer for macOS/Linux
#   curl -fsSL https://raw.githubusercontent.com/autoctxd/autoctxd/main/scripts/install.sh | bash

set -e

echo ""
echo "================================================="
echo "      autoctxd installer"
echo "================================================="
echo ""

CLAUDE_DIR="${CLAUDE_DIR:-$HOME/.claude}"
CTX_DIR="$CLAUDE_DIR/autoctxd"
REPO_URL="${AUTOCTXD_REPO:-https://github.com/autoctxd/autoctxd.git}"

# 1. Check Bun
if ! command -v bun >/dev/null 2>&1; then
    echo "Bun not found. Installing Bun..."
    curl -fsSL https://bun.sh/install | bash
    export PATH="$HOME/.bun/bin:$PATH"
fi
echo "  Bun: $(bun --version)"

# 2. Check git
if ! command -v git >/dev/null 2>&1; then
    echo "Error: git is required. Please install git and re-run."
    exit 1
fi

# 3. Clone or update
mkdir -p "$CLAUDE_DIR"
if [ -d "$CTX_DIR/.git" ]; then
    echo "  Updating existing install at $CTX_DIR..."
    cd "$CTX_DIR" && git pull --ff-only
elif [ -d "$CTX_DIR" ] && [ ! -d "$CTX_DIR/.git" ]; then
    echo "  Found existing non-git install at $CTX_DIR — using as-is."
    cd "$CTX_DIR"
else
    echo "  Cloning to $CTX_DIR..."
    git clone "$REPO_URL" "$CTX_DIR"
    cd "$CTX_DIR"
fi

# 4. Install deps
echo "  Installing dependencies..."
bun install

# 5. Init DB
echo "  Initializing database..."
bun run src/cli/index.ts init

# 6. Install hooks
echo "  Registering hooks in $CLAUDE_DIR/settings.json..."
bun run scripts/install-hooks.ts

# 7. Verify
echo ""
echo "  Running doctor..."
bun run src/cli/index.ts doctor

echo ""
echo "================================================="
echo "  Installed. Restart Claude Code to activate."
echo "  CLI:  cd $CTX_DIR && bun run src/cli/index.ts"
echo "================================================="
echo ""
