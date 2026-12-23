#!/bin/sh
# update-changelog — dev shortcut: regenerate the changelog's [Unreleased]
# section. Runs as the hk pre-commit fix step for the changelog.
exec "$(dirname "$0")/manage-changelog.sh" unreleased
