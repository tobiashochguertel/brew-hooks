#!/bin/sh
# manage-changelog — git-cliff changelog management.
#
#   manage-changelog unreleased   regenerate CHANGELOG.md (incl. [Unreleased])
#   manage-changelog bump         bump version from conventional commits and
#                                 rewrite CHANGELOG.md with the new section;
#                                 prints the new tag (vX.Y.Z)
#   manage-changelog release      print the latest version's notes (release body)
#   manage-changelog release --tag vX.Y.Z   notes for an explicit tag
#   manage-changelog version      print the next version (no v prefix)
#
# CHANGELOG env var overrides the target file (default: CHANGELOG.md).
set -eu

CHANGELOG="${CHANGELOG:-CHANGELOG.md}"
cmd="${1:-unreleased}"
[ $# -gt 0 ] && shift || true

case "$cmd" in
  unreleased)
    git cliff -o "$CHANGELOG"
    ;;
  bump)
    version="$(git cliff --bumped-version)"
    git cliff --bump --unreleased --tag "v${version}" -o "$CHANGELOG"
    echo "v${version}"
    ;;
  release)
    tag=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --tag) tag="$2"; shift 2 ;;
        *) echo "manage-changelog: unknown option $1" >&2; exit 2 ;;
      esac
    done
    if [ -n "$tag" ]; then
      git cliff --latest --tag "$tag" --strip all
    else
      git cliff --latest --strip all
    fi
    ;;
  current)
    git cliff --current --strip all
    ;;
  version)
    git cliff --bumped-version
    ;;
  *)
    echo "usage: manage-changelog [unreleased|bump|release [--tag TAG]|current|version]" >&2
    exit 2
    ;;
esac
