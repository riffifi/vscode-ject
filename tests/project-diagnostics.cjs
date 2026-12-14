const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const build = fs.mkdtempSync(path.join(os.tmpdir(), "ject-project-test-"));
let parse;
try {
  const bundle = path.join(build, "parse.cjs");
  buildSync({ entryPoints: ["src/projectDiagnostics.ts"], platform: "node", format: "cjs", outfile: bundle });
  parse = require(bundle).parseProjectDiagnostics;
} finally { fs.rmSync(build, { recursive: true, force: true }); }

test("keeps diagnostic code, help, absolute Windows path and coordinates", () => {
  const report = [
    "error[E2001]: undefined variable",
    "  help: did you mean count?",
    " --> C:\\project with spaces\\src\\entry.ject:2:7",
    "   |",
    "",
    "warning[W2001]: unused name",
    " --> /tmp/project/src/entry.ject:1:5",
    "error: aborting due to 1 previous error(s)",
  ].join("\r\n");
  assert.deepEqual(parse(report), [
    { level: "error", code: "E2001", message: "undefined variable\ndid you mean count?", file: "C:\\project with spaces\\src\\entry.ject", line: 1, column: 6 },
    { level: "warning", code: "W2001", message: "unused name", file: "/tmp/project/src/entry.ject", line: 0, column: 4 },
  ]);
});
