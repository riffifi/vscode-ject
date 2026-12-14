const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const { mkdtempSync, rmSync, mkdirSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const os = require("node:os");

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
    assert.match(source, /^https:\/\/github\.com\/riffifi\/ject\/releases\/download\/v1\.0\.0\//);
    assert(!require("node:fs").existsSync(runtime.managedPath(temp)));
  } finally { global.fetch = previous; rmSync(temp, { recursive: true, force: true }); }
});
