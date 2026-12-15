import * as vscode from "vscode";
import { managedExecutable, requireWorkspaceTrust, setInterpreterContext, selectedInterpreter, setSelectedInterpreter, type InterpreterChoice } from "./jectExec";
import { installManagedRuntime, managedVersion, managedVersions, runtimeAsset } from "./managedRuntime";

interface ChoiceItem extends vscode.QuickPickItem {
  action: InterpreterChoice | "browse" | "install";
}

export function registerInterpreterCommands(context: vscode.ExtensionContext, reconnect: () => Promise<unknown>) {
  setInterpreterContext(context);
  let installing: PromiseLike<string | undefined> | undefined;
  async function activateChoice(choice: InterpreterChoice) {
    await setSelectedInterpreter(choice);
    await reconnect();
  }

  async function install() {
    if (!requireWorkspaceTrust()) { return; }
    if (context.globalStorageUri.scheme !== "file") {
      void vscode.window.showWarningMessage("Managed Ject needs filesystem access on this extension host.");
      return;
    }
    if (installing) { return installing; }
    installing = vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: `Installing Ject ${managedVersion}`,
      cancellable: true,
    }, async (_progress, cancellation) => {
      const controller = new AbortController();
      const subscription = cancellation.onCancellationRequested(() => controller.abort());
      if (cancellation.isCancellationRequested) { controller.abort(); }
      try {
        const executable = await installManagedRuntime(context.globalStorageUri.fsPath, controller.signal);
        if (controller.signal.aborted) { return; }
        await activateChoice({ managedVersion });
        void vscode.window.showInformationMessage(`Ject ${managedVersion} is installed and selected for this window.`);
        return executable;
      } catch (error) {
        if (!controller.signal.aborted) {
          void vscode.window.showErrorMessage(`Could not install managed Ject: ${error instanceof Error ? error.message : String(error)}`);
        }
        return;
      } finally { subscription.dispose(); }
    }).then(result => result);
    try { return await installing; } finally { installing = undefined; }
  }

  async function select() {
    if (!requireWorkspaceTrust()) { return; }
    const current = selectedInterpreter();
    const activeVersion = current === "managed" ? managedExecutable("managed")?.version
      : typeof current === "object" && "managedVersion" in current ? current.managedVersion : undefined;
    const items: ChoiceItem[] = [
      { label: "Automatic", description: "Use Ject settings and PATH", action: "auto", picked: current === "auto" },
      { label: "Ject from PATH", description: "Use the extension host’s PATH", action: "path", picked: current === "path" },
      { label: "Browse for a Ject executable…", action: "browse", picked: typeof current === "object" && "executable" in current },
    ];
    for (const version of managedVersions) {
      if (!managedExecutable(version)) { continue; }
      items.push({
        label: `Ject ${version}`,
        description: activeVersion === version ? "Managed · selected" : "Managed · installed",
        action: { managedVersion: version },
        picked: activeVersion === version,
      });
    }
    if (runtimeAsset() && !managedExecutable(managedVersion)) {
      items.push({
        label: `Install and select Ject ${managedVersion}`,
        description: "Official GitHub release, checksum verified",
        action: "install",
      });
    }
    const selected = await vscode.window.showQuickPick(items, {
      title: "Select Ject Interpreter", placeHolder: "Choose the executable for this VS Code window",
    });
    if (!selected) { return; }
    if (selected.action === "install") { return install(); }
    if (selected.action === "browse") {
      const files = await vscode.window.showOpenDialog({ canSelectMany: false, canSelectFiles: true,
        canSelectFolders: false, openLabel: "Select Ject executable" });
      const file = files?.[0];
      if (!file || file.scheme !== "file") { return; }
      await activateChoice({ executable: file.fsPath });
      return;
    }
    await activateChoice(selected.action);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("ject.selectInterpreter", select),
    vscode.commands.registerCommand("ject.installManagedInterpreter", install),
  );
}
