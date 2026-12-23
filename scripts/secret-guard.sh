#!/bin/sh
# Checks commits, pushes and packaged apps for secrets. Run by the clone's Git hooks,
# by CI and by the packaging step (check-packaged.js).
#
#   secret-guard.sh staged                 scan the staged changes
#   secret-guard.sh push <remote>          check the refs git lists on pre-push stdin
#   secret-guard.sh range <tip> [<base>]   check <tip> and its commits after <base>
#   secret-guard.sh packaged <folder> <names>
#       check a packaged app whose files are numbered in <folder>. Line n of <names>
#       is the original name of file n.
set -u

# Scan the original objects, which are what a push sends. The settings give plain
# diffs that include the first commit of a history.
export GIT_NO_REPLACE_OBJECTS=1
export GIT_CONFIG_PARAMETERS="${GIT_CONFIG_PARAMETERS:+$GIT_CONFIG_PARAMETERS }'color.diff=false' 'log.showroot=true'"

fail() {
  echo "secret-guard: $*" >&2
  exit 1
}

command -v gitleaks >/dev/null 2>&1 ||
  fail "gitleaks is not installed, so nothing could be checked. Install it (macOS: brew install gitleaks) and try again. See docs/secrets.md."

# The scanner rules sit beside this script, in the repository and in the clone.
here=$(CDPATH='' cd "$(dirname "$0")" && pwd) || fail "cannot find the scanner rules."

if [ "${1:-}" = packaged ]; then
  root=${2:-}
  names=${3:-}
  [ -d "$root" ] && [ -s "$names" ] || fail "packaged needs a folder and a list of names."
else
  root=$(git rev-parse --show-toplevel) || fail "not inside a git repository."
fi
cd "$root" || fail "cannot open $root."

list=$(mktemp) || fail "cannot create a temporary file."
trap 'rm -f "$list"' EXIT

# scan <description of the content> <gitleaks command and its arguments>
scan() {
  what=$1
  shift
  output=$(gitleaks "$@" --config "$here/gitleaks.toml" --no-banner --no-color --redact --verbose --exit-code 2 2>&1)
  status=$?
  [ -z "${names:-}" ] || output=$(printf '%s\n' "$output" | original_names)
  if [ "$status" -eq 2 ]; then
    printf '%s\n' "$output" >&2
    fail "blocked: gitleaks found a possible secret in $what (listed above, value hidden). Remove it and try again. See docs/secrets.md."
  fi
  # A scan is complete only if gitleaks exits 0 and logs no error.
  if [ "$status" -ne 0 ] || printf '%s\n' "$output" | grep -Eq ' (ERR|FTL) '; then
    printf '%s\n' "$output" >&2
    fail "blocked: gitleaks could not finish the scan (see above). See docs/secrets.md."
  fi
}

# Reads a scan report on numbered files, prints it with their original names.
original_names() {
  LC_ALL=C awk -v names="$names" '
    BEGIN { while ((getline line < names) > 0) name[++count] = line }
    /^File: / { number = $2; sub(/.*[\/\\]/, "", number); $0 = "File:        " name[number] }
    /^Fingerprint: / { next }
    { print }'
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
    if (name == "app-bootstrap.json" || path == ".claude/settings.local.json" ||
        env_file || key_file)
      print "  " $0
  }'
}

# refuse_local_only_files <description>, with NUL-separated file names in "$list"
refuse_local_only_files() {
  found=$(LC_ALL=C tr '\0' '\n' <"$list" | local_only_files | LC_ALL=C sort -u)
  [ -z "$found" ] ||
    fail "blocked: $1 would publish files that must stay on your machine:
$found
Remove them and try again. See docs/secrets.md."
}

# check <label> <tip> [<git log revision arguments that limit the history>]
check() {
  label=$1
  tip=$2
  shift 2

  git rev-parse --quiet --verify "$tip^{commit}" >/dev/null ||
    fail "blocked: $label does not point to a commit that can be checked."

  # Check the files in the ref and the files in each new commit.
  git ls-tree -r -z --full-tree --name-only "$tip" >"$list" ||
    fail "blocked: cannot list the files in $label."
  git log -z --format= --name-only --diff-filter=d --diff-merges=first-parent "$tip" "$@" -- >>"$list" ||
    fail "blocked: cannot read the commits in $label."

  refuse_local_only_files "$label"

  # gitleaks splits these on spaces, so pass no empty argument. The final "--"
  # reads <tip> as a revision even when a directory has the same name.
  scan "the commits of $label" git --log-opts="--diff-merges=first-parent --no-ext-diff --no-textconv $tip${*:+ $*} --" .

  # Check commit messages and annotated tag messages.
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
    # Scan file content as staged: set every textconv filter that gitleaks' "git diff"
    # may run to pass content through.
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
  packaged)
    LC_ALL=C tr '\n' '\0' <"$names" >"$list" || fail "blocked: cannot list the packaged files."
    refuse_local_only_files "the packaged app"
    # Allow comments are meant for source files that people review.
    scan "the packaged app" dir --ignore-gitleaks-allow .
    ;;
  *)
    fail "usage: secret-guard.sh staged | push <remote> | range <tip> [<base>] | packaged <folder> <names>"
    ;;
esac
