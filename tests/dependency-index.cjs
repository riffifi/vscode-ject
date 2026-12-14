const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const build = fs.mkdtempSync(path.join(os.tmpdir(), "ject-deps-build-"));
let index;
try {
  const bundle = path.join(build, "deps.cjs");
  buildSync({ entryPoints: ["src/dependencyIndex.ts"], bundle: true, platform: "node", format: "cjs", outfile: bundle });
  index = require(bundle).indexDependencies;
} finally { fs.rmSync(build, { recursive: true, force: true }); }

function write(file, source) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, source);
}
function packageAt(root, name, body = "export const message = \"hi\"") {
  write(path.join(root, "Ject.toml"), `[package]\nname = "${name}"\nversion = "1.0.0"\nentry = "src/lib.ject"\n`);
  write(path.join(root, "src", "lib.ject"), body);
}

test("maps Git, registry and local dependencies to their actual installed source entries", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ject-deps-"));
  try {
    const root = path.join(temp, "project");
    const cache = path.join(temp, "cache");
    const rev = "a".repeat(40);
    const url = "https://example.test/team/lib#origin";
    const hash = crypto.createHash("sha256").update(url).digest("hex");
    write(path.join(root, "Ject.toml"), `[dependencies]\nlocal = {path = "./local#one"}\nremote = {git = "${url}", rev = "${rev}"}\nregistry = "1.0.0"\nmissing = "1.0.0"\n`);
    write(path.join(root, "Ject.lock"), `version = 3\n[[package]]\nname = "remote"\nversion = "1.0.0"\nsource = "git+${url}#${rev}"\n[[package]]\nname = "registry"\nversion = "1.0.0"\nsource = "registry+https://registry.example.test"\n`);
    packageAt(path.join(root, "local#one"), "local");
    packageAt(path.join(cache, "git", "checkouts", hash, rev), "remote", "export const answer = 42\nexport fn hello() -> answer\nexport let label = \"x\"");
    packageAt(path.join(cache, "registry", "src", "registry", "1.0.0"), "registry");
    const entries = Object.fromEntries(index(root, { cache }).map(item => [item.name, item]));
    assert.equal(entries.local.status, "available");
    assert.equal(entries.remote.status, "available");
    assert.deepEqual(entries.remote.exports, ["answer", "hello", "label"]);
    assert.equal(entries.registry.status, "available");
    assert.equal(entries.registry.source, "registry");
    assert.equal(entries.missing.status, "not installed");
    const isolated = Object.fromEntries(index(root, { cache, scope: root }).map(item => [item.name, item]));
    assert.equal(isolated.remote.status, "restricted");
    assert.equal(isolated.registry.status, "restricted");
    assert.equal(isolated.local.status, "available");
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test("does not offer stale locked checkouts or out-of-scope package entries", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ject-deps-guard-"));
  try {
    const root = path.join(temp, "workspace");
    const rev = "d".repeat(40);
    write(path.join(root, "Ject.toml"), `[dependencies]\nremote = {git = "https://example.test/lib", rev = "${rev}"}\nexternal = {path = "../external"}\n`);
    write(path.join(root, "Ject.lock"), `version = 3\n[[package]]\nname = "remote"\nversion = "1.0.0"\nsource = "git+https://example.test/lib#${"f".repeat(40)}"\n`);
    packageAt(path.join(temp, "external"), "external");
    const scope = Object.fromEntries(index(root, { scope: root }).map(item => [item.name, item]));
    assert.equal(scope.external.status, "restricted");
    assert.equal(scope.external.entry, undefined);
    const trusted = Object.fromEntries(index(root).map(item => [item.name, item]));
    assert.equal(trusted.remote.status, "lock mismatch");
    assert.equal(trusted.remote.entry, undefined);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
