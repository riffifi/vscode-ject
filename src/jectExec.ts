import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

export function workspaceRoot(uri?: vscode.Uri): string | undefined {
  const folder = uri ? vscode.workspace.getWorkspaceFolder(uri) : vscode.workspace.workspaceFolders?.[0];
  return folder?.uri.scheme === "file" ? folder.uri.fsPath : undefined;
}

export function requireWorkspaceTrust(): boolean {
  if (vscode.workspace.isTrusted) { return true; }
  void vscode.window.showWarningMessage("Ject execution and compiler services are disabled in Restricted Mode.");
  return false;
}

function isExecutable(candidate: string): boolean {
  try {
    if (!fs.statSync(candidate).isFile()) { return false; }
    fs.accessSync(candidate, process.platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK);
    return true;
  } catch { return false; }
}

export async function resolveJectExecutable(uri?: vscode.Uri): Promise<string> {
  if (!vscode.workspace.isTrusted) { throw new Error("Trust the workspace to use the Ject executable."); }
  const config = vscode.workspace.getConfiguration("ject", uri);
  const root = workspaceRoot(uri);
  if (config.get<boolean>("workspaceExecutable", false) && root) {
    for (const profile of ["release", "debug"]) {
      const candidate = path.join(root, "target", profile, executableName("ject"));
      if (isExecutable(candidate)) { return candidate; }
    }
  }
  const setting = config.get<string>("executablePath", "ject");
  if (path.isAbsolute(setting) && isExecutable(setting)) { return setting; }
  if (setting === "ject") {
    for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
      if (!path.isAbsolute(dir)) { continue; }
      const candidate = path.join(dir, executableName("ject"));
      if (isExecutable(candidate)) { return candidate; }
    }
  }
  throw new Error("Ject executable not found. Install Ject on PATH or set Ject: Executable Path to an absolute path.");
}

export function executableName(base: string): string {
  return process.platform === "win32" ? `${base}.exe` : base;
}
