const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const build = fs.mkdtempSync(path.join(os.tmpdir(), "ject-import-tests-"));
let planAutoImports, planOrganizeImports;
try {
  const bundle = path.join(build, "imports.cjs");
  buildSync({ entryPoints: ["src/importEdits.ts"], bundle: true, platform: "node", format: "cjs", outfile: bundle });
  ({ planAutoImports, planOrganizeImports } = require(bundle));
} finally { fs.rmSync(build, { recursive: true, force: true }); }

function apply(source, edits) {
  let boundary = source.length;
  for (const { start, end, text } of [...edits].sort((a, b) => b.start - a.start)) {
    assert(start >= 0 && end <= boundary && start <= end, "edits must not overlap");
    source = source.slice(0, start) + text + source.slice(end);
    boundary = start;
  }
  return source;
}

test("batch import additions preserve executable code, comments, and later imports byte for byte", () => {
  const body = [
    "# keep this documentation",
    'print "middle 🪕"',
    'import {after} from "./late.ject" # keep this too',
    "fn work()",
    '    import {inside} from "./inside.ject"',
    "    return inside",
    "end",
  ].join("\r\n");
  const source = '#!/usr/bin/env ject\r\nimport {gamma} from "math"\r\n' + body;
  const requested = new Map([["gcd", "math"], ["lcm", "math"], ["read", "fs"]]);
  const edits = planAutoImports(source, requested);
  const out = apply(source, edits);
  assert.equal(out, '#!/usr/bin/env ject\r\nimport {gamma, gcd, lcm} from "math"\r\nimport {read} from "fs"\r\n' + body);
  assert.deepEqual(planAutoImports(out, requested), []);
});

test("organizing normalizes supported lists without removing modules or crossing any statement", () => {
  const tail = [
    'print "🎵"',
    'import {z, a} from "./later.ject"',
    '#*',
    'import {c, b} from "./not-code.ject"',
    '*#',
    'let s = "start',
    'import "not-code"',
    'end"',
    '',
  ].join("\r\n");
  const header = 'import {second, first} from "./side-effect.ject"\r\n# useful note\r\nimport "./initialize.ject" as unused\r\n';
  const source = header + tail;
  const edits = planOrganizeImports(source);
  assert.equal(edits.length, 1);
  const result = apply(source, edits);
  assert.equal(result, header.replace("second, first", "first, second") + tail);
  assert.deepEqual(planOrganizeImports(result), []);
});

test("auto-import never edits a multiline or indented statement or inserts inside a comment", () => {
  const source = '#!/usr/bin/env ject\n#* description\nimport {z, a} from "fake"\n*#\nfn f()\n    import "other"\nend';
  const out = apply(source, planAutoImports(source, new Map([["sqrt", "math"]])));
  assert.equal(out, source.replace("#* description", 'import {sqrt} from "math"\n#* description'));
  assert.deepEqual(planOrganizeImports(source), []);
});

test("single and batch insertion handle final lines without a newline and skip already visible imports", () => {
  const source = 'import "math"\r\nimport "fs" as files';
  const requested = new Map([["sqrt", "math"], ["read_text", "fs"]]);
  assert.equal(apply(source, planAutoImports(source, requested)), source + '\r\nimport {read_text} from "fs"\r\n');
  assert.equal(apply("# comment", planAutoImports("# comment", new Map([["sqrt", "math"]]))), '# comment\nimport {sqrt} from "math"\n');
});

const executable = process.env.JECT_TEST_EXECUTABLE;
test("real Ject preserves module initialization order and output after organizing", { skip: !executable }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ject-import-runtime-"));
  const exec = require("node:child_process").execFileSync;
  const source = [
    'import {b, a} from "./first.ject"',
    'print a + b',
    'import "./last.ject" as unused',
    'print "end"',
    "",
  ].join("\n");
  try {
    fs.writeFileSync(path.join(root, "first.ject"), 'print "first module"\nexport const a = 40\nexport const b = 2\n');
    fs.writeFileSync(path.join(root, "last.ject"), 'print "last module"\nexport const x = 1\n');
    const run = text => {
      const file = path.join(root, "main.ject");
      fs.writeFileSync(file, text);
      return exec(executable, [file], { cwd: root, encoding: "utf8" }).replace(/\r\n/g, "\n");
    };
    const before = run(source);
    assert.equal(before, "first module\n42\nlast module\nend\n");
    assert.equal(run(apply(source, planOrganizeImports(source))), before);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
