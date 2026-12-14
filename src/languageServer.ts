import * as vscode from "vscode";
import { execFile } from "child_process";
import { needsScalarDiagnosticAdapter, scalarColumnToUtf16 } from "./diagnosticPositions";
import { LanguageClient, LanguageClientOptions, ServerOptions, State } from "vscode-languageclient/node";
import { resolveJectExecutable, workspaceRoot } from "./jectExec";

interface ServerSession {
  client: LanguageClient;
  subscriptions: vscode.Disposable[];
}
let session: ServerSession | undefined;
let work: Promise<unknown> = Promise.resolve();
let running = false;
const stateChanges = new vscode.EventEmitter<boolean>();
export const onLanguageServerStateChange = stateChanges.event;

function setRunning(value: boolean): void {
  if (running !== value) {
    running = value;
    stateChanges.fire(value);
  }
}

export function languageServerIsRunning(): boolean {
  return running;
}

export type ServerResult = "running" | "disabled" | "restricted" | "missing" | "failed";

async function openServer(): Promise<ServerResult> {
  if (!vscode.workspace.isTrusted) { return "restricted"; }
  if (!vscode.workspace.getConfiguration("ject").get<boolean>("languageServer.enabled", true)) { return "disabled"; }
  let executable: string;
  try { executable = await resolveJectExecutable(); } catch { return "missing"; }
  const legacyScalar = await new Promise<boolean>(resolve => {
    execFile(executable, ["--version"], { timeout: 2500, maxBuffer: 8 * 1024 },
      (error, stdout) => resolve(!error && needsScalarDiagnosticAdapter(stdout)));
  });
  const serverOptions: ServerOptions = {
    command: executable,
    args: ["lsp"],
    options: { cwd: workspaceRoot() },
  };
  const fileEvents = [
    vscode.workspace.createFileSystemWatcher("**/*.{ject,jt}"),
    vscode.workspace.createFileSystemWatcher("**/{Ject.toml,Ject.lock}"),
  ];
  const clientOptions: LanguageClientOptions = {
    documentSelector: [
      { scheme: "file", language: "ject" },
      { scheme: "untitled", language: "ject" },
    ],
    synchronize: { fileEvents },
    outputChannelName: "Ject Language Server",
    middleware: {
      workspace: {
        async didChangeWatchedFile(event, next) {
          const uri = vscode.Uri.parse(event.uri).toString();
          // Ject 1.0 re-reads disk on watcher events. Open documents are
          // synchronized separately; a late filesystem event must not
          // replace a newer unsaved buffer with the older disk snapshot.
          if (vscode.workspace.textDocuments.some(doc =>
            !doc.isClosed && doc.languageId === "ject" && doc.uri.toString() === uri)) { return; }
          await next(event);
        },
      },
      handleDiagnostics: legacyScalar ? (uri, diagnostics, next) => {
        const document = vscode.workspace.textDocuments.find(open => open.uri.toString() === uri.toString());
        if (document) {
          const convert = (position: vscode.Position): vscode.Position => {
            if (position.line >= document.lineCount) { return position; }
            const text = document.lineAt(position.line).text;
            return new vscode.Position(position.line, scalarColumnToUtf16(text, position.character));
          };
          for (const diagnostic of diagnostics) {
            if (diagnostic.source === "ject") {
              const { start, end } = diagnostic.range;
              diagnostic.range = new vscode.Range(convert(start), convert(end));
            }
          }
        }
        next(uri, diagnostics);
      } : undefined,
    },
  };
  const client = new LanguageClient("jectLanguageServer", "Ject Language Server", serverOptions, clientOptions);
  const subscriptions = [...fileEvents, client.onDidChangeState(({ newState }) => {
    if (session?.client === client) { setRunning(newState === State.Running); }
  })];
  session = { client, subscriptions };
  try {
    await client.start();
    setRunning(client.state === State.Running);
    return running ? "running" : "failed";
  } catch (error) {
    console.error("Could not start the Ject language server", error);
    await closeServer();
    return "failed";
  }
}

async function closeServer(): Promise<void> {
  const previous = session;
  session = undefined;
  setRunning(false);
  if (!previous) { return; }
  try {
    await previous.client.dispose();
  } catch (error) {
    console.error("Could not stop the Ject language server cleanly", error);
  } finally {
    for (const resource of previous.subscriptions) { resource.dispose(); }
  }
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = work.then(operation);
  work = result.catch(console.error);
  return result;
}

export function restartLanguageServer(): Promise<ServerResult> {
  return enqueue(async () => {
    await closeServer();
    return openServer();
  });
}

export function stopLanguageServer(): Promise<void> {
  return enqueue(closeServer);
}
