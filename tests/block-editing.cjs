const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSync } = require("esbuild");
const { mkdtempSync, rmSync } = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const temp = mkdtempSync(path.join(os.tmpdir(), "ject-block-test-"));
let syntax;
try {
  const outfile = path.join(temp, "block.cjs");
  buildSync({ entryPoints: ["src/blockEditing.ts"], platform: "node", format: "cjs", outfile });
  syntax = require(outfile);
} finally { rmSync(temp, { recursive: true, force: true }); }

test("recognizes complete Ject block headers without treating comments as source", () => {
  for (const header of ['fn greet(name = upper("world")) # comment', 'export fn f(x)', 'let f = fn(x)', 'if ready then', 'if flag # end', 'while working do', 'for x in xs do', 'match color', 'value.match']) {
    assert.equal(syntax.blockHeader(header), "end", header);
  }
  assert.equal(syntax.blockHeader("try # use the required catch clause"), "catch");
  assert.equal(syntax.blockHeader("#* disabled\n*#\nif valid"), "end");
});

test("ignores inline expressions, incomplete headers, block comments, and branches", () => {
  for (const header of ['fn f(x) -> x', 'fn f(x = g(', 'if ready then print 1', 'if ready then 1 else 2 end', 'for x in', 'for x in xs do f()', 'else', 'catch err', '# if ready', '#*\nif disabled', 'let x = "unterminated\nif text']) {
    assert.equal(syntax.blockHeader(header), undefined, header);
  }
  assert.equal(syntax.blockHeader('if value == "-> end #*" # comment'), "end");
});

test("keeps existing blocks intact without swallowing a nested missing closer", () => {
  const h = syntax.hasFollowingStructure;
  assert(h(["", "# note", "end # existing"], "", 4));
  assert(h(["        print x", "    end"], "    ", 4));
  assert(h(["\telse"], "    ", 4));
  assert(!h(["", "end"], "    ", 4));
  assert(!h(["", "print outside", "end"], "", 4));
});
