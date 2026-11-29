#!/bin/sh
# Keeps secrets out of commits and pushes. Run by the Husky hooks and by CI.
#
#   secret-guard.sh staged                 scan the staged changes
#   secret-guard.sh push <remote>          check the refs git lists on pre-push stdin
#   secret-guard.sh range <tip> [<base>]   check <tip> and its commits after <base>
set -u

# Replacement refs are not pushed, so scan the objects that actually are.
export GIT_NO_REPLACE_OBJECTS=1
export GIT_CONFIG_PARAMETERS="${GIT_CONFIG_PARAMETERS:+$GIT_CONFIG_PARAMETERS }'color.diff=false'"

fail() {
  echo "secret-guard: $*" >&2
  exit 1
}

command -v gitleaks >/dev/null 2>&1 ||
  fail "gitleaks is not installed, so nothing could be checked. Install it (macOS: brew install gitleaks) and try again. See docs/secrets.md."

root=$(git rev-parse --show-toplevel) || fail "not inside a git repository."
cd "$root" || fail "cannot open $root."

list=$(mktemp) || fail "cannot create a temporary file."
trap 'rm -f "$list"' EXIT

# scan <description of the content> <gitleaks command and its arguments>
scan() {
  what=$1
  shift
  output=$(gitleaks "$@" --no-banner --no-color --redact --verbose --exit-code 2 2>&1)
  status=$?
  if [ "$status" -eq 2 ]; then
    printf '%s\n' "$output" >&2
    fail "blocked: gitleaks found a possible secret in $what (listed above, value hidden). Remove it and try again. See docs/secrets.md."
  fi
  # gitleaks can exit 0 after the git command it runs has failed, leaving content unscanned.
  if [ "$status" -ne 0 ] || printf '%s\n' "$output" | grep -Eq ' (ERR|FTL) '; then
    printf '%s\n' "$output" >&2
    fail "blocked: gitleaks could not finish the scan (see above). See docs/secrets.md."
  fi
}

# Reads file names, prints the ones that must stay on your machine.
local_only_files() {
  LC_ALL=C awk '{
    path = tolower($0)
    name = path
    sub(/.*\//, "", name)
    env_file = name != ".env.example" && (name ~ /^\.env/ || name ~ /\.env$/)
    key_file = name ~ /\.(pem|key|p8|p12|pfx|ppk|jks|keystore|mobileprovision|provisionprofile)$/ ||
      name ~ /^(id_rsa|id_ecdsa|id_ed25519|credentials\.json)$/ ||
      name ~ /^(client_secret|service-account).*\.json$/
    template = name ~ /\.(example|template)\.[^.]+$/
    if (path == "resources/app-bootstrap.json" || path == ".claude/settings.local.json" ||
        env_file || (key_file && !template))
      print "  " $0
  }'
}

# refuse_local_only_files <description>, with NUL-separated file names in "$list"
refuse_local_only_files() {
  found=$(LC_ALL=C tr '\0' '\n' <"$list" | local_only_files | LC_ALL=C sort -u)
  [ -z "$found" ] ||
    fail "blocked: $1 would publish files that must stay on your machine:
$found
Remove them from what you are committing or pushing and try again. See docs/secrets.md."
}

# check <label> <tip> [<git log revision arguments that limit the history>]
check() {
  label=$1
  tip=$2
  shift 2

  git rev-parse --quiet --verify "$tip^{commit}" >/dev/null ||
    fail "blocked: $label does not point to a commit that can be checked."

  # Both the files in the ref and the files in each new commit: a file that was
  # added and later deleted is still part of what gets pushed.
  git ls-tree -r -z --full-tree --name-only "$tip" >"$list" ||
    fail "blocked: cannot list the files in $label."
  git log -z --format= --name-only --diff-filter=d --diff-merges=first-parent "$tip" "$@" -- >>"$list" ||
    fail "blocked: cannot read the commits in $label."

  refuse_local_only_files "$label"

  # gitleaks splits these on spaces, so there must be no empty argument. The final
  # "--" keeps a branch such as main from being read as the main/ directory.
  scan "the commits of $label" git --log-opts="--diff-merges=first-parent --no-ext-diff --no-textconv $tip${*:+ $*} --" .

  # Patches do not include commit messages, and an annotated tag has its own.
  git log --no-show-signature --encoding=UTF-8 --format='commit message:%n%B' "$tip" "$@" -- >"$list" ||
    fail "blocked: cannot read the commit messages in $label."
  object=$tip
  while [ "$(git cat-file -t "$object")" = tag ]; do
    content=$(git cat-file tag "$object") || fail "blocked: cannot read the tag message in $label."
    { echo 'tag message:' && printf '%s\n' "$content" | LC_ALL=C sed '1,/^$/d'; } >>"$list" ||
      fail "blocked: cannot read the tag message in $label."
    object=$(printf '%s\n' "$content" | LC_ALL=C sed -n '1s/^object //p')
  done
  scan "a commit or tag message of $label" stdin <"$list"
}

case ${1:-} in
  staged)
    git diff --cached --name-only -z --diff-filter=d >"$list" ||
      fail "blocked: cannot list the staged files."
    refuse_local_only_files "this commit"
    # gitleaks reads "git diff", which runs textconv filters and takes no option from
    # here to stop it, so make every configured filter pass the content through.
    git config --name-only --get-regexp '^diff\..*\.textconv$' >"$list"
    while IFS= read -r key; do
      key=$(printf '%s\n' "$key" | LC_ALL=C sed "s/'/'\\\\''/g")
      GIT_CONFIG_PARAMETERS="$GIT_CONFIG_PARAMETERS '$key'='cat'"
    done <"$list"
    scan "the staged changes" git --pre-commit --staged .
    ;;
  push)
    remote=${2:-}
    while read -r _ local_sha remote_ref remote_sha; do
      # An all-zero local id means the remote ref is being deleted.
      case $local_sha in
        *[!0]*) ;;
        *) continue ;;
      esac

      # Skip commits the remote is already known to have.
      set --
      if git cat-file -e "$remote_sha^{commit}" 2>/dev/null; then
        set -- "$remote_sha"
      fi
      if git remote | grep -Fxq -- "$remote"; then
        set -- "$@" "--remotes=$remote"
      fi
      [ "$#" -eq 0 ] || set -- --not "$@"

      check "$remote_ref" "$local_sha" "$@" </dev/null
    done
    ;;
  range)
    [ -n "${2:-}" ] || fail "range needs a commit."
    if [ -n "${3:-}" ]; then
      check "$2" "$2" --not "$3"
    else
      check "$2" "$2"
    fi
    ;;
  *)
    fail "usage: secret-guard.sh staged | push <remote> | range <tip> [<base>]"
    ;;
esac
