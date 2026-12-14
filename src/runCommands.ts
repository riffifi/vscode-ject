import { randomUUID } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { requireWorkspaceTrust, resolveJectExecutable, workspaceRoot } from "./jectExec";
import { findProjectRoot } from "./packages";
import { folderPath, parseRunProfiles, type RunProfile } from "./runProfiles";
import { executeTestProcess } from "./testProcess";
import { parseProjectDiagnostics } from "./projectDiagnostics";
import { scalarColumnToUtf16 } from "./diagnosticPositions";
import { replInput } from "./replInput";

interface Job {
  id: string;
  execution?: vscode.TaskExecution;
  cleanup?: () => Promise<void>;
  stopRequested?: boolean;
}

export function registerRunCommands(context: vscode.ExtensionContext) {
  let job: Job | undefined;
  let checking = false;
  const checkResults = vscode.languages.createDiagnosticCollection("ject-project");
  const checkOutput = vscode.window.createOutputChannel("Ject Project Check");
  const publishedByProject = new Map<string, vscode.Uri[]>();
  context.subscriptions.push(checkResults, checkOutput);
  let lastProfile: { folder: vscode.WorkspaceFolder; name: string; uri?: vscode.Uri } | undefined;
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

  async function launch(uri: vscode.Uri | undefined, args: string[], cwd: string | undefined,
    cleanup?: Job["cleanup"]) {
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
      return true;
    } catch (error) {
      clear(current);
      void vscode.window.showErrorMessage(`Could not start Ject: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function runnableFile(uri?: vscode.Uri, saved = false) {
    const document = uri ? await vscode.workspace.openTextDocument(uri) : vscode.window.activeTextEditor?.document;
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
    return document;
  }

  async function runFile(uri?: vscode.Uri, saved = false) {
    if (!requireWorkspaceTrust()) { return; }
    const document = await runnableFile(uri, saved);
    if (document) { return launch(document.uri, [document.uri.fsPath], runDirectory(document.uri)); }
  }

  async function launchProfile(folder: vscode.WorkspaceFolder, profile: RunProfile, uri?: vscode.Uri) {
    if (folder.uri.scheme !== "file") { throw new Error("Ject profiles require a local filesystem on the extension host."); }
    const root = folder.uri.fsPath;
    const configuredCwd = profile.cwd === undefined ? undefined : await folderPath(root, profile.cwd, "directory");
    if (profile.mode === "project") {
      const project = findProjectRoot(configuredCwd ?? root);
      if (!project) { throw new Error("No Ject.toml was found for this profile."); }
      const relative = path.relative(root, project);
      await folderPath(root, relative || ".", "directory");
      return launch(folder.uri, ["run", "--", ...profile.args], configuredCwd ?? project);
    }
    const target = profile.file === undefined ? uri : vscode.Uri.file(await folderPath(root, profile.file, "file"));
    if (!target || target.scheme !== "file" || vscode.workspace.getWorkspaceFolder(target)?.uri.toString() !== folder.uri.toString()) {
      throw new Error("The current file is not in this profile’s workspace folder. Set the profile’s file or open a Ject file in that folder.");
    }
    const document = await runnableFile(target);
    if (document) { return launch(document.uri, [document.uri.fsPath, ...profile.args], configuredCwd ?? runDirectory(document.uri)); }
  }

  async function runProfile(name?: string, repeat = false) {
    if (!requireWorkspaceTrust()) { return; }
    try {
      const uri = repeat ? lastProfile?.uri : vscode.window.activeTextEditor?.document.uri;
      let folder = repeat ? lastProfile?.folder : uri && vscode.workspace.getWorkspaceFolder(uri);
      if (!folder && !repeat) {
        const folders = vscode.workspace.workspaceFolders ?? [];
        if (folders.length === 0) {
          void vscode.window.showWarningMessage("Open a workspace folder to use Ject profiles.");
          return;
        }
        folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick({ placeHolder: "Choose the Ject workspace folder" });
      }
      if (!folder || !vscode.workspace.workspaceFolders?.some(item => item.uri.toString() === folder?.uri.toString())) {
        if (repeat) { void vscode.window.showWarningMessage("There is no Ject profile to rerun in this workspace."); }
        return;
      }
      const profiles = parseRunProfiles(vscode.workspace.getConfiguration("ject", folder.uri).get("run.profiles", []));
      if (!profiles.length) { void vscode.window.showWarningMessage("Add a profile in Ject: Run Profiles to launch files or projects with arguments."); return; }
      const profileName = repeat ? lastProfile?.name : name;
      const profile = profileName === undefined
        ? (await vscode.window.showQuickPick(profiles.map(profile => ({
          label: profile.name,
          description: profile.mode === "project" ? "Ject project" : profile.file ?? "Current file",
          profile,
        })), { title: "Run Ject Profile" }))?.profile
        : profiles.find(candidate => candidate.name === profileName);
      if (!profile) {
        if (profileName !== undefined) { void vscode.window.showWarningMessage(`Ject profile not found: ${profileName}.`); }
        return;
      }
      if (await launchProfile(folder, profile, uri)) {
        lastProfile = { folder, name: profile.name, uri };
        void vscode.commands.executeCommand("setContext", "ject.hasRunProfile", true);
      }
    } catch (error) {
      void vscode.window.showErrorMessage(`Could not run the Ject profile: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function projectContext(): Promise<{ uri: vscode.Uri; root: string } | undefined> {
    const active = vscode.window.activeTextEditor?.document.uri;
    if (active?.scheme === "file") {
      const root = findProjectRoot(active.fsPath);
      if (root) { return { uri: active, root }; }
    }
    const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === "file");
    const folder = folders.length === 1 ? folders[0]
      : folders.length > 1 ? await vscode.window.showWorkspaceFolderPick({ placeHolder: "Choose the Ject package to use" }) : undefined;
    if (!folder) { return; }
    const root = findProjectRoot(folder.uri.fsPath);
    return root ? { uri: folder.uri, root } : undefined;
  }

  async function checkProject(project: { uri: vscode.Uri; root: string }) {
    if (checking) { void vscode.window.showInformationMessage("A Ject project check is already running."); return; }
    checking = true;
    try {
      const executable = await resolveJectExecutable(project.uri);
      const checkStarted = Date.now();
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification, title: "Checking Ject project", cancellable: true,
      }, async (_progress, token) => {
        const cancellation = new AbortController();
        const listener = token.onCancellationRequested(() => cancellation.abort());
        if (token.isCancellationRequested) { cancellation.abort(); }
        let output = "";
        checkOutput.appendLine(`Checking ${project.root}`);
        try {
          const result = await executeTestProcess({
            executable, args: ["check"], cwd: project.root, signal: cancellation.signal, timeoutMs: 120_000,
            onOutput(text) { output += text; checkOutput.append(text); },
          });
          if (result.interrupted === "cancelled") { return; }
          if (result.interrupted || result.error) {
            void vscode.window.showWarningMessage(result.error ?? "Ject project check timed out.");
            return;
          }
          const grouped = new Map<string, vscode.Diagnostic[]>();
          const root = await fs.promises.realpath(project.root);
          for (const entry of parseProjectDiagnostics(output)) {
            const file = path.resolve(project.root, entry.file);
            const relative = path.relative(project.root, file);
            if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative) || !/\.(?:ject|jt)$/.test(file)) { continue; }
            const uri = vscode.Uri.file(file);
            const open = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString());
            if (open?.isDirty) { continue; } // A disk check does not describe the unsaved buffer.
            let line: string | undefined;
            try {
              const real = await fs.promises.realpath(file);
              const resolved = path.relative(root, real);
              if (resolved === ".." || resolved.startsWith(".." + path.sep) || path.isAbsolute(resolved)) { continue; }
              const stat = await fs.promises.stat(file);
              if (!stat.isFile() || stat.size > 2 * 1024 * 1024 || stat.mtimeMs > checkStarted) { continue; }
              if (open && entry.line < open.lineCount) { line = open.lineAt(entry.line).text; }
              else { line = (await fs.promises.readFile(file, "utf8")).split(/\r?\n/)[entry.line]; }
            } catch { continue; }
            if (line === undefined) { continue; }
            const start = scalarColumnToUtf16(line, entry.column);
            const end = scalarColumnToUtf16(line, entry.column + 1);
            const span = new vscode.Range(entry.line, start, entry.line, end);
            const diagnostic = new vscode.Diagnostic(span, entry.message, entry.level === "error"
              ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
            diagnostic.code = entry.code;
            diagnostic.source = "Ject project";
            const list = grouped.get(file) ?? [];
            list.push(diagnostic);
            grouped.set(file, list);
          }
          if (cancellation.signal.aborted) { return; }
          for (const uri of publishedByProject.get(root) ?? []) { checkResults.delete(uri); }
          const entries: [vscode.Uri, vscode.Diagnostic[]][] = [...grouped].map(([file, values]) => [vscode.Uri.file(file), values]);
          if (entries.length) { checkResults.set(entries); }
          publishedByProject.set(root, entries.map(([uri]) => uri));
          const count = entries.reduce((sum, [, group]) => sum + group.length, 0);
          if (count) { void vscode.commands.executeCommand("workbench.actions.view.problems"); }
          else if (result.exitCode === 0) { void vscode.window.showInformationMessage("Ject project check passed."); }
          else { checkOutput.show(true); }
        } finally { listener.dispose(); }
      });
    } catch (error) {
      void vscode.window.showErrorMessage(`Could not check the Ject project: ${error instanceof Error ? error.message : String(error)}`);
    } finally { checking = false; }
  }

  async function projectCommand(kind: "run" | "check" | "manifest") {
    if (kind !== "manifest" && !requireWorkspaceTrust()) { return; }
    const project = await projectContext();
    if (!project) {
      void vscode.window.showWarningMessage("Open a Ject source file or package containing Ject.toml first.");
      return;
    }
    if (kind === "manifest") {
      await vscode.window.showTextDocument(vscode.Uri.file(path.join(project.root, "Ject.toml")));
      return;
    }
    if (kind === "check") { return checkProject(project); }
    return launch(project.uri, ["run"], project.root);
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

  async function startRepl(uri = vscode.window.activeTextEditor?.document.uri, preserveFocus = false) {
    if (!requireWorkspaceTrust()) { return; }
    const cwd = runDirectory(uri);
    try {
      const shellPath = await resolveJectExecutable(uri);
      // A project may use a different interpreter after selection changes.
      const key = JSON.stringify([cwd ?? null, shellPath]);
      const current = repls.get(key);
      if (current && current.exitStatus === undefined) { current.show(preserveFocus); return current; }
      // A native VS Code PTY launches Ject itself, not a command typed into a shell.
      const terminal = vscode.window.createTerminal({
        name: cwd ? `Ject REPL · ${path.basename(cwd)}` : "Ject REPL",
        cwd, shellPath, shellArgs: [], isTransient: true,
      });
      repls.set(key, terminal);
      terminal.show(preserveFocus);
      return terminal;
    } catch (error) {
      void vscode.window.showErrorMessage(`Could not start the Ject REPL: ${String(error)}`);
      return;
    }
  }

  async function evaluateInRepl(line: boolean) {
    if (!requireWorkspaceTrust()) { return; }
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== "ject") {
      void vscode.window.showWarningMessage("Open a Ject source file first.");
      return;
    }
    try {
      const text = replInput(line
        ? editor.document.lineAt(editor.selection.active.line).text
        : editor.document.getText(editor.selection));
      const terminal = await startRepl(editor.document.uri, true);
      if (!terminal) { return; }
      const pid = await terminal.processId;
      if (pid === undefined || terminal.exitStatus !== undefined) {
        void vscode.window.showWarningMessage("The Ject REPL process did not start or already closed.");
        return;
      }
      terminal.sendText(text);
    } catch (error) {
      void vscode.window.showWarningMessage(error instanceof Error ? error.message : String(error));
    }
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("ject.runFile", (uri?: vscode.Uri) => runFile(uri)),
    vscode.commands.registerCommand("ject.runProject", () => projectCommand("run")),
    vscode.commands.registerCommand("ject.checkProject", () => projectCommand("check")),
    vscode.commands.registerCommand("ject.openManifest", () => projectCommand("manifest")),
    vscode.commands.registerCommand("ject.runProfile", (name?: string) => runProfile(name)),
    vscode.commands.registerCommand("ject.rerunProfile", () => runProfile(undefined, true)),
    vscode.commands.registerCommand("ject.runSelection", runSelection),
    vscode.commands.registerCommand("ject.startRepl", () => startRepl()),
    vscode.commands.registerCommand("ject.evaluateSelection", () => evaluateInRepl(false)),
    vscode.commands.registerCommand("ject.evaluateLine", () => evaluateInRepl(true)),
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
