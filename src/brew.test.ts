import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { brewCmd, hookDirs, hooksIn, runHooks, whichAll, resolveBrew, TRIVIAL_COMMANDS } from "./brew";

let tmp: string;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "brew-hooks-test-"));
  for (const k of ["BREW_HOOKS_SYSTEM_DIR", "BREW_HOOKS_USER_DIR", "BREW_HOOKS_BREW"]) {
    savedEnv[k] = process.env[k];
  }
  process.env.BREW_HOOKS_SYSTEM_DIR = join(tmp, "etc");
  process.env.BREW_HOOKS_USER_DIR = join(tmp, "user");
});

afterEach(() => {
  for (const k of Object.keys(savedEnv)) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  rmSync(tmp, { recursive: true, force: true });
});

function makeHook(dir: string, name: string, body: string, executable = true): string {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, `#!/bin/sh\n${body}\n`);
  if (executable) chmodSync(p, 0o755);
  return p;
}

describe("brewCmd", () => {
  test("returns first non-flag argument", () => {
    expect(brewCmd(["install", "wget"])).toBe("install");
    expect(brewCmd(["--verbose", "upgrade"])).toBe("upgrade");
  });

  test("returns empty string when no non-flag args (still trivial)", () => {
    expect(brewCmd([])).toBe("");
    expect(brewCmd(["--version"])).toBe("");
    expect(brewCmd(["--debug"])).toBe("");
  });
});

describe("TRIVIAL_COMMANDS", () => {
  test("covers meta commands that must bypass hooks", () => {
    for (const c of ["", "--version", "--help", "shellenv", "env", "--prefix"]) {
      expect(TRIVIAL_COMMANDS.has(c)).toBe(true);
    }
  });

  test("real commands are not trivial", () => {
    for (const c of ["install", "upgrade", "uninstall", "cask"]) {
      expect(TRIVIAL_COMMANDS.has(c)).toBe(false);
    }
  });
});

describe("whichAll", () => {
  test("finds files on PATH, skips missing dirs", () => {
    const dir = join(tmp, "bin");
    mkdirSync(dir, { recursive: true });
    const target = join(dir, "brew");
    writeFileSync(target, "x");
    const old = process.env.PATH;
    process.env.PATH = `${dir}:${join(tmp, "nope")}`;
    try {
      expect(whichAll("brew")).toEqual([target]);
    } finally {
      process.env.PATH = old;
    }
  });
});

describe("resolveBrew", () => {
  test("BREW_HOOKS_BREW wins when it exists", () => {
    const fake = join(tmp, "realbrew");
    writeFileSync(fake, "x");
    process.env.BREW_HOOKS_BREW = fake;
    expect(resolveBrew()).toBe(fake);
  });
});

describe("hookDirs", () => {
  test("system precedes user, per-cmd precedes global", () => {
    expect(hookDirs("pre", "install")).toEqual([
      join(tmp, "etc", "pre-install.d"),
      join(tmp, "etc", "pre.d"),
      join(tmp, "user", "pre-install.d"),
      join(tmp, "user", "pre.d"),
    ]);
  });
});

describe("hooksIn", () => {
  test("returns executable files sorted, ignores non-executable", () => {
    const dir = join(tmp, "hooks.d");
    makeHook(dir, "20-b", "true");
    makeHook(dir, "10-a", "true");
    makeHook(dir, "30-notexec", "true", false);
    writeFileSync(join(dir, "notes.txt"), "nope");
    const found = hooksIn(dir);
    expect(found.map((p) => p.split("/").pop())).toEqual(["10-a", "20-b"]);
  });

  test("missing directory yields empty list", () => {
    expect(hooksIn(join(tmp, "does-not-exist"))).toEqual([]);
  });
});

describe("runHooks", () => {
  test("runs hooks in order and exports env", () => {
    const out = join(tmp, "order.txt");
    const dir = join(process.env.BREW_HOOKS_USER_DIR!, "pre-install.d");
    makeHook(dir, "10-a", `echo a >> "${out}"`);
    makeHook(dir, "20-b", `echo "b:$BREW_HOOKS_CMD:$BREW_HOOKS_ARGS" >> "${out}"`);

    const rc = runHooks("pre", "install", ["install", "wget"], "/bin/true");
    expect(rc).toBe(0);
    expect(readFileSync(out, "utf8")).toBe("a\nb:install:install wget\n");
  });

  test("exports BREW_HOOKS_EXIT_CODE for post hooks", () => {
    const out = join(tmp, "exit.txt");
    const dir = join(process.env.BREW_HOOKS_USER_DIR!, "post-install.d");
    makeHook(dir, "10-a", `echo "$BREW_HOOKS_EXIT_CODE" > "${out}"`);
    expect(runHooks("post", "install", ["install"], "/bin/true", 0)).toBe(0);
    expect(readFileSync(out, "utf8").trim()).toBe("0");
  });

  test("a failing hook stops the chain and returns its code", () => {
    const marker = join(tmp, "ran.txt");
    const dir = join(process.env.BREW_HOOKS_USER_DIR!, "pre-upgrade.d");
    makeHook(dir, "10-fail", "exit 3");
    makeHook(dir, "20-later", `touch "${marker}"`);
    expect(runHooks("pre", "upgrade", ["upgrade"], "/bin/true")).toBe(3);
    expect(existsSync(marker)).toBe(false);
  });
});
