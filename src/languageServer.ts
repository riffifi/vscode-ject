import * as vscode from "vscode";
import { LanguageClient, LanguageClientOptions, ServerOptions } from "vscode-languageclient/node";
import { resolveJectExecutable, workspaceRoot } from "./jectExec";

let client: LanguageClient | undefined;
let running = false;

export function languageServerIsRunning(): boolean {
  return running;
}

export async function startLanguageServer(context: vscode.ExtensionContext): Promise<boolean> {
  if (!vscode.workspace.isTrusted || !vscode.workspace.getConfiguration("ject").get<boolean>("languageServer.enabled", true)) {
    return false;
  }
  let executable: string;
  try { executable = await resolveJectExecutable(); } catch { return false; }
  const serverOptions: ServerOptions = {
    command: executable,
    args: ["lsp"],
    options: { cwd: workspaceRoot() },
  };
  const clientOptions: LanguageClientOptions = {
    documentSelector: [
      { scheme: "file", language: "ject" },
      { scheme: "untitled", language: "ject" },
    ],
    synchronize: {
      fileEvents: [
        vscode.workspace.createFileSystemWatcher("**/*.{ject,jt}"),
        vscode.workspace.createFileSystemWatcher("**/{Ject.toml,Ject.lock}"),
      ],
    },
    outputChannelName: "Ject Language Server",
  };
  client = new LanguageClient("jectLanguageServer", "Ject Language Server", serverOptions, clientOptions);
  context.subscriptions.push(client);
  try {
    await client.start();
    running = true;
    return true;
  } catch (error) {
    running = false;
    void vscode.window.showWarningMessage(`Ject language server could not start; using CLI diagnostics. ${String(error)}`);
    return false;
  }
}

export async function stopLanguageServer(): Promise<void> {
  running = false;
  if (client) {
    await client.stop();
    client = undefined;
  }
}
