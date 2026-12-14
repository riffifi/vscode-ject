const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const build = fs.mkdtempSync(path.join(os.tmpdir(), "ject-test-process-"));
let runtime;
try {
  const outfile = path.join(build, "process.cjs");
  buildSync({ entryPoints: ["src/testProcess.ts"], platform: "node", format: "cjs", outfile });
  runtime = require(outfile);
} finally { fs.rmSync(build, { recursive: true, force: true }); }

function run(source, controller, onOutput = () => {}, timeoutMs = 5000) {
  return runtime.executeTestProcess({ executable: process.execPath, args: ["-e", source], cwd: os.tmpdir(),
    signal: controller.signal, timeoutMs, onOutput });
}

test("test stdout arrives before the process exits, which allows cancellation from the runner", async () => {
  const ctrl = new AbortController();
  const result = await run('console.log("waiting"); setInterval(() => {}, 1000)', ctrl, chunk => {
    if (chunk.includes("waiting")) { ctrl.abort(); }
  });
  assert.equal(result.interrupted, "cancelled");
  assert.match(result.output, /waiting/);
});

test("collects completed failures and locates Ject source spans", async () => {
  const result = await run('console.error("error[E3999]: invalid value\\n --> C:/my folder/test.ject:3:8"); process.exitCode = 1;',
     new AbortController());
  assert.equal(result.exitCode, 1);
  assert.deepEqual(runtime.failureLocation(result.output), { filename: "C:/my folder/test.ject", line: 2, column: 7 });
});

test("returns a timeout instead of buffering a stalled test indefinitely", async () => {
  const result = await run('setInterval(() => {}, 1000)', new AbortController(), undefined, 80);
  assert.equal(result.interrupted, "timeout");
});

test("an already cancelled test never starts", async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  const result = await run('console.log("unexpected")', ctrl, output => assert.fail(output));
  assert.equal(result.interrupted, "cancelled");
  assert.equal(result.output, "");
});
