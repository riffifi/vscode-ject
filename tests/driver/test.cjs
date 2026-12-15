const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vscode = require("vscode");
const base = process.env.JECT_TEST_WORKSPACE;

const waitFor = async (probe, label, timeout = 10000) => {
  const end = Date.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 70));
  } while (Date.now() < end);
  throw new Error("Timed out: " + label);
};
const read = p => fs.readFile(p, "utf8").catch(() => undefined);
const write = (p, value) => fs.writeFile(p, value);
const Ject = (p, code) => write(p, 'import "io" as io\n' + code + '\n');

async function run() {
  const results = [];
  const disposables = [];
  try {
    assert(vscode.workspace.isTrusted);
    const second = vscode.workspace.workspaceFolders[1].uri.fsPath;
    assert.equal(second, path.join(base, "second ; user's project"));
    const ext = vscode.extensions.getExtension("ject-lang.ject-vscode");
    assert.equal(ext?.packageJSON.version, process.env.JECT_TEST_VERSION);
    assert(!ext.extensionPath.includes("terminal-smoke-driver"));
    await ext.activate();
    assert((await vscode.commands.getCommands()).includes("ject.newProject"));
    const legacyReceipt = path.join(base, "legacy-managed-path.txt");
    if (process.env.JECT_TEST_INSTALL_LEGACY === "1") {
      const installed = await vscode.commands.executeCommand("ject.installManagedInterpreter");
      const expected = path.join(base, "profile", "User", "globalStorage", "ject-lang.ject-vscode", "runtime", "1.0.0", "ject");
      if (installed !== undefined) assert.equal(installed, expected);
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(second, "Ject.toml")));
      await vscode.commands.executeCommand("ject.startRepl");
      const terminal = await waitFor(() => vscode.window.terminals.find(t => t.name.includes("Ject REPL")), "published extension starts a legacy REPL");
      assert.equal(terminal.creationOptions.shellPath, expected, "the published extension selected the managed path, not the configured executable");
      assert.equal(require("node:child_process").execFileSync(expected, ["--version"], { encoding: "utf8" }).trim(),
        "ject 1.0.0");
      terminal.dispose();
      await write(legacyReceipt, expected);
      return;
    }
    const beforeUpgrade = await read(legacyReceipt);
    if (beforeUpgrade) {
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(second, "Ject.toml")));
      await vscode.commands.executeCommand("ject.startRepl");
      const legacyRepl = await waitFor(() => vscode.window.terminals.find(t => t.name.includes("Ject REPL")
        && t.creationOptions.shellPath === beforeUpgrade), "existing managed workspace still uses Ject 1.0.0 before upgrade");
      legacyRepl.dispose();
      console.log("PASS installed VSIX: upgrading the extension preserves the workspace's managed Ject 1.0.0 selection");
    }
    const importFixPath = path.join(second, "safe-imports.ject");
    const importFixSource = [
      'import {median, factorial} from "math"',
      '# Do not move this comment or any code',
      'print gcd(84, 42)',
      'print lcm(6, 7)',
      'import "io" as io # later import',
      '',
    ].join("\r\n");
    await write(importFixPath, importFixSource);
    const importFixDoc = await vscode.workspace.openTextDocument(importFixPath);
    await vscode.window.showTextDocument(importFixDoc);
    const diagnostics = vscode.languages.createDiagnosticCollection("import-test");
    disposables.push(diagnostics);
    const range = new vscode.Range(2, 0, 3, importFixDoc.lineAt(3).text.length);
    diagnostics.set(importFixDoc.uri, [
      new vscode.Diagnostic(new vscode.Range(2, 6, 2, 9), "undefined variable \`gcd\`"),
      new vscode.Diagnostic(new vscode.Range(3, 6, 3, 9), "undefined variable \`lcm\`"),
    ]);
    const batch = await waitFor(async () => {
      const actions = await vscode.commands.executeCommand("vscode.executeCodeActionProvider",
        importFixDoc.uri, range, vscode.CodeActionKind.QuickFix.value);
      return actions?.find(action => action.title === "Import all missing symbols in file");
    }, "batch import code action");
    assert(batch.edit && await vscode.workspace.applyEdit(batch.edit));
    assert.equal(importFixDoc.getText(), importFixSource.replace("median, factorial", "factorial, gcd, lcm, median"));
    await vscode.commands.executeCommand("ject.organizeImports");
    assert.equal(importFixDoc.getText(), importFixSource.replace("median, factorial", "factorial, gcd, lcm, median"));
    const unsorted = new vscode.WorkspaceEdit();
    unsorted.replace(importFixDoc.uri, importFixDoc.lineAt(0).range, 'import {median, gcd, factorial, lcm} from "math"');
    assert(await vscode.workspace.applyEdit(unsorted));
    await vscode.commands.executeCommand("ject.organizeImports");
    assert.equal(importFixDoc.getText(), importFixSource.replace("median, factorial", "factorial, gcd, lcm, median"));
    console.log("PASS installed VSIX: batch import fixes and Organize Imports preserve interleaved code and CRLF");
    if (process.env.JECT_TEST_IMPORTS_ONLY === "1") { return; }
    const active = path.join(second, "program ; user's file.ject");
    await Ject(active, 'print "RUN-live-output"\nlet name = input("Name? ")\nio.write_file("answer.txt", name)\nprint "RUN-done"');
    const doc = await vscode.workspace.openTextDocument(active);
    await vscode.window.showTextDocument(doc);
    disposables.push(vscode.tasks.onDidEndTaskProcess(event => {
      if (event.execution.task.definition.type === "ject-run") results.push(event);
    }));
    await vscode.commands.executeCommand("ject.runFile", doc.uri);
    const term = await waitFor(() => vscode.window.terminals.find(t => t.name.includes("Run Ject")), "run terminal");
    term.show();
    const copy = async marker => waitFor(async () => {
      await vscode.env.clipboard.writeText("");
      await vscode.commands.executeCommand("workbench.action.terminal.selectAll");
      await vscode.commands.executeCommand("workbench.action.terminal.copySelection");
      const content = await vscode.env.clipboard.readText();
      return content.includes(marker) ? content : undefined;
    }, "visible terminal marker " + marker);
    await copy("RUN-live-output");
    assert.equal(results.length, 0, "output should be visible before interactive input");
    term.sendText("Lev");
    await waitFor(() => read(path.join(second, "answer.txt")), "terminal stdin delivered");
    assert.equal(await read(path.join(second, "answer.txt")), "Lev");
    await waitFor(() => results[0], "run completion");
    assert.equal(results[0].exitCode, 0);
    await copy("RUN-done");
    assert.equal(await read(path.join(base, "first", "answer.txt")), undefined);
    console.log("PASS installed VSIX: literal path, second-root cwd, visible live & retained output, interactive stdin");

    const slow = path.join(second, "slow.ject");
    await Ject(slow, 'import "system" as system\nio.write_file("started.txt", "yes")\nwhile true\n    system.sleep(250)\nend');
    await vscode.commands.executeCommand("ject.runFile", vscode.Uri.file(slow));
    await waitFor(() => read(path.join(second, "started.txt")), "slow process started");
    await vscode.commands.executeCommand("ject.stopRun");
    await waitFor(() => results[1], "cancelled task ended");
    assert.notEqual(results[1].exitCode, 0);
    console.log("PASS installed VSIX: Stop terminates running Ject");

    await Ject(path.join(second, "main.ject"), 'io.write_file("project.txt", "ran")');
    await vscode.commands.executeCommand("ject.runProject");
    await waitFor(() => results[2], "project run finished");
    assert.equal(results[2].exitCode, 0);
    assert.equal(await read(path.join(second, "project.txt")), "ran");
    console.log("PASS installed VSIX: Ject Run Project");

    await vscode.commands.executeCommand("ject.startRepl");
    const repl = await waitFor(() => vscode.window.terminals.find(t => t.name.includes("Ject REPL")), "REPL terminal");
    await vscode.commands.executeCommand("ject.startRepl");
    assert.equal(vscode.window.terminals.filter(t => t.name.includes("Ject REPL")).length, 1);
    assert.deepEqual(repl.creationOptions.shellArgs, []);
    repl.sendText('let count = 41');
    repl.sendText('import "io" as io');
    repl.sendText('io.write_file("repl.txt", to_string(count + 1))');
    await waitFor(() => read(path.join(second, "repl.txt")), "REPL evaluation");
    assert.equal(await read(path.join(second, "repl.txt")), "42");
    repl.dispose();
    console.log("PASS installed VSIX: genuine persistent Ject REPL");

    async function enterIn(filename, text, line, expected, cursorColumn) {
      const file = path.join(second, filename);
      await write(file, text);
      const doc = await vscode.workspace.openTextDocument(file);
      const editor = await vscode.window.showTextDocument(doc);
      editor.options = { insertSpaces: true, tabSize: 4 };
      const at = doc.lineAt(line).range.end;
      editor.selection = new vscode.Selection(at, at);
      await vscode.commands.executeCommand("type", { text: "\n" });
      await waitFor(() => expected(doc.getText()), "editor indentation: " + filename);
      if (cursorColumn !== undefined) {
        await waitFor(() => editor.selection.active.line === line + 1 &&
          editor.selection.active.character === cursorColumn, "cursor inside generated block");
      }
    }
    await enterIn("nested.ject", "fn demo()\n    if true\nend\n", 1,
      text => text === "fn demo()\n    if true\n        \n    end\nend\n", 8);
    await enterIn("crlf.ject", "fn demo() # preserve CRLF\r\n", 0,
      text => text === "fn demo() # preserve CRLF\r\n    \r\nend\r\n", 4);
    await enterIn("try.ject", "try", 0,
      text => text === "try\n    \ncatch err\n    \nend", 4);
    await enterIn("existing.ject", "if true\n    print 1\nend\n", 0,
      text => text.split("\n").length === 5 && (text.match(/^end$/gm) ?? []).length === 1);
    console.log("PASS installed VSIX: genuine Enter edits with nested and existing blocks, CRLF and try/catch");

    const unicode = path.join(second, "unicode.ject");
    const text = 'let title = "🙂界"; print missing\n';
    await write(unicode, text);
    const uri = vscode.Uri.file(unicode);
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
    const diagnostic = await waitFor(() => vscode.languages.getDiagnostics(uri).find(d => d.code === "E2001"), "Ject language server diagnostic after emoji");
    assert.equal(diagnostic.range.start.character, text.indexOf("missing"));
    assert.equal(diagnostic.range.end.character, text.indexOf("missing") + 1);
    console.log("PASS installed VSIX: Ject 1.0.0 Unicode diagnostic ranges align in VS Code");
    const recovered = await vscode.commands.executeCommand("ject.restartLanguageServer");
    assert.equal(recovered, "running");
    const afterRestart = await waitFor(() => vscode.languages.getDiagnostics(uri).find(d => d.code === "E2001"), "diagnostics after restarting the language server");
    assert.equal(afterRestart.range.start.character, text.indexOf("missing"));
    const ed = vscode.window.activeTextEditor;
    await ed.edit(change => change.replace(new vscode.Range(0, text.indexOf("missing"), 0, text.indexOf("missing") + 7), 'title'));
    await waitFor(() => !vscode.languages.getDiagnostics(uri).some(d => d.code === "E2001"), "unsaved change clears server diagnostics");
    await write(unicode, text + "# Same stale disk error, newer file event\n");
    await new Promise(resolve => setTimeout(resolve, 700));
    assert(!vscode.languages.getDiagnostics(uri).some(d => d.code === "E2001"),
      "filesystem notifications cannot replace unsaved documents with stale disk content");
    console.log("PASS installed VSIX: restart and unsaved diagnostics survive a disk watcher event");
    const managed = await vscode.commands.executeCommand("ject.installManagedInterpreter");
    assert.equal(typeof managed, "string", "managed installer should return the verified executable path");
    assert(managed.includes(path.join("runtime", "1.0.2", "ject")));
    const bytes = await fs.readFile(managed);
    const digest = require("node:crypto").createHash("sha256").update(bytes).digest("hex");
    assert.equal(digest, "3836bd6c3cbd454081ffe8c5876efb569ba35780beb4b7a20ba37004f2d1f62c");
    if (beforeUpgrade) {
      assert.equal(require("node:crypto").createHash("sha256").update(await fs.readFile(beforeUpgrade)).digest("hex"),
        "8449c85269535df1e2f153c328ca81b31ada45b68eddbccf8bf14f255344a8bb");
    }
    const directory = vscode.workspace.workspaceFolders[1].uri.fsPath;
    assert.equal(await read(path.join(directory, "runtime", "1.0.2", "ject")), undefined);
    await vscode.commands.executeCommand("ject.startRepl");
    const newRepl = await waitFor(() => vscode.window.terminals.find(t => t.name.includes("Ject REPL") && t.creationOptions.shellPath === managed), "REPL using managed runtime");
    newRepl.sendText('import "io" as io');
    newRepl.sendText('io.write_file("managed.txt", "managed runtime")');
    await waitFor(() => read(path.join(second, "managed.txt")), "managed executable runs a real REPL");
    newRepl.dispose();
    console.log("PASS installed VSIX: explicit checksum-verified runtime install and selection");
    if (beforeUpgrade) {
      await write(path.join(base, "managed-upgrade-passed.txt"),
        "PASS: The installed VSIX kept the selected 1.0.0 runtime until explicit upgrade, then ran a real REPL with 1.0.2.\n");
    }
    const workdir = path.join(second, "work dir");
    await fs.mkdir(workdir);
    await Ject(path.join(second, "profile.ject"), 'import "system" as system\nio.write_file("argv.json", io.to_json(system.args()))');
    const config = vscode.workspace.getConfiguration("ject", vscode.Uri.file(second));
    await config.update("run.profiles", [{
      name: "Literal file arguments", mode: "file", file: "profile.ject", cwd: "work dir",
      args: ["two words", "user's value", "", "--flag"],
    }, {
      name: "Project arguments", mode: "project", cwd: "work dir", args: ["project argument"],
    }], vscode.ConfigurationTarget.WorkspaceFolder);
    await vscode.commands.executeCommand("ject.runProfile", "Literal file arguments");
    const argv = path.join(workdir, "argv.json");
    await waitFor(() => read(argv), "profile working directory and arguments");
    assert.deepEqual(JSON.parse(await read(argv)), ["two words", "user's value", "", "--flag"]);
    await waitFor(() => results[3], "profile run completed");
    assert.equal(results[3].exitCode, 0);
    await fs.unlink(argv);
    const first = path.join(base, "first", "other.ject");
    await write(first, "print 1\n");
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(first));
    await vscode.commands.executeCommand("ject.rerunProfile");
    await waitFor(() => read(argv), "profile reran in the previous root, despite switching editors");
    assert.deepEqual(JSON.parse(await read(argv)), ["two words", "user's value", "", "--flag"]);
    await waitFor(() => results[4], "rerun completed");
    assert.equal(results[4].exitCode, 0);

    await Ject(path.join(second, "main.ject"), 'import "system" as system\nio.write_file("project-args.json", io.to_json(system.args()))');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(unicode));
    await vscode.commands.executeCommand("ject.runProfile", "Project arguments");
    await waitFor(() => results[5], "project profile completed");
    assert.equal(results[5].exitCode, 0);
    const projectArgs = await read(path.join(workdir, "project-args.json"));
    assert.equal(await read(path.join(second, "project-args.json")), undefined);
    assert.deepEqual(JSON.parse(projectArgs), ["project argument"]);
    console.log("PASS installed VSIX: file and project profiles preserve cwd and literal arguments, including empty strings, and rerun across roots");
    await fs.mkdir(path.join(second, "tests"));
    await Ject(path.join(second, "tests", "suite.ject"),
      'print "Testing view output"\nio.write_file("testing-live.txt", "from Testing view")\nassert(2 + 2 == 4)');
    await vscode.commands.executeCommand("testing.refreshTests");
    await vscode.commands.executeCommand("testing.runAll");
    await waitFor(() => read(path.join(second, "testing-live.txt")), "VS Code Testing view runs the discovered package test");
    assert.equal(await read(path.join(second, "testing-live.txt")), "from Testing view");
    assert.equal(await read(path.join(first, "..", "testing-live.txt")), undefined);
    console.log("PASS installed VSIX: VS Code Testing view runs discovered Ject tests in their package");
    const entry = path.join(second, "main.ject");
    await write(entry, 'let greeting = "🙂界"; print projectMissing\n');
    await vscode.commands.executeCommand("ject.openManifest");
    assert.equal(vscode.window.activeTextEditor.document.uri.fsPath, path.join(second, "Ject.toml"));
    await vscode.commands.executeCommand("ject.checkProject");
    const entryUri = vscode.Uri.file(entry);
    const projectProblem = await waitFor(() => vscode.languages.getDiagnostics(entryUri).find(d =>
      d.source === "Ject project" && d.code === "E2001"), "package check publishes emoji-aligned diagnostics");
    assert.equal(projectProblem.range.start.character, 'let greeting = "🙂界"; print '.length);
    await write(entry, 'print "saved package is clean"\n');
    await vscode.commands.executeCommand("ject.checkProject");
    assert(!vscode.languages.getDiagnostics(entryUri).some(d => d.source === "Ject project" && d.code === "E2001"));
    console.log("PASS installed VSIX: Check Project publishes and clears disk diagnostics; Open Package Manifest navigates");
    const interactive = path.join(second, "interactive.ject");
    await write(interactive, [
      "fn twice(x)",
      "    return x * 2",
      "end",
      "let editorValue = twice(21)",
      'import "io" as io',
      'io.write_file("eval-verified.txt", to_string(editorValue))',
      "",
    ].join("\n"));
    const edit = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(interactive));
    edit.selection = new vscode.Selection(0, 0, 5, 0);
    await vscode.commands.executeCommand("ject.evaluateSelection");
    edit.selection = new vscode.Selection(5, 0, 5, 0);
    await vscode.commands.executeCommand("ject.evaluateLine");
    await waitFor(() => read(path.join(second, "eval-verified.txt")), "multiline selection and following line share REPL state");
    assert.equal(await read(path.join(second, "eval-verified.txt")), "42");
    assert.equal(vscode.window.terminals.filter(t => t.name.includes("Ject REPL") && t.exitStatus === undefined).length, 1);
    console.log("PASS installed VSIX: multiline editor selection and current line share the native REPL");
    const gitDep = path.join(base, "dependency-source");
    await fs.mkdir(path.join(gitDep, "src"), { recursive: true });
    await write(path.join(gitDep, "Ject.toml"), '[package]\nname = "desktop_dep"\nversion = "1.2.3"\nedition = "2026"\nentry = "src/lib.ject"\n');
    await write(path.join(gitDep, "src", "lib.ject"), "export const answer = 42\n");
    const exec = require("node:child_process").execFileSync;
    const runGit = (...args) => exec("git", args, { cwd: gitDep, encoding: "utf8" }).trim();
    runGit("init", "--quiet");
    runGit("add", "Ject.toml", "src/lib.ject");
    runGit("-c", "user.name=Ject Tests", "-c", "user.email=tests@example.invalid", "commit", "--quiet", "-m", "Fixture package");
    const revision = runGit("rev-parse", "HEAD");
    const url = require("node:url").pathToFileURL(gitDep).href;
    process.env.JECT_HOME = path.join(base, "deps-cache");
    exec(managed, ["add", "desktop_dep", "--git", url, "--rev", revision], { cwd: second, env: process.env });
    exec(managed, ["install", "--locked"], { cwd: second, env: process.env });
    const importPath = path.join(second, "use-dep.ject");
    await write(importPath, 'import "desktop_dep" as dep\nprint dep.answer\n');
    const importDoc = await vscode.workspace.openTextDocument(importPath);
    await vscode.window.showTextDocument(importDoc);
    const links = await vscode.commands.executeCommand("vscode.executeLinkProvider", importDoc.uri);
    const target = links?.find(link => link.target?.fsPath?.includes(path.join("git", "checkouts")));
    assert(target && target.target.fsPath.endsWith(path.join("src", "lib.ject")), "the import links to the locked Git checkout");
    assert((await read(target.target.fsPath)).includes("export const answer = 42"));
    console.log("PASS installed VSIX: package import opens an actual installed Git dependency");
    const formatting = path.join(second, "format.ject");
    const multiline = 'fn demo()\r\nprint "first\r\n  literal  \r\nlast"\r\nend\r\n';
    await write(formatting, multiline);
    const fmt = await vscode.workspace.openTextDocument(formatting);
    await vscode.window.showTextDocument(fmt);
    const edits = await vscode.commands.executeCommand("vscode.executeFormatDocumentProvider", fmt.uri,
      { tabSize: 2, insertSpaces: true });
    assert.equal(edits.length, 1);
    assert.equal(edits[0].newText, multiline.replace('print "first', '  print "first'));
    console.log("PASS installed VSIX: formatter preserves string data and CRLF while respecting tab size");









  } finally {
    for (const disposable of disposables) disposable.dispose();
  }
}
module.exports = {run};
