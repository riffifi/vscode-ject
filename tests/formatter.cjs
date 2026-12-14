const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const build = fs.mkdtempSync(path.join(os.tmpdir(), "ject-format-tests-"));
let format;
try {
  const bundle = path.join(build, "format.cjs");
  buildSync({ entryPoints: ["src/formatter.ts"], bundle: true, platform: "node", format: "cjs", outfile: bundle });
  format = require(bundle).formatJect;
} finally { fs.rmSync(build, { recursive: true, force: true }); }

const source = [
  'fn one() -> 1',
  'fn greet()',
  'print "first',
  '  second  ',
  'last"',
  'if true then',
  'print "done"',
  'else',
  'print "skipped"',
  'end',
  'end',
  'greet()',
  '',
].join('\n');

test("reindents block statements without changing multiline string contents", () => {
  const out = format(source, "  ");
  assert(out.includes('fn one() -> 1\nfn greet()\n  print "first\n  second  \nlast"'));
  assert(out.includes('\n  if true then\n    print "done"\n  else\n    print "skipped"\n  end\nend\ngreet()\n'));
  assert.equal(format(out, "  "), out);
});

test("preserves CRLF, right-hand whitespace, multiline comments and expression alignment", () => {
  const input = 'fn f()\r\n#* heading\r\n   keep me\r\n*#\r\nlet vals = [\r\n     1,\r\n  2\r\n]\r\nprint vals  \r\nend\r\n';
  const out = format(input, "\t");
  assert(out.includes('\r\n   keep me\r\n*#\r\n\tlet vals = [\r\n     1,\r\n  2\r\n]'));
  assert(out.includes('\r\n\tprint vals  \r\nend\r\n'));
  assert.equal(out.replace(/\r\n/g, "").includes("\n"), false);
});

const executable = process.env.JECT_TEST_EXECUTABLE;
test("real Ject prints the same literal and result before and after formatting", { skip: !executable }, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "ject-format-runtime-"));
  try {
    const exec = require("node:child_process").execFileSync;
    const run = text => {
      const fixture = path.join(base, "program.ject");
      fs.writeFileSync(fixture, text);
      return exec(executable, [fixture], { cwd: base, encoding: "utf8" });
    };
    assert.equal(run(source), run(format(source, "  ")));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
