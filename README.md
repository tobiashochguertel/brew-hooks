# brew-hooks

<p align="center"><img src="assets/logo.svg" width="160" alt="brew-hooks logo"></p>

A transparent `brew` wrapper that runs hook scripts around real Homebrew
commands — the pre/post-hook mechanism Homebrew itself doesn't have
([declined upstream](https://github.com/Homebrew/brew/issues/2202); the
maintainers' own recommendation is to wrap `brew`).

Built with TypeScript, compiled to a single fast binary with
`bun build --compile` — ~10ms overhead per call.

## How it works

`brew-hooks` installs as an executable named `brew` earlier on your `PATH`
than the real one. For every invocation it:

1. Resolves the real `brew` (`$BREW_HOOKS_BREW` →
   `/opt/homebrew/bin/brew` → `/usr/local/bin/brew` → first `brew` on PATH
   that isn't itself).
2. Runs matching `pre-*.d` hooks.
3. Executes the real brew with identical argv, inheriting stdio.
4. Runs `post-*.d` hooks, then exits with brew's exact exit code.

Trivial commands (`--version`, `--prefix`, `shellenv`, `env`, `commands`,
completions, etc.) pass straight through with no hook scanning.

## Hook directories

| Directory | Scope |
| --------- | ----- |
| `/etc/brew-hooks/pre-<cmd>.d/` | system-wide, before `<cmd>` |
| `/etc/brew-hooks/pre.d/` | system-wide, before every command |
| `/etc/brew-hooks/post-<cmd>.d/` | system-wide, after a successful `<cmd>` |
| `/etc/brew-hooks/post.d/` | system-wide, after every command (even failed) |
| `~/.config/brew-hooks/…` | same structure, per-user |

- Only executable regular files run, sorted by name (use `NN-` prefixes).
- A failing **pre** hook aborts the brew call with the hook's exit code.
- `post-<cmd>.d` runs only on exit 0; `post.d` runs regardless.
- `BREW_HOOKS_SYSTEM_DIR` / `BREW_HOOKS_USER_DIR` override the hook root
  directories (useful for testing, or when `/etc` isn't writable).

## Hook environment

| Variable | Content |
| -------- | ------- |
| `BREW_HOOKS_CMD` | the subcommand (`install`, `upgrade`, `cask`, …) |
| `BREW_HOOKS_ARGS` | full argv as one string |
| `BREW_HOOKS_EXIT_CODE` | brew's exit code (post hooks) |
| `BREW_HOOKS_BREW` | resolved path of the real brew |

## Install

```bash
bun build --compile --minify src/brew.ts --outfile dist/brew
# put it on PATH BEFORE the real brew, e.g.:
cp dist/brew ~/.local/bin/brew        # ensure ~/.local/bin precedes /opt/homebrew/bin
```

The only requirement: the directory you choose must precede
`$(brew --prefix)/bin` in `PATH` — **for every kind of shell**, not just
interactive ones. Hooks should also fire when scripts, git hooks, editors
or agents call `brew`; a `.zshrc`-only PATH entry misses all of those.

### PATH setup per shell

- **zsh** — put the shim dir in `~/.zshenv`, not only `~/.zshrc`. `.zshenv`
  is the one file zsh sources for *every* invocation (interactive, login,
  `zsh -c`, scripts, non-interactive SSH). If your rc files rebuild PATH
  via a priority/`path_add` framework, give the shim dir a priority above
  Homebrew's entry instead of hand-editing.

  ```sh
  # ~/.zshenv
  export PATH="$HOME/.local/shims:$HOME/.local/bin:$PATH"
  ```

- **bash** — non-interactive bash sources the file named by `$BASH_ENV`.
  Set `BASH_ENV` in your environment (e.g. from `~/.zshenv` so zsh-launched
  bash inherits it) and put the same prepend in that file:

  ```bash
  export BASH_ENV="$HOME/.bashenv"   # in ~/.zshenv or ~/.bash_profile
  # ~/.bashenv:
  export PATH="$HOME/.local/shims:$HOME/.local/bin:$PATH"
  ```

  Interactive bash still needs it in `~/.bashrc` (or a shared file both
  source) — `.bashenv` alone doesn't cover `bash -i`.

- **fish** — `fish_add_path` writes the universal `fish_user_paths`
  variable, which applies to all fish invocations:

  ```fish
  fish_add_path --prepend ~/.local/shims ~/.local/bin
  ```

- **GUI apps / launchd** (Spotlight-launched apps, cron, `launchd`
  agents) — they don't read shell rc files at all. If you need hooks there
  too, inject PATH via `launchctl setenv PATH "$HOME/.local/shims:…"` at
  login — or accept that those contexts call the real brew directly.

### Verify

```bash
zsh  -c 'command -v brew'   # → ~/.local/shims/brew (or wherever you put it)
bash -c 'command -v brew'   # → same
zsh -ic 'command -v brew'   # → same (interactive)
```

If any of these prints `/opt/homebrew/bin/brew`, that context bypasses the
hooks.

## Stock hook: resign-binaries

`hooks/resign-binaries` re-signs a managed list of binaries with your
Developer ID after installs/upgrades — fixing the "keychain Always Allow
dies on every `brew upgrade`" problem (ACLs are path-bound; re-signing
with a stable `teamid:` makes them survive).

```bash
mkdir -p ~/.config/brew-hooks/post-install.d ~/.config/brew-hooks/post-upgrade.d
cp hooks/resign-binaries ~/.config/brew-hooks/post-upgrade.d/   # + post-install.d if wanted
echo "/opt/homebrew/opt/git/libexec/git-core/git-credential-osxkeychain" \
  > ~/.config/brew-hooks/resign.list
```

Config: `BREW_HOOKS_SIGN_IDENTITY` overrides the identity (default: first
`Developer ID Application` in the keychain); `BREW_HOOKS_RESIGN_LIST`
overrides the list path.

## Why not…

- **a shell function** (`brew() { … }` in `.zshrc`) — misses scripts,
  editors, agent sessions; also interferes with completions.
- **`HOMEBREW_BREW_WRAPPER`** — shipped in Jan 2025
  ([PR #19049](https://github.com/Homebrew/brew/pull/19049)), already
  deprecated again in brew 7.x ("use your wrapper directly").
- **`brew bundle` `postinstall`** — only runs on `brew bundle`, not on
  regular `install`/`upgrade`.
- **formula `post_install`** — only for taps you control, not core.

## Development

```bash
bun install
bun run typecheck   # bun check
bun test            # bun:test unit tests (src/brew.test.ts)
bun run build       # bun build --compile --minify → dist/brew
```

## License

MIT
