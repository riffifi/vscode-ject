import * as vscode from "vscode";
import { requireWorkspaceTrust, resolveJectExecutable } from "./jectExec";
import { createScaffold, invalidProjectName, type ProjectTemplate } from "./projectScaffold";

export function registerProjectCommands(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("Ject Project Setup");
  let creating = false;
  context.subscriptions.push(output, vscode.commands.registerCommand("ject.newProject", async () => {
    if (!requireWorkspaceTrust() || creating) { return; }
    creating = true;
    try {
      const templates: Array<vscode.QuickPickItem & { template: ProjectTemplate }> = [
        { label: "Application", description: "A runnable Ject project", template: "application" },
        { label: "Library", description: "A source package to import from another project", template: "library" },
      ];
      const chosen = await vscode.window.showQuickPick(templates, { title: "New Ject Project" });
      if (!chosen) { return; }
      const selected = await vscode.window.showOpenDialog({
        canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
        openLabel: "Create a project inside this folder", title: "Choose the parent folder",
        defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
      });
      const parent = selected?.[0];
      if (!parent || parent.scheme !== "file") { return; }
      const name = await vscode.window.showInputBox({
        title: "Name the Ject project", prompt: "A new subfolder will be created. Existing files are not changed.",
        placeHolder: "my_project", validateInput: invalidProjectName,
      });
      if (name === undefined) { return; }
      const executable = await resolveJectExecutable(vscode.window.activeTextEditor?.document.uri);
      const project = await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification, title: `Creating Ject project ${name}`, cancellable: true,
      }, async (_progress, cancellation) => {
        const controller = new AbortController();
        const listener = cancellation.onCancellationRequested(() => controller.abort());
        if (cancellation.isCancellationRequested) { controller.abort(); }
        output.appendLine(`Creating ${name} in ${parent.fsPath}`);
        try {
          return await createScaffold({
            executable, parent: parent.fsPath, name, template: chosen.template,
            cancellation: controller.signal, onOutput: text => output.append(text),
          });
        } finally { listener.dispose(); }
      });
      if (!project) { return; }
      const choice = await vscode.window.showInformationMessage(`Created Ject project ${name}.`, "Open in New Window");
      if (choice) { await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(project), { forceNewWindow: true }); }
    } catch (error) {
      void vscode.window.showErrorMessage(`Could not create the Ject project: ${error instanceof Error ? error.message : String(error)}`);
    } finally { creating = false; }
  }));
}
