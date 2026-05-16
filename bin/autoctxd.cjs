#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const bunCheck = spawnSync('bun', ['--version'], {
  stdio: 'ignore',
  shell: process.platform === 'win32',
});

if (bunCheck.error || bunCheck.status !== 0) {
  const isWindows = process.platform === 'win32';
  console.error('');
  console.error('  autoctxd requires Bun (https://bun.sh) but it was not found in PATH.');
  console.error('');
  console.error('  Install Bun:');
  if (isWindows) {
    console.error('    powershell -c "irm bun.sh/install.ps1 | iex"');
  } else {
    console.error('    curl -fsSL https://bun.sh/install | bash');
  }
  console.error('');
  console.error('  Then restart your terminal and run `autoctxd` again.');
  console.error('');
  console.error('  Alternative: use the one-command installer that handles Bun for you:');
  if (isWindows) {
    console.error('    irm https://raw.githubusercontent.com/autoctxd/autoctxd/main/scripts/install.ps1 | iex');
  } else {
    console.error('    curl -fsSL https://raw.githubusercontent.com/autoctxd/autoctxd/main/scripts/install.sh | bash');
  }
  console.error('');
  process.exit(1);
}

const cliPath = path.join(__dirname, '..', 'src', 'cli', 'index.ts');
const args = process.argv.slice(2);

const result = spawnSync('bun', [cliPath, ...args], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
