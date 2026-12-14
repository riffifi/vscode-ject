const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const build = fs.mkdtempSync(path.join(os.tmpdir(), "ject-repl-input-"));
let prepare;
try {
  const bundle = path.join(build, "input.cjs");
  buildSync({ entryPoints: ["src/replInput.ts"], platform: "node", format: "cjs", outfile: bundle });
  prepare = require(bundle).replInput;
} finally { fs.rmSync(build, { recursive: true, force: true }); }

test("preserves multiline code indentation and normalizes CRLF", () => {
  assert.equal(prepare("fn twice(x)\r\n\treturn x * 2\r\nend\r\n"), "fn twice(x)\n\treturn x * 2\nend");
  assert.equal(prepare('print "🙂"'), 'print "🙂"');
});

test("rejects empty, oversized and control-character raw terminal input", () => {
  assert.throws(() => prepare("\n\t "), /Select some/);
  assert.throws(() => prepare("🙂".repeat(17000)), /too large/);
  assert.throws(() => prepare("print 1\x03"), /control characters/);
  assert.throws(() => prepare("print 1\x1b[200~"), /control characters/);
});
