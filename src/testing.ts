import * as path from "path";
import * as vscode from "vscode";
import { requireWorkspaceTrust, resolveJectExecutable } from "./jectExec";
import { findProjectRoot } from "./packages";
import { executeTestProcess, failureLocation } from "./testProcess";

export function isJectTestFile(uri: vscode.Uri, workspaceRoot?: string): boolean {
  const basename = path.basename(uri.fsPath);
  const local = workspaceRoot ? path.relative(workspaceRoot, uri.fsPath) : basename;
  const inTestsDirectory = path.dirname(local).split(path.sep).includes("tests");
  return /\.(ject|jt)$/.test(basename) && (inTestsDirectory || /_test\.(ject|jt)$/.test(basename) || /^test_/.test(basename));
}

export function registerJectTesting(context: vscode.ExtensionContext) {
  const controller = vscode.tests.createTestController("ject", "Ject");
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const groups = new Map<string, vscode.TestItem>();
  const leaves = new Map<string, vscode.TestItem>();
  context.subscriptions.push(controller, { dispose() {
    disposed = true;
    clearTimeout(timer);
    groups.clear();
    leaves.clear();
  } });

  async function scanWorkspace(): Promise<void> {
    const scan = ++generation;
    const files = await vscode.workspace.findFiles("**/*.{ject,jt}", "**/{node_modules,.git,target,.ject}/**", 8000);
    if (disposed || generation !== scan) { return; }
    const next = new Map<string, { group: vscode.TestItem; children: vscode.TestItem[] }>();
    const live = new Set<string>();
    for (const uri of files) {
      if (uri.scheme !== "file") { continue; }
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (!folder || !isJectTestFile(uri, folder.uri.fsPath)) { continue; }
      const project = findProjectRoot(uri.fsPath);
      const projectUri = project && vscode.Uri.file(project);
      const root = projectUri && vscode.workspace.getWorkspaceFolder(projectUri)?.uri.toString() === folder.uri.toString()
        ? projectUri.fsPath : folder.uri.fsPath;
      const groupUri = vscode.Uri.file(root);
      const groupId = "project:" + groupUri.toString();
      const entry = next.get(groupId) ?? {
        group: groups.get(groupId) ?? controller.createTestItem(groupId,
          root === folder.uri.fsPath ? folder.name : `${folder.name}/${path.relative(folder.uri.fsPath, root)}`, groupUri),
        children: [],
      };
      const id = uri.toString();
      const item = leaves.get(id) ?? controller.createTestItem(id, path.relative(root, uri.fsPath), uri);
      entry.children.push(item);
      leaves.set(id, item);
      live.add(id);
      next.set(groupId, entry);
    }
    for (const id of leaves.keys()) { if (!live.has(id)) { leaves.delete(id); } }
    groups.clear();
    for (const [id, entry] of next) {
      entry.group.children.replace(entry.children.sort((a, b) => a.label.localeCompare(b.label)));
      groups.set(id, entry.group);
    }
    controller.items.replace([...groups.values()].sort((a, b) => a.label.localeCompare(b.label)));
  }

  function queueScan() {
    clearTimeout(timer);
    timer = setTimeout(() => { void scanWorkspace().catch(console.error); }, 180);
  }

  controller.refreshHandler = () => scanWorkspace();
  const watcher = vscode.workspace.createFileSystemWatcher("**/{*.ject,*.jt,Ject.toml}", false, true, false);
  context.subscriptions.push(watcher, watcher.onDidCreate(queueScan), watcher.onDidDelete(queueScan),
    vscode.workspace.onDidChangeWorkspaceFolders(queueScan));
  void scanWorkspace().catch(console.error);

  const run = async (request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> => {
    const runInstance = controller.createTestRun(request);
    const queue = new Map<string, vscode.TestItem>();
    const excluded = new Set((request.exclude ?? []).map(item => item.id));
    const collect = (item: vscode.TestItem): void => {
      if (excluded.has(item.id)) { return; }
      if (item.children.size) { item.children.forEach(collect); }
      else if (leaves.has(item.id)) { queue.set(item.id, item); }
    };
    if (request.include) { request.include.forEach(collect); }
    else { controller.items.forEach(collect); }

    const abort = new AbortController();
    const cancellation = token.onCancellationRequested(() => abort.abort());
    if (token.isCancellationRequested) { abort.abort(); }
    const trusted = requireWorkspaceTrust();
    try {
      for (const item of queue.values()) { runInstance.enqueued(item); }
      for (const item of queue.values()) {
        if (!trusted || abort.signal.aborted || !item.uri) { runInstance.skipped(item); continue; }
        const started = Date.now();
        runInstance.started(item);
        const uri = item.uri;
        try {
          const executable = await resolveJectExecutable(uri);
          const cwd = findProjectRoot(uri.fsPath) ?? path.dirname(uri.fsPath);
          let previousEndedWithCR = false;
          const result = await executeTestProcess({
            executable, args: ["--test", uri.fsPath], cwd, signal: abort.signal, timeoutMs: 120_000,
            onOutput(chunk) {
              // Preserve existing CRLF and handle CRLF split across two stdio chunks.
              const oldCR = previousEndedWithCR;
              previousEndedWithCR = chunk.endsWith("\r");
              const formatted = chunk.replace(/(?<!\r)\n/g, "\r\n");
              runInstance.appendOutput(oldCR && formatted.startsWith("\r\n") ? formatted.slice(1) : formatted, undefined, item);
            },
          });
          const duration = Date.now() - started;
          if (result.interrupted === "cancelled") { runInstance.skipped(item); }
          else if (result.exitCode === 0 && !result.interrupted && !result.error) { runInstance.passed(item, duration); }
          else {
            const detail = result.interrupted === "timeout" ? "Ject test timed out after 120 seconds."
              : result.error ?? `Ject test exited with code ${result.exitCode ?? "unknown"}.`;
            const message = new vscode.TestMessage(result.output ? `${detail}\n\n${result.output}` : detail);
            const location = failureLocation(result.output);
            if (location && location.line >= 0 && location.column >= 0 &&
                path.resolve(cwd, location.filename) === path.resolve(uri.fsPath)) {
              message.location = new vscode.Location(uri, new vscode.Position(location.line, location.column));
            }
            runInstance.failed(item, message, duration);
          }
        } catch (error) {
          runInstance.failed(item, new vscode.TestMessage(error instanceof Error ? error.message : String(error)), Date.now() - started);
        }
      }
    } finally { cancellation.dispose(); runInstance.end(); }
  };

  context.subscriptions.push(controller.createRunProfile("Run tests", vscode.TestRunProfileKind.Run, run, true));
}
