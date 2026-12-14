import { randomUUID } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { requireWorkspaceTrust, resolveJectExecutable, workspaceRoot } from "./jectExec";
import { findProjectRoot } from "./packages";

interface Job {
  id: string;
  execution?: vscode.TaskExecution;
  cleanup?: () => Promise<void>;
  stopRequested?: boolean;
}

export function registerRunCommands(context: vscode.ExtensionContext) {
  let job: Job | undefined;
  const savedForManualRun = new Set<string>();
  const repls = new Map<string, vscode.Terminal>();

  function clear(expected: Job) {
    if (job === expected) {
      job = undefined;
      void vscode.commands.executeCommand("setContext", "ject.isRunning", false);
    }
    void expected.cleanup?.().catch(console.error);
  }

  function runDirectory(uri?: vscode.Uri): string | undefined {
    if (uri?.scheme !== "file") { return workspaceRoot(uri); }
    return findProjectRoot(uri.fsPath) ?? path.dirname(uri.fsPath);
  }

  async function launch(uri: vscode.Uri | undefined, args: string[], cwd: string | undefined, cleanup?: Job["cleanup"]) {
    if (job) {
      await cleanup?.();
      void vscode.window.showInformationMessage("A Ject program is already running. Stop it before running another.");
      return;
    }
    const current: Job = { id: randomUUID(), cleanup };
    job = current;
    try {
      const executable = await resolveJectExecutable(uri);
      if (current.stopRequested) { clear(current); return; }
      const scope = uri && vscode.workspace.getWorkspaceFolder(uri) ||
        (vscode.workspace.workspaceFolders?.length ? vscode.TaskScope.Workspace : vscode.TaskScope.Global);
      const task = new vscode.Task(
        { type: "ject-run", session: current.id },
        scope,
        "Run Ject",
        "Ject",
        new vscode.ProcessExecution(executable, args, { cwd }),
        [],
      );
      task.presentationOptions = {
        echo: true, reveal: vscode.TaskRevealKind.Always, focus: false,
        panel: vscode.TaskPanelKind.Shared, clear: false, close: false,
      };
      void vscode.commands.executeCommand("setContext", "ject.isRunning", true);
      current.execution = await vscode.tasks.executeTask(task);
      if (current.stopRequested) { current.execution.terminate(); }
    } catch (error) {
      clear(current);
      void vscode.window.showErrorMessage(`Could not start Ject: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function runFile(uri?: vscode.Uri, saved = false) {
    if (!requireWorkspaceTrust()) { return; }
    let document = uri ? await vscode.workspace.openTextDocument(uri) : vscode.window.activeTextEditor?.document;
    if (!document || document.languageId !== "ject") {
      void vscode.window.showWarningMessage("Open a Ject source file first.");
      return;
    }
    if (document.isUntitled) {
      void vscode.window.showWarningMessage("Save the Ject file before running it.");
      return;
    }
    if (document.uri.scheme !== "file") {
      void vscode.window.showWarningMessage("Ject runs files saved on the extension host, not virtual documents.");
      return;
    }
    if (!saved && document.isDirty) {
      const key = document.uri.toString();
      savedForManualRun.add(key);
      try {
        if (!await document.save() || document.isDirty) {
          void vscode.window.showWarningMessage("Ject did not run because the file was not saved.");
          return;
        }
      } finally { savedForManualRun.delete(key); }
    }
    return launch(document.uri, [document.uri.fsPath], runDirectory(document.uri));
  }

  async function runProject() {
    if (!requireWorkspaceTrust()) { return; }
    const active = vscode.window.activeTextEditor?.document.uri;
    const candidate = active?.scheme === "file" ? active : vscode.workspace.workspaceFolders?.[0]?.uri;
    const root = candidate && findProjectRoot(candidate.fsPath);
    if (!root) { void vscode.window.showWarningMessage("Open a Ject package containing Ject.toml first."); return; }
    return launch(candidate, ["run"], root);
  }

  async function runSelection() {
    if (!requireWorkspaceTrust()) { return; }
    const editor = vscode.window.activeTextEditor;
    const selected = editor?.document.languageId === "ject" ? editor.document.getText(editor.selection) : "";
    if (!editor || !selected.trim()) { void vscode.window.showWarningMessage("Select some Ject code first."); return; }
    const uri = editor.document.uri;
    let temp: string | undefined;
    try {
      temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ject-vscode-"));
      const tempPath = temp;
      const script = path.join(tempPath, "selection.ject");
      await fs.promises.writeFile(script, selected, { encoding: "utf8", mode: 0o600, flag: "wx" });
      await launch(uri, [script], runDirectory(uri), () => fs.promises.rm(tempPath, { recursive: true, force: true }));
    } catch (error) {
      if (temp) { await fs.promises.rm(temp, { recursive: true, force: true }).catch(console.error); }
      void vscode.window.showErrorMessage(`Could not run the Ject selection: ${String(error)}`);
    }
  }

  async function startRepl() {
    if (!requireWorkspaceTrust()) { return; }
    const uri = vscode.window.activeTextEditor?.document.uri;
    const cwd = runDirectory(uri);
    const key = cwd ?? "";
    const existing = repls.get(key);
    if (existing && existing.exitStatus === undefined) { existing.show(); return; }
    try {
      const shellPath = await resolveJectExecutable(uri);
      // A native VS Code PTY launches Ject itself, not a command typed into a shell.
      const current = repls.get(key);
      if (current && current.exitStatus === undefined) { current.show(); return; }
      const terminal = vscode.window.createTerminal({
        name: cwd ? `Ject REPL · ${path.basename(cwd)}` : "Ject REPL",
        cwd, shellPath, shellArgs: [], isTransient: true,
      });
      repls.set(key, terminal);
      terminal.show();
    } catch (error) {
      void vscode.window.showErrorMessage(`Could not start the Ject REPL: ${String(error)}`);
    }
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("ject.runFile", (uri?: vscode.Uri) => runFile(uri)),
    vscode.commands.registerCommand("ject.runProject", runProject),
    vscode.commands.registerCommand("ject.runSelection", runSelection),
    vscode.commands.registerCommand("ject.startRepl", startRepl),
    vscode.commands.registerCommand("ject.stopRun", () => {
      if (job) {
        job.stopRequested = true;
        job.execution?.terminate();
      }
    }),
    vscode.tasks.onDidEndTask(event => {
      if (job && event.execution.task.definition.session === job.id) { clear(job); }
    }),
    vscode.window.onDidCloseTerminal(terminal => {
      for (const [key, active] of repls) {
        if (terminal === active) { repls.delete(key); }
      }
    }),
    { dispose() {
      if (job) { job.execution?.terminate(); clear(job); }
      for (const terminal of repls.values()) { terminal.dispose(); }
      repls.clear();
    } },
  );

  return {
    skipSaveRun(document: vscode.TextDocument) {
      return savedForManualRun.delete(document.uri.toString());
    },
    onSave(document: vscode.TextDocument) {
      if (vscode.workspace.isTrusted && vscode.workspace.getConfiguration("ject", document.uri).get("runOnSave", false)) {
        void runFile(document.uri, true);
      }
    },
  };
}
