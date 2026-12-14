const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const { mkdtempSync, rmSync } = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const temp = mkdtempSync(path.join(os.tmpdir(), "ject-cols-test-"));
let positions;
try {
  const outfile = path.join(temp, "positions.cjs");
  buildSync({ entryPoints: ["src/diagnosticPositions.ts"], platform: "node", format: "cjs", outfile });
  positions = require(outfile);
} finally { rmSync(temp, { recursive: true, force: true }); }

test("Ject scalar columns become VS Code UTF-16 columns without splitting a pair", () => {
  const convert = positions.scalarColumnToUtf16;
  const line = "A🙂界B";
  assert.deepEqual([0, 1, 2, 3, 4, 99].map(col => convert(line, col)), [0, 1, 3, 4, 5, 5]);
  assert.equal(convert("A\u0301B", 2), 2);
});

test("the compatibility adapter only applies to the verified release", () => {
  const needsAdapter = positions.needsScalarDiagnosticAdapter;
  assert(needsAdapter("ject 1.0.0\n"));
  assert(!needsAdapter("ject 1.0.0-dev\n"));
  assert(!needsAdapter("ject 1.0.1\n"));
});
