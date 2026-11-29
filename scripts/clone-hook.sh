#!/usr/bin/env sh
# Installed in the clone under each hook name by install-hooks.js. Checks commits
# and pushes, then runs the repository's own hook of the same name.
d=$(dirname "$0")
name=$(basename "$0")

case $name in
  pre-commit | pre-merge-commit | pre-push)
    # husky's init.sh is where users extend PATH, which gitleaks may need.
    i="${XDG_CONFIG_HOME:-$HOME/.config}/husky/init.sh"
    [ -f "$i" ] && . "$i"
    ;;
esac

case $name in
  pre-commit | pre-merge-commit)
    sh "$d/secret-guard.sh" staged || exit 1
    ;;
  pre-push)
    # The check and the repository's hook both read the pushed refs from stdin.
    refs=$(mktemp) || exit 1
    cat >"$refs" || exit 1
    sh "$d/secret-guard.sh" push "$1" <"$refs"
    status=$?
    exec <"$refs"
    rm -f "$refs"
    [ "$status" -eq 0 ] || exit 1
    ;;
esac

# Without included files, core.hooksPath is the value set for the repository's hooks.
next=$(git config --no-includes --type=path core.hooksPath) ||
  next=$(git rev-parse --git-common-dir)/hooks
[ -x "$next/$name" ] || exit 0
exec "$next/$name" "$@"
