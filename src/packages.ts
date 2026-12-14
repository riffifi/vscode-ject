import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { requireWorkspaceTrust, resolveJectExecutable } from "./jectExec";

export interface JectDependency {
  name: string;
  path?: string;
  resolvedPath?: string;
  version?: string;
  native: boolean;
  exports: string[];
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

export function readDependencies(root: string): JectDependency[] {
  const manifest = path.join(root, "Ject.toml");
  if (!fs.existsSync(manifest)) { return []; }
  const lines = fs.readFileSync(manifest, "utf8").split(/\r?\n/);
  let section = "";
  const result: JectDependency[] = [];
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, "").trim();
    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) { section = sectionMatch[1]; continue; }
    if (section !== "dependencies") { continue; }
    const match = line.match(/^([A-Za-z_][\w-]*)\s*=\s*(.+)$/);
    if (!match) { continue; }
    const name = match[1];
    const pathMatch = match[2].match(/(?:path\s*=\s*)?"([^"]+)"/);
    const dependencyPath = pathMatch?.[1];
    const resolvedPath = dependencyPath ? path.resolve(root, dependencyPath) : undefined;
    result.push(readDependency(name, dependencyPath, resolvedPath));
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

function readDependency(name: string, dependencyPath?: string, resolvedPath?: string): JectDependency {
  let version: string | undefined;
  let native = false;
  let exports: string[] = [];
  if (resolvedPath) {
    const manifest = path.join(resolvedPath, "Ject.toml");
    if (fs.existsSync(manifest)) {
      const source = fs.readFileSync(manifest, "utf8");
      version = source.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
      native = /^\[native\]/m.test(source);
      const entry = source.match(/^(?:entry)\s*=\s*"([^"]+)"/m)?.[1] ?? "src/lib.ject";
      exports = readExports(path.join(resolvedPath, entry));
    }
  }
  return { name, path: dependencyPath, resolvedPath, version, native, exports };
}

export function readExports(entry: string): string[] {
  if (!fs.existsSync(entry)) { return []; }
  const source = fs.readFileSync(entry, "utf8");
  const names = new Set<string>();
  for (const line of source.split(/\r?\n/)) {
    const match = line.trim().match(/^export\s+(?:fn\s+)?([A-Za-z_][A-Za-z0-9_]*)/);
    if (match) { names.add(match[1]); }
  }
  return [...names].sort();
}

export class DependencyTreeProvider implements vscode.TreeDataProvider<DependencyItem> {
  private readonly changed = new vscode.EventEmitter<DependencyItem | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  refresh(): void { this.changed.fire(undefined); }
  getTreeItem(item: DependencyItem): vscode.TreeItem { return item; }
  getChildren(): DependencyItem[] {
    const editorPath = vscode.window.activeTextEditor?.document.uri.fsPath;
    const start = editorPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const root = start ? findProjectRoot(start) : undefined;
    if (!root) { return [new DependencyItem("No Ject.toml found", undefined)]; }
    return readDependencies(root).map(dep => new DependencyItem(dep.name, dep));
  }
}

class DependencyItem extends vscode.TreeItem {
  constructor(label: string, dependency: JectDependency | undefined) {
    super(label, vscode.TreeItemCollapsibleState.None);
    if (!dependency) { this.contextValue = "empty"; return; }
    this.description = [dependency.version, dependency.native ? "native" : "source"].filter(Boolean).join(" · ");
    this.tooltip = dependency.path ? `${dependency.name}\n${dependency.path}\n${dependency.exports.length} exports` : dependency.name;
    this.iconPath = new vscode.ThemeIcon(dependency.native ? "extensions" : "library");
    if (dependency.resolvedPath) {
      const target = path.join(dependency.resolvedPath, "Ject.toml");
      this.command = { command: "vscode.open", title: "Open dependency", arguments: [vscode.Uri.file(target)] };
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
  const start = vscode.window.activeTextEditor?.document.uri.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  return start ? findProjectRoot(start) : undefined;
}

export class JectImportLinkProvider implements vscode.DocumentLinkProvider {
  provideDocumentLinks(document: vscode.TextDocument): vscode.DocumentLink[] {
    const root = findProjectRoot(document.uri.fsPath);
    if (!root) { return []; }
    const dependencies = new Map(readDependencies(root).map(dep => [dep.name, dep]));
    const links: vscode.DocumentLink[] = [];
    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text;
      const match = text.match(/\b(?:import(?:\s+\{[^}]*\}\s+from)?|from)\s+"([^"]+)"/);
      if (!match) { continue; }
      const modulePath = match[1];
      const dependency = dependencies.get(modulePath.split("/")[0]);
      let target: string | undefined;
      if (modulePath.startsWith(".")) {
        target = path.resolve(path.dirname(document.uri.fsPath), modulePath.endsWith(".ject") ? modulePath : `${modulePath}.ject`);
      } else if (dependency?.resolvedPath) {
        const manifest = path.join(dependency.resolvedPath, "Ject.toml");
        const source = fs.existsSync(manifest) ? fs.readFileSync(manifest, "utf8") : "";
        const entry = source.match(/^entry\s*=\s*"([^"]+)"/m)?.[1] ?? "src/lib.ject";
        target = path.join(dependency.resolvedPath, entry);
      }
      if (!target || !fs.existsSync(target)) { continue; }
      const start = text.indexOf(modulePath);
      links.push(new vscode.DocumentLink(new vscode.Range(line, start, line, start + modulePath.length), vscode.Uri.file(target)));
    }
    return links;
  }
}
