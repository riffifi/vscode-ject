const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const build = fs.mkdtempSync(path.join(os.tmpdir(), "ject-scaffold-build-"));
let scaffold;
try {
  const bundle = path.join(build, "scaffold.cjs");
  buildSync({ entryPoints: ["src/projectScaffold.ts"], platform: "node", bundle: true, format: "cjs", outfile: bundle });
  scaffold = require(bundle);
} finally { fs.rmSync(build, { recursive: true, force: true }); }

test("rejects directory traversal, options and Windows device names", () => {
  for (const value of ["", "../package", "-flag", "nested/folder", "has spaces", "CON", "Com1", "nul"]) {
    assert(scaffold.invalidProjectName(value), value);
  }
  assert.equal(scaffold.invalidProjectName("my_ject-package"), undefined);
});

test("refuses an existing destination before launching the runtime", async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ject-scaffold-existing-"));
  const project = path.join(parent, "already_here");
  fs.mkdirSync(project);
  const marker = path.join(project, "keep.txt");
  fs.writeFileSync(marker, "keep me");
  try {
    await assert.rejects(() => scaffold.createScaffold({
      executable: "must-not-run", parent, name: "already_here", template: "application",
      cancellation: new AbortController().signal, onOutput: out => assert.fail(out),
    }), /already exists/);
    assert.equal(fs.readFileSync(marker, "utf8"), "keep me");
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

const executable = process.env.JECT_TEST_EXECUTABLE;
test("real Ject creates runnable app and importable library templates", { skip: !executable }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "ject-scaffold-test-"));
  const parent = path.join(base, "user's projects ; keep");
  fs.mkdirSync(parent);
  try {
    for (const [template, name, entry] of [
      ["application", "fresh_app", "src/main.ject"],
      ["library", "fresh_lib", "src/lib.ject"],
    ]) {
      const project = await scaffold.createScaffold({
        executable, parent, name, template, cancellation: new AbortController().signal, onOutput() {},
      });
      assert.equal(project, path.join(fs.realpathSync(parent), name));
      assert(fs.statSync(path.join(project, entry)).isFile());
      const manifest = fs.readFileSync(path.join(project, "Ject.toml"), "utf8");
      assert(manifest.includes(`name = "${name}"`));
      assert(manifest.includes(`entry = "${entry}"`));
      const checked = require("node:child_process").spawnSync(executable, ["check"], { cwd: project, encoding: "utf8" });
      assert.equal(checked.status, 0, checked.stderr);
    }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
