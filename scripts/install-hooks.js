// Runs after husky. Husky skips a hook that the checked-out files do not have, so
// older and orphan branches would go unchecked. A copy of the secret check is kept
// in the untracked .husky/_ folder, which stays in place when branches change.
const fs = require("fs");
const path = require("path");

const hooksDir = path.join(".husky", "_");

const hooks = {
  "pre-commit": "staged",
  "pre-push": 'push "$1"',
};

if (fs.existsSync(path.join(hooksDir, "h"))) {
  fs.copyFileSync(
    path.join(__dirname, "secret-guard.sh"),
    path.join(hooksDir, "secret-guard.sh")
  );

  for (const [name, args] of Object.entries(hooks)) {
    // husky's init.sh is where users extend PATH, which gitleaks may need.
    fs.writeFileSync(
      path.join(hooksDir, name),
      `#!/usr/bin/env sh
d=$(dirname "$0")
if [ ! -f scripts/secret-guard.sh ] || [ ! -f .husky/${name} ]; then
  i="\${XDG_CONFIG_HOME:-$HOME/.config}/husky/init.sh"
  [ -f "$i" ] && . "$i"
  sh "$d/secret-guard.sh" ${args} || exit 1
fi
. "$d/h"
`,
      { mode: 0o755 }
    );
  }
}
