# autoctxd one-command installer for Windows (PowerShell)
#   irm https://raw.githubusercontent.com/autoctxd/autoctxd/main/scripts/install.ps1 | iex

$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "================================================="
Write-Host "      autoctxd installer"
Write-Host "================================================="
Write-Host ""

$ClaudeDir = if ($env:CLAUDE_DIR) { $env:CLAUDE_DIR } else { Join-Path $env:USERPROFILE ".claude" }
$CtxDir = Join-Path $ClaudeDir "autoctxd"
$RepoUrl = if ($env:AUTOCTXD_REPO) { $env:AUTOCTXD_REPO } else { "https://github.com/autoctxd/autoctxd.git" }

# 1. Check Bun
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
    Write-Host "Bun not found. Installing Bun..."
    irm bun.sh/install.ps1 | iex
    $env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"
}
Write-Host "  Bun: $(bun --version)"

# 2. git check
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Error "git is required. Please install Git for Windows and re-run."
    exit 1
}

# 3. Clone or update
if (-not (Test-Path $ClaudeDir)) { New-Item -ItemType Directory -Path $ClaudeDir | Out-Null }

if (Test-Path (Join-Path $CtxDir ".git")) {
    Write-Host "  Updating existing install at $CtxDir..."
    Push-Location $CtxDir
    git pull --ff-only
    Pop-Location
} elseif (Test-Path $CtxDir) {
    Write-Host "  Found existing non-git install at $CtxDir - using as-is."
} else {
    Write-Host "  Cloning to $CtxDir..."
    git clone $RepoUrl $CtxDir
}

Push-Location $CtxDir

# 4. deps
Write-Host "  Installing dependencies..."
bun install

# 5. init DB
Write-Host "  Initializing database..."
bun run src/cli/index.ts init

# 6. hooks
Write-Host "  Registering hooks in $ClaudeDir\settings.json..."
bun run scripts/install-hooks.ts

# 7. doctor
Write-Host ""
Write-Host "  Running doctor..."
bun run src/cli/index.ts doctor

Pop-Location

Write-Host ""
Write-Host "================================================="
Write-Host "  Installed. Restart Claude Code to activate."
Write-Host "  CLI:  cd $CtxDir; bun run src/cli/index.ts"
Write-Host "================================================="
Write-Host ""
