#!/usr/bin/env bash
# Runs against the installed package in a fresh VS Code profile.
set -euo pipefail
code="$(realpath "$1")"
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
"$code" --user-data-dir "$base/profile" --extensions-dir "$base/extensions" --install-extension "$vsix"
"$code" --user-data-dir "$base/profile" --extensions-dir "$base/extensions" --list-extensions --show-versions |
  grep -Fx "ject-lang.ject-vscode@$JECT_TEST_VERSION"
xvfb-run -a timeout --kill-after=5 110 "$code" --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --skip-welcome --skip-release-notes --password-store=basic \
  --user-data-dir "$base/profile" --extensions-dir "$base/extensions" \
  --extensionDevelopmentPath "$root/driver" --extensionTestsPath "$root/driver/test.cjs" \
  "$base/smoke.code-workspace"
