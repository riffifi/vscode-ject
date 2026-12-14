const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const build = fs.mkdtempSync(path.join(os.tmpdir(), "ject-profiles-test-"));
let profiles;
try {
  const outfile = path.join(build, "profiles.cjs");
  buildSync({ entryPoints: ["src/runProfiles.ts"], platform: "node", format: "cjs", outfile });
  profiles = require(outfile);
} finally { fs.rmSync(build, { recursive: true, force: true }); }

test("preserves argument boundaries and refuses duplicate names or control NULs", () => {
  const parse = profiles.parseRunProfiles;
  const args = ["two words", "user's value", "", "--flag"];
  assert.deepEqual(parse([{ name:"Example", args }])[0].args, args);
  assert.throws(() => parse([{ name:"Same" }, { name:"Same" }]), /Duplicate/);
  assert.throws(() => parse([{ name:"Example", args:["bad\0value"] }]), /args/);
  assert.throws(() => parse([{ name:"Project", mode:"project", file:"wrong.ject" }]), /file is only valid/);
});

test("profile cwd and source cannot escape the workspace, including through symlinks", async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ject-profile-path-"));
  const root = path.join(parent, "folder");
  try {
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(parent, "external.ject"), "print 0");
    fs.writeFileSync(path.join(root, "safe.ject"), "print 1");
    assert.equal(await profiles.folderPath(root, "safe.ject", "file"), path.join(root, "safe.ject"));
    await assert.rejects(() => profiles.folderPath(root, "../external.ject", "file"), /outside/);
    await assert.rejects(() => profiles.folderPath(root, path.join(parent, "external.ject"), "file"), /folder-relative/);
    if (process.platform !== "win32") {
      fs.symlinkSync(path.join(parent, "external.ject"), path.join(root, "link.ject"));
      await assert.rejects(() => profiles.folderPath(root, "link.ject", "file"), /inside/);
    }
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});
