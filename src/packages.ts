import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { requireWorkspaceTrust, resolveJectExecutable } from "./jectExec";

import { indexDependencies, realInside, type Dependency } from "./dependencyIndex";

function workspaceScope(uri: vscode.Uri, fallback: string): string | undefined {
  return vscode.workspace.isTrusted ? undefined : vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ?? fallback;
}

export function findProjectRoot(start: string): string | undefined {
  let current = fs.existsSync(start) && fs.statSync(start).isDirectory() ? start : path.dirname(start);
  while (true) {
    if (fs.existsSync(path.join(current, "Ject.toml"))) { return current; }
    const parent = path.dirname(current);
    if (parent === current) { return undefined; }
    current = parent;
  }
}

export function readDependencies(root: string): Dependency[] {
  return indexDependencies(root, { scope: workspaceScope(vscode.Uri.file(root), root) });
}

export class DependencyTreeProvider implements vscode.TreeDataProvider<DependencyItem> {
  private readonly changed = new vscode.EventEmitter<DependencyItem | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  refresh(): void { this.changed.fire(undefined); }
  getTreeItem(item: DependencyItem): vscode.TreeItem { return item; }
  getChildren(): DependencyItem[] {
    const root = activeProjectRoot();
    if (!root) { return [new DependencyItem("No Ject.toml found", undefined)]; }
    return readDependencies(root).map(dep => new DependencyItem(dep.name, dep));
  }
}

class DependencyItem extends vscode.TreeItem {
  constructor(label: string, dependency: Dependency | undefined) {
    super(label, vscode.TreeItemCollapsibleState.None);
    if (!dependency) { this.contextValue = "empty"; return; }
    this.description = [
      dependency.version, dependency.source,
      dependency.status === "available" ? (dependency.native ? "native" : undefined) : dependency.status,
    ].filter(Boolean).join(" · ");
    this.tooltip = [
      dependency.name, dependency.path, dependency.status,
      dependency.status === "available" ? `${dependency.exports.length} exports` : undefined,
    ].filter(Boolean).join("\n");
    this.iconPath = new vscode.ThemeIcon(dependency.native ? "extensions" : "library");
    if (dependency.entry) {
      this.command = { command: "vscode.open", title: "Open Dependency Source", arguments: [vscode.Uri.file(dependency.entry)] };
    }
  }
}

export function registerPackageTools(context: vscode.ExtensionContext): DependencyTreeProvider {
  const provider = new DependencyTreeProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("ject.dependencies", provider),
    vscode.commands.registerCommand("ject.refreshDependencies", () => provider.refresh()),
    vscode.commands.registerCommand("ject.installDependencies", async () => {
      if (!requireWorkspaceTrust()) { return; }
      const root = activeProjectRoot();
      if (!root) { void vscode.window.showWarningMessage("Open a Ject package containing Ject.toml first."); return; }
      await runPackageCommand(root, ["install"]);
    }),
    vscode.commands.registerCommand("ject.addPathDependency", async () => {
      if (!requireWorkspaceTrust()) { return; }
      const root = activeProjectRoot();
      if (!root) { void vscode.window.showWarningMessage("Open a Ject package containing Ject.toml first."); return; }
      const selected = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: "Select a Ject library package" });
      if (!selected?.[0]) { return; }
      const dependencyRoot = selected[0].fsPath;
      const manifest = path.join(dependencyRoot, "Ject.toml");
      if (!fs.existsSync(manifest)) { void vscode.window.showErrorMessage("The selected directory has no Ject.toml."); return; }
      const name = fs.readFileSync(manifest, "utf8").match(/^name\s*=\s*"([^"]+)"/m)?.[1];
      if (!name) { void vscode.window.showErrorMessage("The selected Ject.toml has no package name."); return; }
      const relative = path.relative(root, dependencyRoot) || ".";
      await runPackageCommand(root, ["add", name, "--path", relative]);
    }),
    vscode.workspace.onDidSaveTextDocument(doc => {
      if (path.basename(doc.uri.fsPath) === "Ject.toml") { provider.refresh(); }
    }),
    vscode.window.onDidChangeActiveTextEditor(() => provider.refresh()),
  );
  const watcher = vscode.workspace.createFileSystemWatcher("**/{Ject.toml,Ject.lock}");
  watcher.onDidChange(() => provider.refresh());
  watcher.onDidCreate(() => provider.refresh());
  watcher.onDidDelete(() => provider.refresh());
  context.subscriptions.push(watcher);
  return provider;
}

async function runPackageCommand(root: string, args: string[]): Promise<void> {
  try {
    const uri = vscode.Uri.file(root);
    const executable = await resolveJectExecutable(uri);
    const scope = vscode.workspace.getWorkspaceFolder(uri) ?? vscode.TaskScope.Workspace;
    const task = new vscode.Task({ type: "ject-package", command: args[0] }, scope, args[0], "Ject",
      new vscode.ProcessExecution(executable, args, { cwd: root }));
    task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, close: false };
    await vscode.tasks.executeTask(task);
  } catch (error) { void vscode.window.showErrorMessage(`Ject package command failed: ${String(error)}`); }
}

function activeProjectRoot(): string | undefined {
  const active = vscode.window.activeTextEditor?.document.uri;
  const start = active?.scheme === "file" ? active.fsPath : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  return start ? findProjectRoot(start) : undefined;
}

export class JectImportLinkProvider implements vscode.DocumentLinkProvider {
  provideDocumentLinks(document: vscode.TextDocument): vscode.DocumentLink[] {
    if (document.uri.scheme !== "file") { return []; }
    const root = findProjectRoot(document.uri.fsPath);
    const scope = workspaceScope(document.uri, root ?? path.dirname(document.uri.fsPath));
    const dependencies = new Map((root ? readDependencies(root) : []).map(dep => [dep.name, dep]));
    const links: vscode.DocumentLink[] = [];
    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text;
      const match = /^\s*import(?:\s+\{[^}]*\}\s+from)?\s+"([^"]+)"/.exec(text);
      if (!match) { continue; }
      const specifier = match[1];
      let target = dependencies.get(specifier)?.entry;
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        const input = /\.(?:ject|jt)$/.test(specifier) ? specifier : `${specifier}.ject`;
        const file = path.resolve(path.dirname(document.uri.fsPath), input);
        try {
          if ((!scope || realInside(scope, file)) && fs.statSync(file).isFile()) { target = file; }
        } catch { /* missing local import */ }
      }
      if (!target) { continue; }
      const start = text.indexOf('"' + specifier + '"') + 1;
      links.push(new vscode.DocumentLink(new vscode.Range(line, start, line, start + specifier.length), vscode.Uri.file(target)));
    }
    return links;
  }
}
