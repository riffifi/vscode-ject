const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { build } = require("esbuild");
const { promisify } = require("node:util");
const execFile = promisify(require("node:child_process").execFile);
const { downloadAndUnzipVSCode, runTests, runVSCodeCommand } = require("@vscode/test-electron");

const vscodeVersion = "1.109.5";

async function smoke() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "ject-desktop-"));
  const base = await fs.realpath(temp);
  try {
    const driver = path.join(__dirname, "driver");
    const profile = path.join(base, "profile");
    const extensions = path.join(base, "extensions");
    const workspace = path.join(base, "smoke.code-workspace");
    const first = path.join(base, "first");
    const second = path.join(base, "second ; user's project");
    await Promise.all([first, second, path.join(profile, "User"), extensions].map(p => fs.mkdir(p, { recursive: true })));
    const helper = path.join(base, "managed.cjs");
    await build({ entryPoints: [path.join(__dirname, "../src/managedRuntime.ts")], platform: "node", format: "cjs", outfile: helper });
    const runtime = require(helper);
    const asset = runtime.runtimeAsset();
    assert(asset, `No managed runtime for ${process.platform} ${process.arch}`);
    const ject = await runtime.installManagedRuntime(path.join(base, "reference-runtime"), AbortSignal.timeout(90_000));
    await fs.writeFile(workspace, JSON.stringify({
      folders: [{ path: path.relative(base, first) }, { path: path.relative(base, second) }],
      settings: { "ject.executablePath": ject, "terminal.integrated.shellIntegration.enabled": false },
    }));
    await fs.writeFile(path.join(profile, "User", "settings.json"), JSON.stringify({
      "security.workspace.trust.enabled": false, "telemetry.telemetryLevel": "off",
      "workbench.startupEditor": "none", "extensions.autoCheckUpdates": false,
    }));
    await fs.writeFile(path.join(second, "Ject.toml"),
      '[package]\nname = "terminal_smoke"\nversion = "0.1.0"\nedition = "2026"\nentry = "main.ject"\n');
    const version = require("../package.json").version;
    const vsix = path.resolve(process.argv[2] ?? `dist/ject-vscode-${version}.vsix`);
    const cachePath = path.join(base, "vscode-cache");
    const download = { version: vscodeVersion, cachePath };
    const vscodeExecutablePath = await downloadAndUnzipVSCode(download);
    const profileArgs = ["--user-data-dir", profile, "--extensions-dir", extensions];
    const cli = args => {
      if (process.platform !== "win32") { return runVSCodeCommand([...profileArgs, ...args], download); }
      // Equivalent to the code.cmd launcher, but without cmd.exe argument parsing.
      const script = path.join(path.dirname(vscodeExecutablePath), "resources", "app", "out", "cli.js");
      return execFile(vscodeExecutablePath, [script, ...profileArgs, ...args], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true,
      });
    };
    await cli(["--install-extension", vsix]);
    const { stdout } = await cli(["--list-extensions", "--show-versions"]);
    assert(stdout.split(/\r?\n/).includes(`ject-lang.ject-vscode@${version}`), "VSIX is installed in the isolated profile");
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: driver,
      extensionTestsPath: path.join(driver, "test.cjs"),
      extensionTestsEnv: { JECT_TEST_WORKSPACE: base, JECT_TEST_VERSION: version, JECT_TEST_MANAGED_SHA: asset.sha256 },
      launchArgs: [workspace, ...profileArgs, "--skip-welcome", "--skip-release-notes", "--disable-gpu", "--password-store=basic"],
    });
  } finally { await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 }); }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
