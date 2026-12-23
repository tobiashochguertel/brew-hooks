#!/usr/bin/env bun
/**
 * brew-hooks — a transparent `brew` wrapper that runs hook scripts around
 * real brew invocations.
 *
 * Hook directories (in order, all optional):
 *   /etc/brew-hooks/{pre,post}-<cmd>.d/*.d   — system-wide, per command
 *   /etc/brew-hooks/{pre,post}.d/*           — system-wide, all commands
 *   ~/.config/brew-hooks/{pre,post}-<cmd>.d/*— per-user, per command
 *   ~/.config/brew-hooks/{pre,post}.d/*      — per-user, all commands
 *
 * Only executable regular files run, sorted by name. Hook env:
 *   BREW_HOOKS_CMD        — the brew subcommand ("install", "upgrade", ...)
 *   BREW_HOOKS_ARGS       — full argv after "brew" as one string
 *   BREW_HOOKS_EXIT_CODE  — (post hooks only) brew's exit code
 *   BREW_HOOKS_BREW       — resolved path of the real brew binary
 *
 * post-<cmd>.d hooks run only when brew exits 0; post.d runs always.
 * Pre-hook failure aborts the brew call (exit = hook's code).
 *
 * Config: none required. Real brew resolution order:
 *   $BREW_HOOKS_BREW → /opt/homebrew/bin/brew → /usr/local/bin/brew
 *   → first `brew` on PATH that isn't this binary (realpath compare).
 */

import { readdirSync, statSync } from "node:fs";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";

const FALLBACK_BREWS = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"];

function systemHooks(): string {
  return process.env.BREW_HOOKS_SYSTEM_DIR ?? "/etc/brew-hooks";
}

function userHooks(): string {
  return process.env.BREW_HOOKS_USER_DIR ?? join(homedir(), ".config", "brew-hooks");
}

export function brewCmd(args: string[]): string {
  return args.find((a) => !a.startsWith("-")) ?? "";
}

export function resolveBrew(): string {
  const self = safeRealpath(process.execPath);
  const candidates = [
    process.env.BREW_HOOKS_BREW,
    ...FALLBACK_BREWS,
    ...whichAll("brew"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    const rp = safeRealpath(p);
    if (rp && rp !== self) return p;
  }
  console.error("brew-hooks: could not locate real brew binary");
  process.exit(127);
}

function safeRealpath(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

export function whichAll(name: string): string[] {
  const out: string[] = [];
  for (const dir of (process.env.PATH ?? "").split(":")) {
    const p = join(dir, name);
    try {
      statSync(p);
      out.push(p);
    } catch {}
  }
  return out;
}

export function hookDirs(phase: "pre" | "post", cmd: string): string[] {
  return [
    join(systemHooks(), `${phase}-${cmd}.d`),
    join(systemHooks(), `${phase}.d`),
    join(userHooks(), `${phase}-${cmd}.d`),
    join(userHooks(), `${phase}.d`),
  ];
}

export function hooksIn(dir: string): string[] {
  try {
    return readdirSync(dir)
      .map((f) => join(dir, f))
      .filter((p) => {
        try {
          const st = statSync(p);
          return st.isFile() && st.mode & 0o111;
        } catch {
          return false;
        }
      })
      .sort();
  } catch {
    return [];
  }
}

export function runHooks(phase: "pre" | "post", cmd: string, args: string[], brew: string, exitCode?: number): number {
  const env = {
    ...process.env,
    BREW_HOOKS_CMD: cmd,
    BREW_HOOKS_ARGS: args.join(" "),
    BREW_HOOKS_BREW: brew,
    ...(exitCode !== undefined ? { BREW_HOOKS_EXIT_CODE: String(exitCode) } : {}),
  };
  for (const dir of hookDirs(phase, cmd)) {
    for (const hook of hooksIn(dir)) {
      const res = spawnSync(hook, [], { env, stdio: "inherit" });
      if (res.status !== 0) {
        console.error(`brew-hooks: ${phase} hook failed (${res.status}): ${hook}`);
        return res.status ?? 1;
      }
    }
  }
  return 0;
}

// Pass through trivial/meta commands untouched (no hooks): keeps
// `brew --prefix`, `brew --version`, completions etc. zero-cost.
export const TRIVIAL_COMMANDS = new Set([
    "", "--version", "-v", "--help", "-h", "help", "--prefix",
    "--repository", "--cellar", "--caskroom", "--cache", "env", "shellenv",
    "commands", "completions",
  ]);

function main() {
  const args = process.argv.slice(2);
  const cmd = brewCmd(args);

  const brew = resolveBrew();

  if (TRIVIAL_COMMANDS.has(cmd)) {
    const res = spawnSync(brew, args, { stdio: "inherit" });
    process.exit(res.status ?? 1);
  }

  let rc = runHooks("pre", cmd, args, brew);
  if (rc !== 0) process.exit(rc);

  const res = spawnSync(brew, args, { stdio: "inherit" });
  const code = res.status ?? 1;

  if (code === 0) {
    rc = runHooks("post", cmd, args, brew, code);
    if (rc !== 0) process.exit(rc);
  } else {
    // still run the global post.d so observers see failures too
    runHooks("post", "", args, brew, code);
  }

  process.exit(code);
}

if (import.meta.main) {
  main();
}
