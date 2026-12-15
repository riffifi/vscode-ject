import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { findManagedExecutable, type ManagedExecutable, type ManagedVersion } from "./managedRuntime";

export type InterpreterChoice = "auto" | "path" | "managed" | { executable: string } | { managedVersion: ManagedVersion };
let runtimeContext: vscode.ExtensionContext | undefined;
export function setInterpreterContext(context: vscode.ExtensionContext): void {
  runtimeContext = context;
}
export function selectedInterpreter(): InterpreterChoice {
  return runtimeContext?.workspaceState.get<InterpreterChoice>("selectedInterpreter") ?? "auto";
}
export async function setSelectedInterpreter(choice: InterpreterChoice): Promise<void> {
  await runtimeContext?.workspaceState.update("selectedInterpreter", choice === "auto" ? undefined : choice);
}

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

function pathExecutable(): string | undefined {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) { continue; }
    const candidate = path.join(dir, executableName("ject"));
    if (isExecutable(candidate)) { return candidate; }
  }
  return undefined;
}

export function managedExecutable(version?: string): ManagedExecutable | undefined {
  const storage = runtimeContext?.globalStorageUri;
  return storage?.scheme === "file" ? findManagedExecutable(storage.fsPath, version) : undefined;
}

export async function resolveJectExecutable(uri?: vscode.Uri): Promise<string> {
  if (!vscode.workspace.isTrusted) { throw new Error("Trust the workspace to use the Ject executable."); }
  const choice = selectedInterpreter();
  const missing = "Select a Ject interpreter from the Command Palette, or set Ject: Executable Path.";
  if (choice === "path") {
    const found = pathExecutable();
    if (found) { return found; }
    throw new Error(`Ject is not on PATH. ${missing}`);
  }
  if (choice === "managed" || (typeof choice === "object" && "managedVersion" in choice)) {
    const version = choice === "managed" ? choice : choice.managedVersion;
    const found = managedExecutable(version);
    if (found) { return found.executable; }
    const label = version === "managed" ? "Ject" : `Ject ${version}`;
    throw new Error(`The managed ${label} executable is missing. Run Ject: Select Interpreter or Install Managed Interpreter.`);
  }
  if (typeof choice === "object") {
    if (path.isAbsolute(choice.executable) && isExecutable(choice.executable)) { return choice.executable; }
    throw new Error(`The selected Ject executable cannot be run. ${missing}`);
  }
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
    const found = pathExecutable() ?? managedExecutable()?.executable;
    if (found) { return found; }
  }
  throw new Error(`Ject executable not found. ${missing}`);
}

export function executableName(base: string): string {
  return process.platform === "win32" ? `${base}.exe` : base;
}
