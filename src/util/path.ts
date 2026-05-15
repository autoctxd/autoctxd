// Canonicalize file paths so the same file produces the same string across
// Windows ("C:\\Users\\..."), Git Bash/MSYS ("/c/Users/..."), Cygwin
// ("/cygdrive/c/Users/..."), and forward-slash POSIX. Without this, the same
// file gets counted as multiple entries in hot files / pattern detection.
//
// Output format: lowercase drive + forward slashes ("c:/Users/Eliel/...").

const WINDOWS_ABS = /^([a-zA-Z]):[\\/]/;
const MSYS_ABS = /^\/([a-zA-Z])\/(.*)$/;
const CYGWIN_ABS = /^\/cygdrive\/([a-zA-Z])\/(.*)$/;

export function normalizePath(input: string): string {
  if (!input) return input;
  let p = input.trim();
  if (!p) return p;

  // Strip surrounding quotes
  if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'"))) {
    p = p.slice(1, -1);
  }

  // /cygdrive/c/Users/... -> c:/Users/...
  const cyg = p.match(CYGWIN_ABS);
  if (cyg) {
    return `${cyg[1].toLowerCase()}:/${cyg[2].replace(/\\/g, "/")}`;
  }

  // /c/Users/... -> c:/Users/...  (only when first segment is a single letter)
  const msys = p.match(MSYS_ABS);
  if (msys) {
    return `${msys[1].toLowerCase()}:/${msys[2].replace(/\\/g, "/")}`;
  }

  // C:\Users\... or C:/Users/... -> c:/Users/...
  const win = p.match(WINDOWS_ABS);
  if (win) {
    const drive = win[1].toLowerCase();
    const rest = p.slice(2).replace(/\\/g, "/").replace(/^\/+/, "");
    return `${drive}:/${rest}`;
  }

  // POSIX absolute or relative — just normalize separators
  return p.replace(/\\/g, "/");
}

export function normalizePaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    const n = normalizePath(p);
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}
