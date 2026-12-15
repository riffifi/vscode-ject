const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

const temp = mkdtempSync(path.join(os.tmpdir(), "ject-managed-tests-"));
let runtime;
try {
  const outfile = path.join(temp, "runtime.cjs");
  buildSync({ entryPoints: ["src/managedRuntime.ts"], platform: "node", format: "cjs", outfile });
  runtime = require(outfile);
} finally { rmSync(temp, { recursive: true, force: true }); }

test("only known platform assets are selected", () => {
  assert.equal(runtime.runtimeAsset("win32", "x64").filename, "ject-x86_64-pc-windows-msvc.exe");
  assert.equal(runtime.runtimeAsset("linux", "arm64").filename, "ject-aarch64-unknown-linux-gnu");
  assert.equal(runtime.runtimeAsset("darwin", "arm64").filename, "ject-aarch64-apple-darwin");
  assert.equal(runtime.runtimeAsset("win32", "arm64").filename, "ject-aarch64-pc-windows-msvc.exe");
  assert.equal(runtime.runtimeAsset("win32", "arm64", "1.0.0"), undefined);
  assert.equal(runtime.runtimeAsset("freebsd", "x64"), undefined);
});

test("refuses a corrupted existing managed executable rather than activating it", async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), "ject-managed-corrupt-"));
  try {
    const target = runtime.managedPath(temp);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, "unexpected file");
    await assert.rejects(() => runtime.installManagedRuntime(temp, new AbortController().signal), /published checksum/);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test("rejects a mismatched download without creating any executable", async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), "ject-managed-download-"));
  const previous = global.fetch;
  try {
    let source;
    global.fetch = async url => {
      source = url;
      return new Response("not a Ject executable", { status: 200 });
    };
    await assert.rejects(() => runtime.installManagedRuntime(temp, new AbortController().signal), /published checksum/);
    assert.match(source, /^https:\/\/github\.com\/riffifi\/ject\/releases\/download\/v1\.0\.3\//);
    assert(!require("node:fs").existsSync(runtime.managedPath(temp)));
  } finally { global.fetch = previous; rmSync(temp, { recursive: true, force: true }); }
});

function seedExecutable(storage, version, bytes) {
  const target = runtime.managedPath(storage, version);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, bytes, { mode: 0o700 });
  return target;
}

test("legacy and explicit interpreter selections survive a new version in shared storage", () => {
  const storage = mkdtempSync(path.join(os.tmpdir(), "ject-managed-selection-"));
  try {
    assert.equal(runtime.findManagedExecutable(storage), undefined);
    const old = seedExecutable(storage, "1.0.0", "previous install");
    assert.deepEqual(runtime.findManagedExecutable(storage, "managed"), { version: "1.0.0", executable: old });
    assert.equal(runtime.findManagedExecutable(storage, "1.0.3"), undefined);
    assert.equal(runtime.findManagedExecutable(storage, "../unknown"), undefined);
    const previous = seedExecutable(storage, "1.0.2", "intermediate install");
    assert.equal(runtime.findManagedExecutable(storage).executable, previous);
    const current = seedExecutable(storage, "1.0.3", "new install");
    assert.equal(runtime.findManagedExecutable(storage, "1.0.2").executable, previous);
    assert.deepEqual(runtime.findManagedExecutable(storage), { version: "1.0.3", executable: current });
    assert.deepEqual(runtime.findManagedExecutable(storage, "managed"), { version: "1.0.0", executable: old });
    assert.deepEqual(runtime.findManagedExecutable(storage, "1.0.0"), { version: "1.0.0", executable: old });
    assert.deepEqual(runtime.findManagedExecutable(storage, "1.0.3"), { version: "1.0.3", executable: current });
    assert.equal(readFileSync(old, "utf8"), "previous install");
  } finally { rmSync(storage, { recursive: true, force: true }); }
});

test("rejected and cancelled upgrades leave a working legacy installation untouched", async () => {
  const storage = mkdtempSync(path.join(os.tmpdir(), "ject-managed-upgrade-"));
  const previous = global.fetch;
  try {
    const old = seedExecutable(storage, "1.0.0", "previous install");
    global.fetch = async () => new Response("wrong bytes");
    await assert.rejects(() => runtime.installManagedRuntime(storage, new AbortController().signal), /published checksum/);
    const abort = new AbortController();
    abort.abort();
    global.fetch = async () => { assert.fail("cancelled upgrade downloaded a file"); };
    await assert.rejects(() => runtime.installManagedRuntime(storage, abort.signal), { name: "AbortError" });
    assert.equal(runtime.findManagedExecutable(storage, "managed").executable, old);
    assert.equal(runtime.findManagedExecutable(storage, "1.0.3"), undefined);
    assert.equal(readFileSync(old, "utf8"), "previous install");
  } finally { global.fetch = previous; rmSync(storage, { recursive: true, force: true }); }
});

const oldRelease = process.env.JECT_TEST_LEGACY_RUNTIME;
const newRelease = process.env.JECT_TEST_MANAGED_RUNTIME;
test("fresh install and legacy upgrade run real release executables", {
  skip: !oldRelease || !newRelease,
}, async () => {
  const storage = mkdtempSync(path.join(os.tmpdir(), "ject-managed-real-"));
  const fresh = path.join(storage, "fresh");
  const upgrade = path.join(storage, "upgrade");
  const previous = global.fetch;
  let downloads = 0;
  try {
    const bytes = readFileSync(newRelease);
    global.fetch = async url => {
      assert.equal(url, `https://github.com/riffifi/ject/releases/download/v1.0.3/${runtime.runtimeAsset().filename}`);
      downloads++;
      return new Response(bytes);
    };
    const installed = await runtime.installManagedRuntime(fresh, new AbortController().signal);
    assert.equal(execFileSync(installed, ["--version"], { encoding: "utf8" }).trim(), "ject 1.0.3");
    assert.equal(runtime.findManagedExecutable(fresh).executable, installed);

    const legacy = seedExecutable(upgrade, "1.0.0", readFileSync(oldRelease));
    assert.equal(execFileSync(runtime.findManagedExecutable(upgrade, "managed").executable,
      ["--version"], { encoding: "utf8" }).trim(), "ject 1.0.0");
    const updated = await runtime.installManagedRuntime(upgrade, new AbortController().signal);
    assert.equal(execFileSync(updated, ["--version"], { encoding: "utf8" }).trim(), "ject 1.0.3");
    assert.equal(runtime.findManagedExecutable(upgrade, "managed").executable, legacy);
    assert.equal(runtime.findManagedExecutable(upgrade, "1.0.3").executable, updated);
    assert.equal(await runtime.installManagedRuntime(upgrade, new AbortController().signal), updated);
    assert.equal(downloads, 2, "a verified runtime is reused without a second download");
  } finally { global.fetch = previous; rmSync(storage, { recursive: true, force: true }); }
});
