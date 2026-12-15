#!/usr/bin/env bash
# Runs against the installed package in a fresh VS Code profile.
set -euo pipefail
code="$(realpath "$1")"
# bin/code is the CLI wrapper and may detach instead of waiting for tests.
desktop_code="$(realpath "$(dirname "$code")/../code")"
test -x "$desktop_code"
vsix="$(realpath "$2")"
ject="$(realpath "$3")"
root="$(cd "$(dirname "$0")" && pwd)"
export JECT_TEST_WORKSPACE="$(mktemp -d)"
trap 'rm -rf "$JECT_TEST_WORKSPACE"' EXIT
base="$JECT_TEST_WORKSPACE"
mkdir -p "$base/first" "$base/second ; user's project" "$base/profile/User" "$base/extensions"
node - "$base" "$ject" <<'NODE'
const fs = require("node:fs");
const [base, ject] = process.argv.slice(2);
fs.writeFileSync(base + "/smoke.code-workspace", JSON.stringify({
  folders: [{path:"first"}, {path:"second ; user's project"}],
  settings: {"ject.executablePath":ject, "terminal.integrated.shellIntegration.enabled":false},
}));
fs.writeFileSync(base + "/profile/User/settings.json", JSON.stringify({
  "security.workspace.trust.enabled":false,
  "telemetry.telemetryLevel":"off",
  "workbench.startupEditor":"none",
  "extensions.autoCheckUpdates":false,
}));
NODE
printf '[package]\nname = "terminal_smoke"\nversion = "0.1.0"\nedition = "2026"\nentry = "main.ject"\n' > "$base/second ; user's project/Ject.toml"
export JECT_TEST_VERSION="$(node -p 'require("./package.json").version')"
desktop() {
  xvfb-run -a timeout --kill-after=5 110 "$desktop_code" --no-sandbox --disable-gpu --disable-dev-shm-usage \
    --skip-welcome --skip-release-notes --password-store=basic \
    --user-data-dir "$base/profile" --extensions-dir "$base/extensions" \
    --extensionDevelopmentPath "$root/driver" --extensionTestsPath "$root/driver/test.cjs" \
    "$base/smoke.code-workspace"
}

# A real upgrade starts with the published extension selecting 1.0.0 in
# this workspace. Reuse the exact profile and workspace for the new VSIX.
legacy="$base/ject-vscode-0.14.1.vsix"
curl --retry 3 -fsSL "https://github.com/riffifi/vscode-ject/releases/download/v0.14.1/ject-vscode-0.14.1.vsix" -o "$legacy"
printf '%s  %s\n' 18b866a387d44adde536e8a616257ca548dae0a4d592d41d32e53d318bf00b64 "$legacy" | sha256sum --check
"$code" --user-data-dir "$base/profile" --extensions-dir "$base/extensions" --install-extension "$legacy"
# Seed the same versioned runtime and workspace setting written by 0.14.1.
# Use the release the workflow already downloaded and verified, so the test
# isolates compatibility from the older install command's network behavior.
legacy_runtime="$base/profile/User/globalStorage/ject-lang.ject-vscode/runtime/1.0.0/ject"
install -D -m 700 "$ject" "$legacy_runtime"
JECT_TEST_VERSION=0.14.1 JECT_TEST_SEED_LEGACY=1 desktop
test -s "$base/legacy-workspace-db.txt" || { echo "The legacy desktop driver did not initialize workspace storage." >&2; exit 1; }
python3 - "$base" "$legacy_runtime" <<'PYTEST'
import pathlib, sqlite3, sys
base, runtime = pathlib.Path(sys.argv[1]), sys.argv[2]
db = pathlib.Path((base / "legacy-workspace-db.txt").read_text()) / "state.vscdb"
assert db.is_file(), db
with sqlite3.connect(db) as state:
    state.execute("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)",
                  ("ject-lang.ject-vscode", '{"selectedInterpreter":"managed"}'))
(base / "legacy-managed-path.txt").write_text(runtime)
PYTEST
JECT_TEST_VERSION=0.14.1 JECT_TEST_VERIFY_LEGACY=1 desktop
test -s "$base/legacy-selection-passed.txt" || { echo "The published extension did not resolve the seeded legacy choice." >&2; exit 1; }
"$code" --user-data-dir "$base/profile" --extensions-dir "$base/extensions" --install-extension "$vsix" --force
"$code" --user-data-dir "$base/profile" --extensions-dir "$base/extensions" --list-extensions --show-versions |
  grep -Fx "ject-lang.ject-vscode@$JECT_TEST_VERSION"
desktop
test -s "$base/managed-upgrade-passed.txt" || { echo "The candidate desktop driver never completed the runtime migration." >&2; exit 1; }
cat "$base/managed-upgrade-passed.txt"
